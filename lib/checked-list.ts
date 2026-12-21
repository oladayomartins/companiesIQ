// ============================================================
// Searches with a filing, accounts or owner filter.
//
// Companies House can't filter on any of these, so each candidate has to be
// checked on its own: one request for filing dates, one for owners, about three
// for accounts, from a key that allows 600 every five minutes. A list of 3,000
// can't be answered in one go, so it is worked through in steps. Each step
// settles as many companies as it can, says how far it got, and returns a cursor
// for the next. The cheapest answer always comes first:
//
//   1. too young for the filter to be possible (no overdue accounts in year one)
//   2. our stored answer, if fresh
//   3. ask Companies House, and store the answer for everyone
//
// A company that couldn't be checked is counted, never reported as "no match".
// ============================================================
import "server-only";
import { explore, type EnrichedResult, type ExploreParams } from "@/lib/data";
import * as ch from "@/lib/companies-house";
import { quota } from "@/lib/ch-quota";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { checkFinancials, FIN_TTL_MS } from "@/lib/enrichment/financials";
import type { ListCheck } from "@/lib/list-check";

export interface CheckFilters {
  accountsOverdue?: boolean;
  accountsDueDays?: number; // accounts due within N days
  confirmationDue?: boolean; // confirmation statement overdue, or due within 30 days
  minNetWorth?: number; // £ net assets
  minTurnover?: number; // £
  minEmployees?: number;
  hasAccounts?: boolean;
  ownerNationality?: string;
}

/** Most candidates one search works through (the full-list cap). */
export const CHECK_CAP = 5000;
/** Candidates read from the register at a time. */
const WINDOW = 1000;
/** Companies asked about live in one step, and how long a step keeps starting them. */
export const LIVE_PER_STEP = 60;
const STEP_MS = 15_000;
const CONCURRENCY = 10;
/** Requests left in the window when checking stops, so that searches and company
 *  pages still work. Crawlers already wait at 300. */
export const CHECK_RESERVE = 150;

const DAY = 86_400_000;
const LIVE_TTL_MS = 7 * DAY; // filing dates and owners
const CONFIRMATION_DAYS = 30;

const isoIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const fresh = (ts: unknown, ttl: number) => typeof ts === "string" && Date.now() - Date.parse(ts) < ttl;

const needsFiling = (f: CheckFilters) => !!(f.accountsOverdue || f.accountsDueDays || f.confirmationDue);
const needsAccounts = (f: CheckFilters) => f.minNetWorth != null || f.minTurnover != null || f.minEmployees != null || !!f.hasAccounts;

export const hasChecks = (f: CheckFilters): boolean => needsFiling(f) || needsAccounts(f) || !!f.ownerNationality;

/**
 * True when the filter can't match yet, whatever the record says. By law first
 * accounts cover at least six months and are due no sooner than a year after
 * incorporation; a first confirmation statement is due after a year and 14 days.
 */
export function tooYoung(incorporated: string | undefined, f: CheckFilters): boolean {
  if (!incorporated) return false;
  const age = (Date.now() - Date.parse(incorporated)) / DAY;
  return (
    (!!f.accountsOverdue && age < 365) ||
    (!!f.accountsDueDays && age < 365 - f.accountsDueDays) ||
    (!!f.confirmationDue && age < 365 - CONFIRMATION_DAYS) ||
    (needsAccounts(f) && age < 180)
  );
}

function filingMatches(r: EnrichedResult, f: CheckFilters): boolean {
  const today = isoIn(0);
  const dueWithin = (d: string | undefined, days: number) => !!d && d >= today && d <= isoIn(days);
  if (f.accountsOverdue && !r.accountsOverdue) return false;
  if (f.accountsDueDays && !dueWithin(r.accountsNextDue, f.accountsDueDays)) return false;
  if (f.confirmationDue && !r.confirmationOverdue && !dueWithin(r.confirmationNextDue, CONFIRMATION_DAYS)) return false;
  return true;
}

// A figure we don't have can't be shown to meet a threshold, so it doesn't match.
function accountsMatch(r: EnrichedResult, f: CheckFilters): boolean {
  const atLeast = (v: number | null | undefined, min?: number) => min == null || (v != null && v >= min);
  if (f.hasAccounts && !r.finAccountsType) return false;
  return atLeast(r.finNetAssets, f.minNetWorth) && atLeast(r.finTurnover, f.minTurnover) && atLeast(r.finEmployees, f.minEmployees);
}

type Row = Record<string, unknown>;

async function storedRows(numbers: string[]): Promise<Map<string, Row>> {
  const admin = getSupabaseAdmin();
  const out = new Map<string, Row>();
  if (!admin) return out;
  const chunks = Array.from({ length: Math.ceil(numbers.length / 200) }, (_, i) => numbers.slice(i * 200, i * 200 + 200));
  await Promise.all(
    chunks.map(async (chunk) => {
      const { data } = await admin
        .from("companies")
        .select(
          "number,accounts_next_due,accounts_overdue,confirmation_next_due,confirmation_overdue,filing_checked_at,psc_nationalities,psc_checked_at,fin_turnover,fin_net_assets,fin_employees,fin_accounts_type,fin_checked_at"
        )
        .in("number", chunk);
      for (const row of (data ?? []) as Row[]) out.set(row.number as string, row);
    })
  );
  return out;
}

/** Copy the fresh parts of a stored row onto `r`; returns what still has to be asked. */
function applyStored(r: EnrichedResult, row: Row | undefined, f: CheckFilters) {
  const ask = { filing: needsFiling(f), owners: !!f.ownerNationality, accounts: needsAccounts(f) };
  if (ask.filing && fresh(row?.filing_checked_at, LIVE_TTL_MS)) {
    r.accountsNextDue = (row!.accounts_next_due as string) ?? undefined;
    r.accountsOverdue = (row!.accounts_overdue as boolean) ?? undefined;
    r.confirmationNextDue = (row!.confirmation_next_due as string) ?? undefined;
    r.confirmationOverdue = (row!.confirmation_overdue as boolean) ?? undefined;
    ask.filing = false;
  }
  if (ask.owners && fresh(row?.psc_checked_at, LIVE_TTL_MS) && Array.isArray(row!.psc_nationalities)) {
    r.pscNationalities = row!.psc_nationalities as string[];
    ask.owners = false;
  }
  if (ask.accounts && fresh(row?.fin_checked_at, FIN_TTL_MS)) {
    r.finNetAssets = (row!.fin_net_assets as number) ?? null;
    r.finTurnover = (row!.fin_turnover as number) ?? null;
    r.finEmployees = (row!.fin_employees as number) ?? null;
    r.finAccountsType = (row!.fin_accounts_type as string) ?? null;
    ask.accounts = false;
  }
  return ask;
}

const registerFields = (r: EnrichedResult): Row => ({
  number: r.number,
  name: r.name,
  status: r.status,
  incorporated: r.incorporated ?? null,
  sic_codes: r.sicCodes,
  primary_sector: r.classification?.sector ?? null,
  primary_category: r.classification?.category ?? null,
  region: r.region ?? null,
  postcode: r.postcode ?? null,
  updated_at: new Date().toISOString(),
});

/** Where a step starts: a register window, and how far into it. Null if malformed. */
export function readCursor(s: string | null): { start: number; skip: number } | null {
  const m = /^(\d{1,4})\.(\d{1,4})$/.exec(s ?? "");
  if (!m) return null;
  const [start, skip] = [Number(m[1]), Number(m[2])];
  return start % WINDOW === 0 && start < CHECK_CAP && skip <= WINDOW ? { start, skip } : null;
}

export interface CheckedStep {
  /** Matches found in this step. */
  total: number;
  results: EnrichedResult[];
  live: false;
  cache: true;
  check: ListCheck;
}

export async function checkStep(params: ExploreParams, f: CheckFilters, cursor: { start: number; skip: number } | null): Promise<CheckedStep> {
  const deadline = Date.now() + STEP_MS;
  const nationality = f.ownerNationality?.toLowerCase();
  const results: EnrichedResult[] = [];
  const seen = new Set<string>();
  // Written separately: one upsert of mixed rows would blank the columns a row lacks.
  const filingRows: Row[] = [];
  const ownerRows: Row[] = [];
  let { start, skip } = cursor ?? { start: 0, skip: 0 };
  let [live, checked, failed, of] = [0, 0, 0, 0];
  let [busy, capped, about] = [false, false, false];
  let next: string | null = null;

  const lowOnQuota = () => {
    const left = quota.remaining();
    return left != null && left <= CHECK_RESERVE;
  };

  for (;;) {
    const page = await explore({ ...params, startIndex: start, size: WINDOW, regionTermSize: WINDOW, sectorBySic: true });
    const scan = page.scan ?? page.total;
    of = Math.min(page.total, CHECK_CAP);
    capped = scan > CHECK_CAP;
    about = !!page.about;
    const rows = page.results.slice(skip);
    const stored = await storedRows(rows.filter((r) => !tooYoung(r.incorporated, f)).map((r) => r.number));

    // Companies are started in order, and a worker that can't go on leaves the
    // rest: everything before `stopAt` is settled, everything after is for later.
    const found: (EnrichedResult | null)[] = new Array(rows.length).fill(null);
    const missed = new Set<number>();
    let i = 0;
    let stopAt = rows.length;
    const stop = (idx: number, isBusy: boolean) => {
      stopAt = Math.min(stopAt, idx);
      busy ||= isBusy;
    };

    const settle = async (idx: number): Promise<void> => {
      if (tooYoung(rows[idx].incorporated, f)) return;
      const r: EnrichedResult = { ...rows[idx] };
      const ask = applyStored(r, stored.get(r.number), f);
      // What we already know may rule it out without a request.
      if (needsFiling(f) && !ask.filing && !filingMatches(r, f)) return;
      const owned = () => (r.pscNationalities ?? []).some((n) => n.toLowerCase() === nationality);
      if (nationality && !ask.owners && !owned()) return;
      if (needsAccounts(f) && !ask.accounts && !accountsMatch(r, f)) return;

      if (ask.filing || ask.owners || ask.accounts) {
        if (lowOnQuota()) return stop(idx, true);
        if (live >= LIVE_PER_STEP || Date.now() > deadline) return stop(idx, false);
        live++;
        try {
          if (ask.filing) {
            const c = await ch.getCompany(r.number);
            r.accountsNextDue = c.accounts?.nextDue;
            r.accountsOverdue = c.accounts?.overdue ?? false;
            r.confirmationNextDue = c.confirmationStatement?.nextDue;
            r.confirmationOverdue = c.confirmationStatement?.overdue ?? false;
            filingRows.push({
              ...registerFields(r),
              accounts_next_due: c.accounts?.nextDue ?? null,
              accounts_overdue: c.accounts?.overdue ?? null,
              accounts_last_made_up: c.accounts?.lastMadeUpTo ?? null,
              confirmation_next_due: c.confirmationStatement?.nextDue ?? null,
              confirmation_overdue: c.confirmationStatement?.overdue ?? null,
              filing_checked_at: new Date().toISOString(),
            });
            if (!filingMatches(r, f)) return;
          }
          if (ask.owners) {
            const pscs = await ch.getPSCs(r.number);
            r.pscNationalities = [...new Set(pscs.filter((p) => p.active && p.nationality).map((p) => p.nationality as string))];
            ownerRows.push({ ...registerFields(r), psc_nationalities: r.pscNationalities, psc_checked_at: new Date().toISOString() });
            if (!owned()) return;
          }
          if (ask.accounts) {
            const { financials: fin, temporary } = await checkFinancials(r.number, r.name);
            if (temporary) throw new Error("accounts unavailable");
            r.finNetAssets = fin.netAssets;
            r.finTurnover = fin.turnover;
            r.finEmployees = fin.employees;
            r.finAccountsType = fin.accountsType;
            if (!accountsMatch(r, f)) return;
          }
        } catch {
          // Out of requests: come back to this one. Anything else is one company's
          // problem, so count it and carry on.
          if (quota.remaining() === 0) return stop(idx, true);
          missed.add(idx);
          return;
        }
      }
      found[idx] = r;
    };

    const worker = async () => {
      while (i < rows.length && i < stopAt) await settle(i++);
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    checked += stopAt;
    failed += [...missed].filter((idx) => idx < stopAt).length;
    for (const r of found.slice(0, stopAt)) {
      if (r && !seen.has(r.number)) {
        seen.add(r.number);
        results.push(r);
      }
    }
    if (stopAt < rows.length) {
      next = `${start}.${skip + stopAt}`;
      break;
    }
    start += WINDOW;
    skip = 0;
    if (start >= Math.min(scan, CHECK_CAP)) break;
    if (live >= LIVE_PER_STEP || Date.now() > deadline || lowOnQuota()) {
      busy ||= lowOnQuota();
      next = `${start}.0`;
      break;
    }
  }

  const admin = getSupabaseAdmin();
  if (admin) {
    for (const rows of [filingRows, ownerRows]) {
      if (!rows.length) continue;
      try {
        await admin.from("companies").upsert(rows, { onConflict: "number" });
      } catch {
        /* best-effort */
      }
    }
  }
  return { total: results.length, results, live: false, cache: true, check: { checked, of, failed, next, busy, capped, about } };
}
