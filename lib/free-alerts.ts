// ============================================================
// Free new-company alerts — data access + email
// ------------------------------------------------------------
// The lead-magnet backend: store an email-only subscription, send a welcome
// email, and (weekly, via cron) a personalized digest of newly incorporated
// companies matching the subscriber's sector/region. Reuses the Resend pattern
// (lib/leads.ts) and `explore` (lib/data.ts). Degrades gracefully with no
// Supabase (won't store) or no Resend (won't email) — never throws.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { explore } from "@/lib/data";
import { isoDaysAgo } from "@/lib/companies-house";
import { deriveIdentity } from "@/lib/identity";
import { alertScopeLabel } from "@/lib/alert-options";
import { emailPage, esc, listEmailHtml, type ListedCompany } from "@/lib/list-email";
import { marketSearchHref } from "@/lib/market-link";
import { SITE_URL } from "@/lib/site";
import { sendProductEmail } from "@/lib/send-email";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface Subscriber {
  id: string;
  email: string;
  first_name: string | null;
  company: string | null;
  sector: string; // '' = any
  region: string; // '' = anywhere
  token: string;
  status: string;
  last_sent_at: string | null;
}

const unsubscribeUrl = (token: string) => `${SITE_URL}/api/free-alerts/unsubscribe?token=${encodeURIComponent(token)}`;

/** Lets mail apps show their own unsubscribe button. */
const unsubscribeHeaders = (token?: string) =>
  token ? { "List-Unsubscribe": `<${unsubscribeUrl(token)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined;

// ---- Email templates (design shared with the daily emails) ----
const shell = (inner: string, preview: string, unsubToken?: string) =>
  emailPage({
    preview,
    inner: `<div style="font-size:15px;line-height:1.6;color:#33435F">${inner}</div>`,
    footer: `Sourced from Companies House.${unsubToken ? ` You’re getting this because you asked for new-company alerts. <a href="${unsubscribeUrl(unsubToken)}" style="color:#52617B">Unsubscribe</a>` : ""}`,
  });

function welcomeHtml(greeting: string, scope: string, href: string, token?: string): string {
  return shell(
    `<div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#0B1730;margin-bottom:8px">You’re subscribed</div>
     ${esc(greeting)}, once a week we’ll email you a short summary of <strong>${esc(scope)}</strong>, straight from the Companies House register.
     <div style="margin-top:20px"><a href="${esc(SITE_URL + href)}" style="display:block;background:#C2410C;color:#ffffff;text-align:center;padding:13px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">See the newest ones now</a></div>`,
    "Your first email arrives within a week.",
    token,
  );
}

/** Opens without an account, unlike the workspace. */
const scopeHref = (sector: string, region: string) =>
  sector || region ? marketSearchHref({ sector: sector || undefined, region: region || undefined, incorporated: "30d" }) : "/new-companies";

function digestHtml(greeting: string, scope: string, found: { total: number; companies: ListedCompany[] }, s: Subscriber): string {
  return listEmailHtml({
    lists: [
      {
        label: `${scope[0].toUpperCase()}${scope.slice(1)}, this week`,
        ...found,
        href: scopeHref(s.sector, s.region),
        stop: { url: unsubscribeUrl(s.token), label: "Unsubscribe" },
      },
    ],
    campaign: "weekly_alert",
    greeting,
    note: `Want these every morning? <a href="${SITE_URL}/pricing" style="color:#2457D6">See the plans</a>`,
    footer: "You’re getting this because you asked for new-company alerts. Sourced from Companies House.",
  });
}

// ---- Subscribe ----
export interface SubscribeInput {
  email: string;
  firstName?: string;
  company?: string;
  sector?: string;
  region?: string;
  source?: string;
}

const DAY_MS = 86_400_000;
/** Weekly emails one address can have. Anyone can type anyone's address into the
 *  form, so without a limit it could be used to flood a stranger. */
const MAX_PER_ADDRESS = 5;

export async function subscribeFreeAlert(input: SubscribeInput): Promise<{ ok: boolean; error?: string }> {
  const email = (input.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, error: "A valid email is required." };

  const id = deriveIdentity(email, { firstName: input.firstName, company: input.company });
  const sector = (input.sector || "").trim();
  const region = (input.region || "").trim();
  const scope = alertScopeLabel(sector, region);

  const admin = getSupabaseAdmin();
  let token: string | undefined;
  let welcome = true;
  if (admin) {
    const { data: rows, error: readError } = await admin.from("alert_subscribers").select("sector,region,status,created_at").eq("email", email);
    if (readError) return { ok: false, error: "Couldn’t save your subscription — try again." };
    const active = (rows ?? []).filter((r) => r.status === "active");
    const already = active.some((r) => r.sector === sector && r.region === region);
    if (!already && active.length >= MAX_PER_ADDRESS) {
      return { ok: false, error: `That address already gets ${MAX_PER_ADDRESS} weekly emails. Unsubscribe from one to add another.` };
    }
    // One welcome a day per address, and none for a subscription it already has.
    welcome = !already && !(rows ?? []).some((r) => Date.now() - Date.parse(r.created_at) < DAY_MS);

    const { data, error } = await admin
      .from("alert_subscribers")
      .upsert(
        {
          email,
          first_name: input.firstName?.trim() || id.firstName,
          company: input.company?.trim() || id.company,
          sector,
          region,
          source: input.source ?? null,
          status: "active",
        },
        { onConflict: "email,sector,region" },
      )
      .select("token")
      .maybeSingle();
    if (error) return { ok: false, error: "Couldn’t save your subscription — try again." };
    token = (data?.token as string) ?? undefined;
  }

  // Welcome email (also serves as the opt-in confirmation). Best-effort.
  if (welcome) {
    await sendProductEmail("free-alert welcome", email, "You’re subscribed to CompaniesIQ new-company alerts", welcomeHtml(id.greeting, scope, scopeHref(sector, region), token), {
      headers: unsubscribeHeaders(token),
    });
  }
  return { ok: true };
}

export async function unsubscribeByToken(token: string): Promise<"done" | "unknown" | "failed"> {
  const admin = getSupabaseAdmin();
  if (!admin) return "failed";
  const { data, error } = await admin.from("alert_subscribers").update({ status: "unsubscribed" }).eq("token", token).select("id");
  if (error) return "failed";
  return data?.length ? "done" : "unknown";
}

async function getActiveSubscribers(): Promise<Subscriber[]> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  const { data, error } = await admin.from("alert_subscribers").select("*").eq("status", "active");
  if (error) throw new Error("Could not load subscribers.");
  return (data ?? []) as Subscriber[];
}

// ---- Weekly digest ----
/** New (last `days`) companies for a sector/region scope: the real total, and
 *  the newest 1,000 when a week holds more. */
async function newCompaniesFor(sector: string, region: string, days = 7) {
  const { total, results } = await explore({
    sector: sector || undefined,
    // Every SIC code in the sector, not whichever of 100 sampled companies
    // happened to be in it.
    sectorBySic: true,
    newest: true,
    region: region || undefined,
    incorporatedFrom: isoDaysAgo(days),
    incorporatedTo: isoDaysAgo(0),
    status: ["active"],
    size: 1000,
    regionTermSize: 1000,
  });
  return { total: Math.max(total, results.length), companies: results };
}

export interface DigestRun {
  subscribers: number;
  scopes: number;
  sent: number;
  /** Already sent this week, so a re-run after a failure doesn't repeat them. */
  skipped: number;
  /** Subscribers who should have had an email and didn't. */
  failed: number;
}

const RESEND_AFTER_MS = 5 * 86_400_000;

/**
 * Send the weekly digest to every active subscriber. Groups by (sector, region)
 * so the Companies House query runs once per distinct scope. One failure never
 * stops the rest; every failure is counted and logged. Called by the cron route.
 */
export async function runFreeAlertDigest(): Promise<DigestRun> {
  const subs = await getActiveSubscribers();
  const due = subs.filter((s) => !s.last_sent_at || Date.now() - Date.parse(s.last_sent_at) > RESEND_AFTER_MS);
  const run: DigestRun = { subscribers: subs.length, scopes: 0, sent: 0, skipped: subs.length - due.length, failed: 0 };

  const byScope = new Map<string, Subscriber[]>();
  for (const s of due) {
    const key = `${s.sector}||${s.region}`;
    (byScope.get(key) ?? byScope.set(key, []).get(key)!).push(s);
  }
  run.scopes = byScope.size;

  const admin = getSupabaseAdmin();
  for (const [key, group] of byScope) {
    const [sector, region] = key.split("||");
    const scope = alertScopeLabel(sector, region);
    let found: Awaited<ReturnType<typeof newCompaniesFor>>;
    try {
      found = await newCompaniesFor(sector, region);
    } catch (e) {
      run.failed += group.length;
      console.error(`[free-alert] search failed for "${scope}"`, e instanceof Error ? e.message : e);
      continue;
    }
    if (!found.companies.length) continue; // nothing new → don't send an empty email
    for (const s of group) {
      const greeting = deriveIdentity(s.email, { firstName: s.first_name, company: s.company }).greeting;
      // Without a sector the scope already reads "new companies in …".
      const subject = `${found.total.toLocaleString("en-GB")} ${sector ? "new " : ""}${scope} this week`;
      const r = await sendProductEmail("free-alert digest", s.email, subject, digestHtml(greeting, scope, found, s), {
        headers: unsubscribeHeaders(s.token),
      });
      if (!r.ok) {
        run.failed++;
        continue;
      }
      run.sent++;
      if (admin) {
        const { error } = await admin.from("alert_subscribers").update({ last_sent_at: new Date().toISOString() }).eq("id", s.id);
        if (error) console.error("[free-alert] sent but last_sent_at not saved", error.message);
      }
    }
  }
  return run;
}
