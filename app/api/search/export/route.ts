// The whole list behind a search, for paid plans: same query string as
// /api/search, up to 5,000 companies in one response. The browser scores, sorts
// and filters it, then builds the CSV or saves it to a prospect list.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { CompaniesHouseError } from "@/lib/companies-house";
import { fullList, hasCheckedFilters, readRegisterQuery } from "@/lib/register-search";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const limited = rateLimit(req, "search-export", 10);
  if (limited) return limited;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hasProAccess(user))) {
    return NextResponse.json({ error: "Full lists are part of the paid plans." }, { status: 403 });
  }

  if (hasCheckedFilters(req.nextUrl.searchParams)) {
    return NextResponse.json({ error: "A full list can’t use the filing, owner or accounts filters. Clear them and search again." }, { status: 400 });
  }
  const query = readRegisterQuery(req.nextUrl.searchParams);
  if (!query.q && !query.hasFacets) {
    return NextResponse.json({ error: "Search for something first." }, { status: 400 });
  }
  try {
    return NextResponse.json(await fullList(query));
  } catch (e) {
    const busy = e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited");
    if (!busy) console.error("full list failed", e);
    return NextResponse.json(
      {
        error: busy
          ? "Companies House is busy right now. Try the full list again in about five minutes."
          : "The register didn’t return the full list. Try again in a moment.",
      },
      { status: busy ? 503 : 502 }
    );
  }
}
