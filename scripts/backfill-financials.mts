// Backfill company financials (iXBRL) into the register cache.
//
// For companies in public.companies that haven't been checked (or --stale),
// fetch their latest accounts, parse the iXBRL, and write the fin_* columns.
// Prioritise recent formations by running after the register ingest. Powers the
// size/health search filters over the cached subset (see docs/financials-ixbrl.md).
//
// Reuses the SAME pure parser as the app (lib/enrichment/ixbrl-parse.ts), so run
// it with tsx (imports .ts):
//   npx tsx scripts/backfill-financials.mts                 # up to 500 unchecked rows
//   npx tsx scripts/backfill-financials.mts --limit 5000    # more in one pass
//   npx tsx scripts/backfill-financials.mts --stale 180     # re-check rows older than N days
//
// Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
// COMPANIES_HOUSE_API_KEY from the environment or .env.local. Respects CH's
// 600-req/5-min limit (concurrency 4).
//
// A request that fails (429, 5xx, timeout, refused key) says nothing about the
// company, so nothing is saved: the site trusts a saved row for 120 days. The
// company stays unchecked for a later run, and the run stops early, with a
// non-zero exit, once Companies House is clearly not answering.
import { readFileSync } from "node:fs";
import { parseIxbrlConcepts } from "../lib/enrichment/ixbrl-parse.ts";
import { QuotaGuard } from "../lib/ch-quota.ts";

function env(name: string): string | null {
  if (process.env[name]) return process.env[name] as string;
  try {
    const file = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
    const line = file.split("\n").find((l) => l.startsWith(name + "="));
    if (line) return line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
  } catch {
    /* no .env.local */
  }
  return null;
}

const SUPABASE_URL = env("NEXT_PUBLIC_SUPABASE_URL");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
// The batch key keeps a long backfill from spending the live site's rate limit.
const CH_KEY = env("COMPANIES_HOUSE_BATCH_API_KEY") || env("COMPANIES_HOUSE_API_KEY");
if (!SUPABASE_URL || !SERVICE_KEY || !CH_KEY) {
  console.error("✗ NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and COMPANIES_HOUSE_API_KEY are required.");
  process.exit(1);
}

const args = process.argv.slice(2);
const LIMIT = Number(args[args.indexOf("--limit") + 1]) || 500;
const STALE_DAYS = args.includes("--stale") ? Number(args[args.indexOf("--stale") + 1]) || 180 : null;
const CONCURRENCY = 4;
const PAGE = 200;
/** Failures in a row that mean Companies House is down, not one bad document. */
const STOP_AFTER = 20;
/** Failures in one run before giving up anyway (they are re-read with each page). */
const MAX_LEFT = 500;

const REST = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/companies`;
const sbHeaders = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" };
const CH = "https://api.company-information.service.gov.uk";
const chAuth = "Basic " + Buffer.from(`${CH_KEY}:`).toString("base64");

// Only companies old enough to have filed first accounts (~15 months post-
// incorporation) — newer ones have nothing to parse, so skip them.
const ELIGIBLE = `&incorporated=lt.${new Date(Date.now() - 456 * 86_400_000).toISOString().slice(0, 10)}`;

function selectFilter(): string {
  if (STALE_DAYS) {
    const cutoff = new Date(Date.now() - STALE_DAYS * 86_400_000).toISOString();
    return `&or=(fin_checked_at.is.null,fin_checked_at.lt.${cutoff})${ELIGIBLE}`;
  }
  return `&fin_checked_at=is.null${ELIGIBLE}`;
}

// Companies this run couldn't check. They still match the filter and sort first,
// so without this every page would be the same failures again.
const left = new Set<string>();

async function selectBatch(): Promise<{ number: string }[]> {
  const url = `${REST}?select=number&order=incorporated.desc.nullslast,number&limit=${PAGE + left.size}${selectFilter()}`;
  const res = await fetch(url, { headers: sbHeaders });
  if (!res.ok) throw new Error(`select ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { number: string }[]).filter((c) => !left.has(c.number));
}

// On the live site's key (no COMPANIES_HOUSE_BATCH_API_KEY), never dip into the
// reserve its company pages need: every response reports the key's remaining
// 5-minute budget, and we pause until the window resets once it's down to the
// reserve. The batch key, when set, has its own budget and skips this.
const SHARED_KEY = !env("COMPANIES_HOUSE_BATCH_API_KEY");
const guard = new QuotaGuard(Number(env("CH_LOW_RESERVE")) || undefined);
const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Companies House couldn't be asked. `fatal`: it refused our key, so no company will work. */
class Unavailable extends Error {
  fatal: boolean;
  constructor(status: number) {
    super(`Companies House returned ${status}`);
    this.fatal = status === 401;
  }
}

/** The response, or null when the thing genuinely isn't there; throws for anything that may work later. */
async function chFetch(url: string, accept: string): Promise<Response | null> {
  if (SHARED_KEY) {
    const wait = guard.waitMsForLow();
    if (wait > 0) {
      if (guard.shouldWarn()) console.log(`  ⏸ pausing ${Math.round(wait / 1000)}s — the shared Companies House key is down to the live site's reserve`);
      await sleepMs(wait);
    }
  }
  const res = await fetch(url, { headers: { Authorization: chAuth, Accept: accept }, signal: AbortSignal.timeout(15_000) });
  if (SHARED_KEY) {
    const num = (n: string) => (res.headers.get(n) == null ? null : Number(res.headers.get(n)));
    if (res.status === 429) guard.exhausted(num("x-ratelimit-reset"));
    else guard.observe(num("x-ratelimit-remain"), num("x-ratelimit-reset"));
  }
  if (res.ok) return res;
  if (res.status === 404 || res.status === 406 || res.status === 410) return null;
  throw new Unavailable(res.status);
}

async function chJson(url: string): Promise<any | null> {
  return (await chFetch(url, "application/json"))?.json() ?? null;
}

function accountsTypeOf(d?: string): string | null {
  if (!d) return null;
  const s = d.toLowerCase();
  if (s.includes("micro")) return "micro-entity";
  if (s.includes("dormant")) return "dormant";
  if (s.includes("small")) return "small";
  if (s.includes("full")) return "full";
  if (s.includes("group")) return "group";
  return "accounts";
}

interface FinRow {
  fin_turnover: number | null;
  fin_net_assets: number | null;
  fin_cash: number | null;
  fin_employees: number | null;
  fin_accounts_type: string | null;
  fin_period_end: string | null;
  fin_prev_turnover: number | null;
  fin_prev_net_assets: number | null;
  fin_prev_employees: number | null;
  fin_prev_period_end: string | null;
  fin_checked_at: string;
}

async function computeFinancials(number: string): Promise<FinRow> {
  const nowIso = new Date().toISOString();
  const empty: FinRow = { fin_turnover: null, fin_net_assets: null, fin_cash: null, fin_employees: null, fin_accounts_type: null, fin_period_end: null, fin_prev_turnover: null, fin_prev_net_assets: null, fin_prev_employees: null, fin_prev_period_end: null, fin_checked_at: nowIso };
  const fh = await chJson(`${CH}/company/${encodeURIComponent(number)}/filing-history?category=accounts&items_per_page=10`);
  const acc = (fh?.items || []).find((f: any) => (f.category === "accounts" || (f.type || "").startsWith("AA")) && f.links?.document_metadata);
  if (!acc?.links?.document_metadata) return empty;
  const accountsType = accountsTypeOf(acc.description);
  const row: FinRow = { ...empty, fin_accounts_type: accountsType, fin_period_end: acc.description_values?.made_up_date ?? null };
  if (accountsType === "dormant") return row;

  const meta = await chJson(acc.links.document_metadata);
  const contentUrl = meta?.links?.document || `${acc.links.document_metadata}/content`;
  const hasXhtml = !meta?.resources || Object.keys(meta.resources).some((k: string) => k.includes("xhtml") || k.includes("xml"));
  if (!hasXhtml) return row;

  const res = await chFetch(contentUrl, "application/xhtml+xml");
  if (!res || (res.headers.get("content-type") || "").includes("pdf")) return row;
  const xhtml = await res.text();
  if (!/<ix:nonfraction/i.test(xhtml)) return row;
  const p = parseIxbrlConcepts(xhtml);
  return {
    ...row,
    fin_turnover: p.turnover,
    fin_net_assets: p.netAssets,
    fin_cash: p.cash,
    fin_employees: p.employees,
    fin_period_end: p.periodEnd || row.fin_period_end,
    fin_prev_turnover: p.prevTurnover,
    fin_prev_net_assets: p.prevNetAssets,
    fin_prev_employees: p.prevEmployees,
    fin_prev_period_end: p.prevPeriodEnd,
  };
}

async function patch(number: string, row: FinRow): Promise<boolean> {
  const res = await fetch(`${REST}?number=eq.${encodeURIComponent(number)}`, { method: "PATCH", headers: { ...sbHeaders, Prefer: "return=minimal" }, body: JSON.stringify(row) });
  return res.ok;
}

async function main() {
  console.log(`Backfilling financials — limit ${LIMIT}, ${STALE_DAYS ? `stale > ${STALE_DAYS}d` : "unchecked only"}`);
  let started = 0;
  let saved = 0;
  let withFigures = 0;
  let inARow = 0;
  let stop: string | null = null;

  while (started < LIMIT && !stop) {
    const batch = await selectBatch();
    if (!batch.length) break;
    let i = 0;
    async function worker() {
      while (i < batch.length && started < LIMIT && !stop) {
        const { number } = batch[i++];
        started++;
        try {
          const row = await computeFinancials(number).catch(async (e) => {
            if (e instanceof Unavailable && e.fatal) throw e;
            await sleepMs(5000);
            return computeFinancials(number);
          });
          if (!(await patch(number, row))) throw new Error("could not be saved");
          inARow = 0;
          saved++;
          if (row.fin_net_assets != null || row.fin_turnover != null) withFigures++;
        } catch (e) {
          left.add(number);
          console.warn(`  ! ${number}: ${(e as Error).message} — left for a later run`);
          if (e instanceof Unavailable && e.fatal) stop = "Companies House refused the API key";
          else if (++inARow >= STOP_AFTER) stop = `${STOP_AFTER} companies in a row failed`;
          else if (left.size >= MAX_LEFT) stop = `${MAX_LEFT} companies failed`;
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    console.log(`  …${saved} saved, ${withFigures} with figures, ${left.size} left unchecked`);
    if (batch.length < PAGE) break;
  }
  console.log(`${stop ? `✗ Stopped early: ${stop}.` : "✓ Done."} ${saved} saved, ${withFigures} had parseable figures, ${left.size} left for a later run.`);
  if (stop) process.exitCode = 1;
}

try {
  await main();
} catch (e) {
  console.error("✗", e);
  process.exitCode = 1;
}
