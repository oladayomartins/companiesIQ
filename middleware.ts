import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { METER_COOKIE, readMeter, serialiseMeter, meterAllows, meterRemaining } from "@/lib/meter";
import { AHREFS_GAP_MS, isAhrefs, Pace } from "@/lib/agent-telemetry";

// Refreshes the Supabase auth session on every request (so server components
// and getCurrentUser() see a live session) and gates the SaaS app behind login.
//
// Public surface (never gated): marketing pages, the public company reports
// (/company/[number]), the private founder funnel (/visibility-review/*, which
// is noindex but intentionally open to cold QR traffic), /sign-in and the auth
// callback. Everything under /app is the paid intelligence workspace and
// requires a session.
//
// When Supabase isn't configured (local dev without keys) this is a no-op, so
// the app stays fully browsable during development.
// HEAD requests for company pages and their preview images are answered here,
// before any page code runs. Next.js renders the whole page for a HEAD and then
// discards the body — for a company page that is ~6 Companies House calls on
// the shared key (600 req / 5 min). On 2026-10-08 ShapBot sent mostly HEADs at
// well over 1,000 company pages a minute and emptied the key.
// Trade-off: a HEAD for a company number that doesn't exist gets 200, not the
// 404 a GET returns — knowing would cost the very call this avoids. GET (what
// search engines index from) is unaffected.
const COMPANY_PAGE = /^\/company\/[^/]+\/?$/;
const COMPANY_OG_IMAGE = /^\/company\/[^/]+\/opengraph-image(?:-[\w]+)?\/?$/;

function headShortCircuit(req: NextRequest): Response | null {
  if (req.method !== "HEAD") return null;
  const path = req.nextUrl.pathname;
  const kind = COMPANY_PAGE.test(path) ? "html" : COMPANY_OG_IMAGE.test(path) ? "png" : null;
  if (!kind) return null;
  // Rewrite (the client's URL is unchanged) to a route handler that answers
  // with headers only. Returning a Response from middleware directly works in
  // dev, but Vercel drops its content-type in production.
  const target = req.nextUrl.clone();
  target.pathname = `/api/head-ok/${kind}`;
  target.search = "";
  return NextResponse.rewrite(target);
}

// Ahrefs opened company pages five times faster than robots.txt allows, and
// each costs ~6 Companies House calls. Answered here because a page can't send
// 429, the status that tells a crawler to slow down rather than that the page
// is broken. The page has its own looser check, for when several instances of
// this middleware are running.
const ahrefsPace = new Pace(AHREFS_GAP_MS);

function paceAhrefs(req: NextRequest): Response | null {
  if (!COMPANY_PAGE.test(req.nextUrl.pathname) || !isAhrefs(req.headers.get("user-agent"))) return null;
  const wait = ahrefsPace.take();
  if (!wait) return null;
  return new NextResponse("Too many requests. Please keep to the Crawl-delay in robots.txt.", {
    status: 429,
    headers: { "retry-after": String(wait), "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
}

export async function middleware(req: NextRequest) {
  const early = headShortCircuit(req) ?? paceAhrefs(req);
  if (early) return early;

  let res = NextResponse.next({ request: req });

  // Auth-code rescue: if Supabase verified a magic link / email confirmation and
  // redirected back to a non-callback route (e.g. the Site URL root, "/?code=…"),
  // forward the code to /auth/callback so the session exchange actually happens.
  // The PKCE code_verifier cookie lives on this host, so exchanging here works.
  const code = req.nextUrl.searchParams.get("code");
  if (code && req.nextUrl.pathname !== "/auth/callback") {
    const cb = req.nextUrl.clone();
    cb.pathname = "/auth/callback";
    if (!cb.searchParams.get("next")) cb.searchParams.set("next", "/app");
    return NextResponse.redirect(cb);
  }

  // Never run session refresh / gating on the auth callback itself. The callback
  // route exchanges the PKCE code for a session and sets the auth cookies on its
  // own response; if middleware also creates a client and refreshes cookies on
  // the same request it can clobber that exchange, leaving the user unauthed and
  // bounced back to /sign-in. Let /auth/* pass straight through.
  if (req.nextUrl.pathname.startsWith("/auth/")) return res;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return res; // not configured → don't gate anything

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return req.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
        cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        cookiesToSet.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });

  // IMPORTANT: getUser() (not getSession()) so the token is validated and the
  // cookie is refreshed via the setAll callback above.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ---- Metered company reports -------------------------------------------
  //
  // Decided here because a page cannot write cookies during render in Next 15,
  // and the meter has to be counted before the page decides what to show. The
  // verdict travels to the page as a request header.
  //
  // Only real document loads count. An RSC prefetch would silently burn a
  // visitor's allowance for a page they never opened, which is the classic way
  // meters end up feeling broken.
  if (!user && req.nextUrl.pathname.startsWith("/company/")) {
    const isPrefetch =
      req.headers.get("next-router-prefetch") === "1" ||
      req.headers.get("purpose") === "prefetch" ||
      req.nextUrl.searchParams.has("_rsc");

    const state = readMeter(req.cookies.get(METER_COOKIE)?.value);
    const allowed = meterAllows(state);

    const headers = new Headers(req.headers);
    headers.set("x-ciq-meter", allowed ? "allow" : "spent");
    // Remaining AFTER this read. Saying "3 left" while spending one of the
    // three is off by one, and the visitor notices when the gate arrives early.
    headers.set("x-ciq-meter-left", String(allowed ? Math.max(0, meterRemaining(state) - 1) : 0));
    res = NextResponse.next({ request: { headers } });

    if (allowed && !isPrefetch) {
      const next = { ...state, count: state.count + 1 };
      res.cookies.set(METER_COOKIE, serialiseMeter(next), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 24 * 40, // past a month rollover, then it resets itself
      });
    }
    return res;
  }

  if (!user && req.nextUrl.pathname.startsWith("/app")) {
    const signIn = req.nextUrl.clone();
    signIn.pathname = "/sign-in";
    // Keep the query: an email link to /app/upgrade carries the chosen plan in it.
    signIn.search = "";
    signIn.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
    return NextResponse.redirect(signIn);
  }

  return res;
}

export const config = {
  // Run on everything except Next internals and static assets. This keeps the
  // session fresh on public pages too (so the report can show its unlocked
  // state) without paying the cost on asset requests.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|json)$).*)"],
};
