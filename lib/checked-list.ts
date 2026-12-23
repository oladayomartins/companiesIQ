// ============================================================
// Searches with a filing, accounts, owner, trading, trigger or contact filter.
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
import { LOOK_BATCH, type ListCheck } from "@/lib/list-check";
import { contactsOnFile, hasContact } from "@/lib/contactable";
import { onFileLabel, type ContactKindFilter, type OnFile } from "@/lib/contact-filter";
import { findSibling, readSignals, saveSiblings, saveSignals, storedSiblings, storedSignals } from "@/lib/lead-signals";
import { isTrading, personName, type Sibling } from "@/lib/report-brief";
import { fmtDate } from "@/lib/format";
import { triggerFor, type LeadSignals, type TriggerId } from "@/lib/triggers";

export interface CheckFilters {
  accountsOverdue?: boolean;
  accountsDueDays?: number; // accounts due within N days
  confirmationDue?: boolean; // confirmation statement overdue, or due within 30 days
  minNetWorth?: number; // £ net assets
  minTurnover?: number; // £
  minEmployees?: number;
  hasAccounts?: boolean;
  ownerNationality?: string;
  trading?: boolean; // the trading check says Trading or Probably trading
  trigger?: TriggerId;
  contact?: ContactKindFilter; // from look-ups already made; never makes one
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

// Two triggers aren't in a company's own filings: they have their own check.
const needsSibling = (f: CheckFilters) => f.trigger === "group";
const needsSignals = (f: CheckFilters) => !!f.trading || (!!f.trigger && !needsSibling(f));
/** Requests each check costs. Counted, so a step's share of the allowance doesn't grow with the filter. */
const SIGNALS_COST = 2;
const SIBLING_COST = 4;

export const hasChecks = (f: CheckFilters): boolean => needsFiling(f) || needsAccounts(f) || !!f.ownerNationality || needsSignals(f) || needsSibling(f) || !!f.contact;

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
    // Nothing shows a company is trading until its first accounts.
    ((needsAccounts(f) || !!f.trading || f.trigger === "no-website") && age < 180) ||
    // Two sets of accounts, or a year on the register, come first.
    ((f.trigger === "woke" || f.trigger === "stepped-up") && age < 540) ||
    (f.trigger === "group" && age < 365)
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

function signalsMatch(r: EnrichedResult, s: LeadSignals, f: CheckFilters, contact: OnFile | undefined): boolean {
  r.trading = s.trading;
  r.tradingNote = s.tradingNote;
  if (f.trading && !isTrading(s.trading)) return false;
  if (!f.trigger || needsSibling(f)) return true;
  if (f.trigger === "no-website") {
    if (!contact?.noWebsiteOn || !isTrading(s.trading)) return false;
    r.trigger = { name: triggerFor("no-website")!.name, date: null, detail: `Looked on ${fmtDate(contact.noWebsiteOn)}; no website of its own could be confirmed.` };
    return true;
  }
  const hit = s.reasons.find((x) => x.id === f.trigger);
  if (hit) r.trigger = { name: triggerFor(hit.id)!.name, date: hit.date, detail: hit.detail };
  return !!hit;
}

function siblingMatches(r: EnrichedResult, s: Sibling | null): boolean {
  if (s) r.trigger = { name: triggerFor("group")!.name, date: s.incorporated, detail: `${personName(s.director).full} is also a director of ${s.name}.` };
  return !!s;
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
  const newSignals = new Map<string, LeadSignals>();
  const newSiblings = new Map<string, Sibling | null>();
  const wantsContacts = !!f.contact || f.trigger === "no-website";
  // Suggested look-ups: a company a few months old rarely has a website yet, so those come last.
  const settled: string[] = [];
  const young: string[] = [];
  let unlooked = 0;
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
    const old = rows.filter((r) => !tooYoung(r.incorporated, f)).map((r) => r.number);
    const contacts = wantsContacts ? await contactsOnFile(old) : new Map<string, OnFile>();
    const reachable = f.contact ? old.filter((n) => hasContact(contacts.get(n), f.contact!)) : f.trigger === "no-website" ? old.filter((n) => contacts.get(n)?.noWebsiteOn) : old;
    const [stored, signals, siblings] = await Promise.all([
      needsFiling(f) || needsAccounts(f) || f.ownerNationality ? storedRows(reachable) : new Map<string, Row>(),
      needsSignals(f) ? storedSignals(reachable) : new Map<string, LeadSignals>(),
      needsSibling(f) ? storedSiblings(reachable) : new Map<string, Sibling | null>(),
    ]);
    const canReach = new Set(reachable);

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
      if (!canReach.has(rows[idx].number)) return;
      const r: EnrichedResult = { ...rows[idx] };
      const contact = contacts.get(r.number);
      if (f.contact) r.onFile = onFileLabel(contact) ?? undefined;
      const ask = applyStored(r, stored.get(r.number), f);
      // What we already know may rule it out without a request.
      if (needsFiling(f) && !ask.filing && !filingMatches(r, f)) return;
      const owned = () => (r.pscNationalities ?? []).some((n) => n.toLowerCase() === nationality);
      if (nationality && !ask.owners && !owned()) return;
      if (needsAccounts(f) && !ask.accounts && !accountsMatch(r, f)) return;

      const known = signals.get(r.number);
      if (known && !signalsMatch(r, known, f, contact)) return;
      const askSignals = needsSignals(f) && !known;
      if (siblings.has(r.number) && !siblingMatches(r, siblings.get(r.number)!)) return;
      const askSibling = needsSibling(f) && !siblings.has(r.number);

      if (ask.filing || ask.owners || ask.accounts || askSignals || askSibling) {
        if (lowOnQuota()) return stop(idx, true);
        if (live >= LIVE_PER_STEP || Date.now() > deadline) return stop(idx, false);
        live += (ask.filing || ask.owners || ask.accounts ? 1 : 0) + (askSignals ? SIGNALS_COST : 0) + (askSibling ? SIBLING_COST : 0);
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
          if (askSignals) {
            const s = await readSignals(r.number);
            newSignals.set(r.number, s);
            if (!signalsMatch(r, s, f, contact)) return;
          }
          if (askSibling) {
            const s = await findSibling(r);
            newSiblings.set(r.number, s);
            if (!siblingMatches(r, s)) return;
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
    if (wantsContacts) {
      for (const r of rows.slice(0, stopAt)) {
        if (contacts.has(r.number) || tooYoung(r.incorporated, f)) continue;
        unlooked++;
        const list = r.incorporated && Date.now() - Date.parse(r.incorporated) < 180 * DAY ? young : settled;
        if (list.length < LOOK_BATCH && r.status === "active") list.push(r.number);
      }
    }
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

  await Promise.all([saveSignals(newSignals), saveSiblings(newSiblings)]);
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
  return { total: results.length, results, live: false, cache: true, check: { checked, of, failed, next, busy, capped, about, ...(wantsContacts ? { unlooked, lookNext: [...settled, ...young].slice(0, LOOK_BATCH) } : {}) } };
}
