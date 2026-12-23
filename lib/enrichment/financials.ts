// ============================================================
// Company financials from filed accounts (iXBRL) — Phase 1
// ------------------------------------------------------------
// Fetches a company's latest accounts filing from Companies House, downloads
// the iXBRL (XHTML) document, and parses a curated set of financial concepts.
// Free (Open Government Licence). Part of the fenced ENRICHMENT layer — same
// ethos as lib/enrichment/places.ts: a measured, sourced value, or null =
// "Not Assessed". Never fabricated. See docs/financials-ixbrl.md.
//
// Phase 1 is a proof: on-demand fetch + parse for one company (no cache, no
// filters). The regex-based iXBRL reader is deliberately targeted at flat
// ix:nonFraction facts + context period dates; Phase 2 can harden it.
import "server-only";
import { getAccountsFilings, type AccountsFiling } from "@/lib/companies-house";
import { quota } from "@/lib/ch-quota";
import { accountsTypeOf, isOwnAccounts, latestAccounts, madeUpDate } from "./accounts-filing";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { unstable_cache } from "next/cache";
import type { AccountsYear, CompanyFinancials } from "./financials-types";
import { parseIxbrlConcepts } from "./ixbrl-parse";

const SOURCE = "Companies House filed accounts (iXBRL)";
/** Companies the backfill checks at a time. */
const WORKERS = 4;
export const FIN_TTL_MS = 120 * 86_400_000; // accounts are annual — long cache TTL

export function isFinancialsConfigured(): boolean {
  return !!process.env.COMPANIES_HOUSE_API_KEY;
}

function authHeader(): string {
  const key = process.env.COMPANIES_HOUSE_API_KEY || "";
  return "Basic " + Buffer.from(`${key}:`).toString("base64");
}

const notAssessed = (n: string): CompanyFinancials => ({
  companyNumber: n,
  assessed: false,
  accountsType: null,
  periodEnd: null,
  filedOn: null,
  turnover: null,
  netAssets: null,
  cash: null,
  employees: null,
  prevPeriodEnd: null,
  prevTurnover: null,
  prevNetAssets: null,
  prevEmployees: null,
  source: SOURCE,
  checkedAt: new Date().toISOString(),
});

// ---- Fetch orchestration ----
/**
 * What a live check found. `temporary` means Companies House couldn't be asked
 * (429, 5xx, timeout, network), so `financials` says nothing about the company
 * and must not be cached: a cached row is trusted for FIN_TTL_MS.
 */
export interface LiveCheck {
  financials: CompanyFinancials;
  temporary: boolean;
}

/**
 * GET from the document API. Null when the document genuinely isn't there in
 * that format; throws for anything that may work later. A refused key (401/403)
 * is about us, not the company, so it counts as "may work later" too.
 */
async function getDocument(url: string, accept: string, timeoutMs: number): Promise<Response | null> {
  const res = await fetch(url, { headers: { Authorization: authHeader(), Accept: accept }, signal: AbortSignal.timeout(timeoutMs) });
  if (res.ok) return res;
  if (res.status === 404 || res.status === 406 || res.status === 410) return null;
  throw new Error(`Companies House document API returned ${res.status}`);
}

/** One set of accounts as iXBRL. Null when it was filed in a format we can't
 *  read figures from; throws when it may work later. */
async function readAccountsDocument(metadataUrl: string): Promise<string | null> {
  const metaRes = await getDocument(metadataUrl, "application/json", 12_000);
  const meta = metaRes ? ((await metaRes.json()) as { links?: { document?: string }; resources?: Record<string, unknown> }) : null;
  const contentUrl = meta?.links?.document || `${metadataUrl}/content`;
  const hasXhtml = !meta?.resources || Object.keys(meta.resources).some((k) => k.includes("xhtml") || k.includes("xml"));
  if (!hasXhtml) return null; // PDF-only

  const res = await getDocument(contentUrl, "application/xhtml+xml", 15_000);
  if (!res || (res.headers.get("content-type") || "").includes("pdf")) return null;
  const xhtml = await res.text();
  return /<ix:nonfraction/i.test(xhtml) ? xhtml : null;
}

/** Sets of accounts read for the several-years table; each also gives the year before. */
const HISTORY_SETS = 4;

/**
 * Up to five years of accounts, newest first, for the downloaded report. Kept a
 * week. Throws when Companies House can't be reached, so a failure isn't kept.
 */
export const getAccountsHistory = unstable_cache(
  async (number: string): Promise<AccountsYear[]> => {
    const seen = new Set<string>();
    const sets = (await getAccountsFilings(number)).filter((f) => {
      const end = isOwnAccounts(f) && f.links?.document_metadata ? madeUpDate(f) : null;
      return !!end && !seen.has(end) && !!seen.add(end); // newest first, so an amended set wins
    });
    const read = await Promise.all(
      sets.slice(0, HISTORY_SETS).map(async (f) => {
        const type = accountsTypeOf(f.description);
        const xhtml = type === "dormant" ? null : await readAccountsDocument(f.links!.document_metadata!);
        return { end: madeUpDate(f)!, type, parsed: xhtml ? parseIxbrlConcepts(xhtml) : null };
      })
    );
    const years: AccountsYear[] = read.map(({ end, type, parsed }) => ({
      periodEnd: end,
      type,
      turnover: parsed?.turnover ?? null,
      netAssets: parsed?.netAssets ?? null,
      cash: parsed?.cash ?? null,
      employees: parsed?.employees ?? null,
    }));
    // Older accounts were often scans, but the next year's file repeats their figures.
    read.forEach(({ parsed }, i) => {
      const y = years[i + 1];
      if (!parsed || !y || parsed.prevPeriodEnd !== y.periodEnd || y.type === "dormant") return;
      y.turnover ??= parsed.prevTurnover;
      y.netAssets ??= parsed.prevNetAssets;
      y.employees ??= parsed.prevEmployees;
    });
    // The oldest set's own comparison column gives one more year.
    const last = read[read.length - 1];
    const older = sets[HISTORY_SETS];
    if (older && last?.parsed?.prevPeriodEnd && last.parsed.prevPeriodEnd === madeUpDate(older)) {
      const p = last.parsed;
      years.push({ periodEnd: p.prevPeriodEnd!, type: accountsTypeOf(older.description), turnover: p.prevTurnover, netAssets: p.prevNetAssets, cash: null, employees: p.prevEmployees });
    }
    return years;
  },
  ["accounts-history-v1"],
  { revalidate: 7 * 86_400 }
);

// ---- Cache (public.companies fin_* columns) ----
function fresh(ts?: string | null): boolean {
  if (!ts) return false;
  const t = Date.parse(ts);
  return Number.isFinite(t) && Date.now() - t < FIN_TTL_MS;
}

/** The stored figures, if fresh. Never asks Companies House. */
export async function readCache(number: string): Promise<CompanyFinancials | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data } = await admin
    .from("companies")
    .select(
      "fin_turnover,fin_net_assets,fin_cash,fin_employees,fin_accounts_type,fin_period_end,fin_checked_at,fin_prev_turnover,fin_prev_net_assets,fin_prev_employees,fin_prev_period_end",
    )
    .eq("number", number)
    .maybeSingle();
  if (!data || !fresh(data.fin_checked_at as string)) return null;
  const turnover = (data.fin_turnover as number) ?? null;
  const netAssets = (data.fin_net_assets as number) ?? null;
  const cash = (data.fin_cash as number) ?? null;
  const employees = (data.fin_employees as number) ?? null;
  const accountsType = (data.fin_accounts_type as string) ?? null;
  const assessed = accountsType === "dormant" || turnover != null || netAssets != null || cash != null || employees != null;
  return {
    companyNumber: number,
    assessed,
    accountsType,
    periodEnd: (data.fin_period_end as string) ?? null,
    filedOn: null,
    turnover,
    netAssets,
    cash,
    employees,
    prevPeriodEnd: (data.fin_prev_period_end as string) ?? null,
    prevTurnover: (data.fin_prev_turnover as number) ?? null,
    prevNetAssets: (data.fin_prev_net_assets as number) ?? null,
    prevEmployees: (data.fin_prev_employees as number) ?? null,
    source: SOURCE,
    checkedAt: data.fin_checked_at as string,
  };
}

async function writeCache(number: string, f: CompanyFinancials, name?: string): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  const row = {
    fin_turnover: f.turnover,
    fin_net_assets: f.netAssets,
    fin_cash: f.cash,
    fin_employees: f.employees,
    fin_accounts_type: f.accountsType,
    fin_period_end: f.periodEnd,
    fin_prev_turnover: f.prevTurnover,
    fin_prev_net_assets: f.prevNetAssets,
    fin_prev_employees: f.prevEmployees,
    fin_prev_period_end: f.prevPeriodEnd,
    fin_checked_at: new Date().toISOString(),
  };
  try {
    // With a name we can create the cache row; otherwise update an existing one
    // (companies.name is NOT NULL, so a blind upsert without it would fail).
    if (name) await admin.from("companies").upsert({ number, name, ...row }, { onConflict: "number" });
    else await admin.from("companies").update(row).eq("number", number);
  } catch {
    /* best-effort — never block a render */
  }
}

/** Cache-first check. Only a genuine answer is written to the cache. */
export async function checkFinancials(number: string, name?: string): Promise<LiveCheck> {
  const cached = await readCache(number);
  if (cached) return { financials: cached, temporary: false };
  const live = await fetchLiveFinancials(number);
  if (!live.temporary) await writeCache(number, live.financials, name);
  return live;
}

/**
 * Cache-first financials. Returns the cached row when fresh (zero CH calls);
 * otherwise fetches + parses the latest accounts and writes the cache. Pass
 * `name` so a not-yet-cached company can be inserted (callers usually have it).
 * If Companies House can't be reached the result is "Not Assessed" and nothing
 * is written, so the next request tries again.
 */
export async function getCompanyFinancials(number: string, opts: { name?: string } = {}): Promise<CompanyFinancials> {
  return (await checkFinancials(number, opts.name)).financials;
}

/**
 * Cron-driven backfill: check a bounded batch of cached companies that haven't
 * been checked and may have filed: old enough for first accounts (~15 months),
 * or with no incorporation date stored (rows made by opening a company page).
 * Those known to have filed go first. Reuses the cache-first fetch (so each
 * company caches itself). Stops once the shared Companies House allowance is
 * down to the reserve kept for the site; a later run carries on.
 * `unavailable` counts companies Companies House couldn't answer for; they stay
 * unchecked, so a later run picks them up.
 */
export async function backfillFinancialsBatch(
  limit = 60,
): Promise<{ checked: number; withFigures: number; unavailable: number; stoppedEarly: boolean }> {
  const admin = getSupabaseAdmin();
  if (!admin || !isFinancialsConfigured()) return { checked: 0, withFigures: 0, unavailable: 0, stoppedEarly: false };
  const cutoff = new Date(Date.now() - 456 * 86_400_000).toISOString().slice(0, 10); // ~15 months
  const { data, error } = await admin
    .from("companies")
    .select("number,name")
    .is("fin_checked_at", null)
    .or(`incorporated.lt.${cutoff},incorporated.is.null`)
    .order("fin_accounts_type", { ascending: true, nullsFirst: false })
    .order("incorporated", { ascending: false, nullsFirst: false })
    .order("number", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`Financials backfill read failed: ${error.message}`);
  const rows = (data ?? []) as { number: string; name: string }[];

  let checked = 0;
  let withFigures = 0;
  let unavailable = 0;
  let stoppedEarly = false;
  let i = 0;
  const worker = async () => {
    while (i < rows.length) {
      // Each company costs up to 3 requests, and the other workers may be mid-company.
      if (!quota.allowsLow(3 * WORKERS)) {
        stoppedEarly = true;
        return;
      }
      const row = rows[i++];
      try {
        const { financials: f, temporary } = await checkFinancials(row.number, row.name);
        if (temporary) {
          unavailable++;
          continue;
        }
        checked++;
        if (f.netAssets != null || f.turnover != null) withFigures++;
      } catch {
        /* skip this one */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(WORKERS, rows.length) }, worker));
  return { checked, withFigures, unavailable, stoppedEarly };
}

/**
 * Latest financials for a company, parsed from its most recent accounts filing.
 * Gives an all-null "Not Assessed" result if no accounts, no iXBRL, or a parse
 * miss — never a fabricated figure — and says whether that is the company's
 * real position or only a request that failed.
 */
async function fetchLiveFinancials(number: string): Promise<LiveCheck> {
  const genuine = (financials: CompanyFinancials): LiveCheck => ({ financials, temporary: false });
  const temporary = (financials: CompanyFinancials): LiveCheck => ({ financials, temporary: true });
  if (!isFinancialsConfigured()) return temporary(notAssessed(number));

  // 1. Latest accounts filing.
  let filings: AccountsFiling[];
  try {
    filings = await getAccountsFilings(number);
  } catch {
    return temporary(notAssessed(number));
  }
  const acc = latestAccounts(filings);
  if (!acc?.links?.document_metadata) return genuine(notAssessed(number));

  const base: CompanyFinancials = {
    ...notAssessed(number),
    accountsType: accountsTypeOf(acc.description),
    filedOn: acc.date ?? null,
    periodEnd: madeUpDate(acc),
  };
  if (base.accountsType === "dormant") return genuine({ ...base, assessed: true }); // dormant → no figures, but assessed

  let xhtml: string | null;
  try {
    xhtml = await readAccountsDocument(acc.links.document_metadata);
  } catch {
    return temporary(base);
  }
  if (!xhtml) return genuine(base);

  const parsed = parseIxbrlConcepts(xhtml);
  return genuine({
    ...base,
    assessed: true,
    periodEnd: parsed.periodEnd || base.periodEnd,
    turnover: parsed.turnover,
    netAssets: parsed.netAssets,
    cash: parsed.cash,
    employees: parsed.employees,
    prevPeriodEnd: parsed.prevPeriodEnd,
    prevTurnover: parsed.prevTurnover,
    prevNetAssets: parsed.prevNetAssets,
    prevEmployees: parsed.prevEmployees,
  });
}
