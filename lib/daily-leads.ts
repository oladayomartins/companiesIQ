// ============================================================
// Daily Top 10: ten companies worth contacting today, for what this customer
// sells, each with the dated reason why.
//
// Where they come from: the customer's saved markets, or the whole UK until
// they save one. A few companies a day are checked in each market, in an order
// that changes daily, and every answer is kept (lib/lead-signals.ts), so a
// market fills in over the week and searches made in between help too.
//
// Companies House use: low priority and paced. The morning job stops when its
// share is used; anyone it didn't reach gets a list built when they open the
// page, from what is stored plus new checks. They are waiting, so a few checks
// may go into the customers' share (MEMBER_RESERVE in lib/ch-quota.ts).
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { planForJob } from "@/lib/access";
import { canAffordLow, CompaniesHouseError, waitForLow } from "@/lib/companies-house";
import { contactsOnFile } from "@/lib/contactable";
import { onFileLabel } from "@/lib/contact-filter";
import { readSignals, saveSignals, storedSignals } from "@/lib/lead-signals";
import { DEFAULT_PROFILE, lensForProfile, type LensKey } from "@/lib/lens";
import { ageBand, fitFor, learnFrom, type Kind } from "@/lib/outcome-rules";
import { outcomesOf, tradeOf } from "@/lib/outcomes";
import { isRoutine, leadDay, leadReason, leadValue, type DailyLead, type DailyList } from "@/lib/daily-lead-rules";
import { rankReasons } from "@/lib/report-brief";
import { fullList, readRegisterQuery } from "@/lib/register-search";
import { marketKey, type SavedSearchQuery } from "@/lib/saved-market";
import type { LeadSignals } from "@/lib/triggers";
import type { SearchResult } from "@/lib/types";

const DAY = 86_400_000;
const LEADS = 10;
/** Saved markets one list draws on, newest first. */
const MARKETS = 5;
/** Most companies checked for one list. */
const CHECKS = 100;
/** Stop checking once this many have a real change: ten to show, and some to choose between. */
const ENOUGH = 15;
/** Someone is watching the page: stop checking after this and use what was found. */
const VISIT_CHECK_MS = 30_000;
/** Checks a visit may make once the background share is used: about 40 to 80 requests, so one list can't take every customer's share. */
const VISIT_CHECKS = 20;
/**
 * Years since formation the whole-UK list moves through. A company in its second
 * year has rarely filed two sets of accounts, so little can have changed: of 35
 * looked at in December 2026 none had a strong reason, against 8 of 62 aged 2 to 8.
 */
const UK_FROM_YEAR = 2;
const UK_YEARS = 8;
/** Requests one check can cost (lib/lead-signals.ts). */
const CHECK_COST = 4;
/** A lead isn't shown to the same customer again for this long. */
const REPEAT_DAYS = 180;
/** Customers who haven't opened a list for this long, with no saved market, get theirs on their next visit. */
const ACTIVE_DAYS = 14;
const JOB_BUDGET_MS = 260_000;
const CONCURRENCY = 5;
const PAGE = 1000;

type Db = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

const isoDate = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Same order all day, a different one tomorrow. */
function dayOrder(day: string, number: string): number {
  let h = 2166136261;
  for (const ch of `${day}${number}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Markets already read this run, so two customers sharing one cost one request. */
export type PoolCache = Map<string, Promise<SearchResult[]>>;

/** One market's active companies. A market too big to read whole is read one year of formation at a time, a different year each day. */
async function readPool(key: string, day: string): Promise<SearchResult[]> {
  const turn = Math.floor(Date.parse(day) / DAY);
  const yearOf = (n: number) => ({ incorporatedFrom: isoDate(Date.parse(day) - (n + 1) * 365 * DAY), incorporatedTo: isoDate(Date.parse(day) - n * 365 * DAY) });
  const q = readRegisterQuery(new URLSearchParams(key));
  const read = (extra: object) => fullList({ ...q, facets: { ...q.facets, status: ["active"], ...extra }, hasFacets: true });
  if (key) {
    const whole = await read({});
    if (!whole.capped) return whole.results;
  }
  return (await read(yearOf(UK_FROM_YEAR + (turn % UK_YEARS)))).results;
}

async function marketsOf(db: Db, userId: string): Promise<{ key: string; label: string }[]> {
  const { data, error } = await db.from("saved_searches").select("label,query,created_at").eq("user_id", userId).order("created_at", { ascending: false });
  if (error) throw new Error(`Could not read saved searches: ${error.message}`);
  const out = new Map<string, string>();
  for (const s of data ?? []) {
    const key = marketKey(s.query as SavedSearchQuery);
    if (key && !out.has(key)) out.set(key, (s.label as string) || (s.query as SavedSearchQuery).q || "Saved market");
  }
  return [...out].slice(0, MARKETS).map(([key, label]) => ({ key, label }));
}

/** Check companies until enough have a real change, or Companies House use or the time says stop. */
async function checkSome(numbers: string[], needed: number, isReal: (s: LeadSignals) => boolean, { maxWaitMs, checkMs = Infinity, visit = false }: BuildOptions): Promise<Map<string, LeadSignals>> {
  const found = new Map<string, LeadSignals>();
  const queue = [...numbers];
  let stop = false;
  let started = 0;
  const ends = Date.now() + checkMs;
  const worker = async () => {
    while (queue.length && !stop && needed > 0 && Date.now() < ends) {
      const wait = maxWaitMs();
      const room = (wait > 0 ? await waitForLow(wait) : canAffordLow(CHECK_COST)) || (visit && started < VISIT_CHECKS && canAffordLow(CHECK_COST, "member"));
      if (!room) return void (stop = true);
      const number = queue.shift();
      if (!number) return;
      started++;
      try {
        const s = await readSignals(number, visit ? "member" : "low");
        found.set(number, s);
        if (isReal(s)) needed--;
      } catch (e) {
        if (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited")) {
          if (maxWaitMs() <= 0) stop = true;
          else await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await saveSignals(found);
  return found;
}

export interface BuildOptions {
  day: string;
  /** How long this may still wait for Companies House. 0: don't wait. */
  maxWaitMs: () => number;
  /** Longest to spend checking companies. */
  checkMs?: number;
  /** A customer is on the page, waiting for this list. */
  visit?: boolean;
  pools?: PoolCache;
}

/** Extra to the list: without it the order is still a good one. */
const learnedKinds = (db: Db, userId: string): Promise<Kind[] | null> =>
  outcomesOf(db, userId)
    .then((o) => learnFrom(o).kinds)
    .catch((e) => (console.error("[daily-leads] results not read", e instanceof Error ? e.message : e), null));

export async function buildList(db: Db, userId: string, options: BuildOptions): Promise<DailyList> {
  const { day } = options;
  const pools: PoolCache = options.pools ?? new Map();
  const [markets, kinds, profile, shown] = await Promise.all([
    marketsOf(db, userId),
    learnedKinds(db, userId),
    db.from("profiles").select("lens_profile").eq("id", userId).maybeSingle(),
    db.from("daily_leads").select("leads").eq("user_id", userId).gt("day", isoDate(Date.parse(day) - REPEAT_DAYS * DAY)),
  ]);
  if (shown.error) throw new Error(`Could not read earlier lists (has supabase/lead-signals.sql been run?): ${shown.error.message}`);
  const lens: LensKey = lensForProfile(((profile.data?.lens_profile as string) || "").trim() || DEFAULT_PROFILE);
  const before = new Set((shown.data ?? []).flatMap((r) => (r.leads as DailyLead[]).map((l) => l.number)));

  const sources = markets.length ? markets : [{ key: "", label: "" }];
  const lists = await Promise.all(
    sources.map((m) => {
      const id = `${day}|${m.key}`;
      if (!pools.has(id)) pools.set(id, readPool(m.key, day));
      return pools.get(id)!;
    })
  );
  const pool = new Map<string, SearchResult>();
  const orders = lists.map((rows) => rows.filter((r) => r.status === "active" && !before.has(r.number)).sort((a, b) => dayOrder(day, a.number) - dayOrder(day, b.number)));
  for (const rows of orders) for (const r of rows) pool.set(r.number, r);

  const signals = await storedSignals([...pool.keys()]);
  // Each market gets the same share of today's checks.
  const next = new Set<string>();
  for (let i = 0; next.size < CHECKS && orders.some((o) => i < o.length); i++) {
    for (const o of orders) if (o[i] && !signals.has(o[i].number) && next.size < CHECKS) next.add(o[i].number);
  }
  const isReal = (s: LeadSignals) => {
    const reasons = rankReasons(s.reasons, lens);
    const top = leadReason(reasons, lens);
    return !!top && !isRoutine(top) && leadValue(s.trading, reasons, lens) != null;
  };
  const have = [...signals.values()].filter(isReal).length;
  for (const [n, s] of await checkSome([...next], ENOUGH - have, isReal, options)) signals.set(n, s);

  const ranked = [...signals]
    .map(([number, s]) => ({ company: pool.get(number)!, s, reasons: rankReasons(s.reasons, lens) }))
    .map((c) => ({ ...c, value: leadValue(c.s.trading, c.reasons, lens) }))
    .filter((c) => c.value != null)
    .map((c) => {
      const top = leadReason(c.reasons, lens)!;
      const fit = fitFor({ trade: tradeOf(c.company.sicCodes), region: c.company.region ?? null, age: ageBand(c.company.incorporated), reason: { id: top.id, title: top.title } }, kinds);
      return { ...c, value: c.value! + fit.points, learned: fit.note };
    })
    .sort((a, b) => b.value - a.value || a.company.number.localeCompare(b.company.number));
  // Being reachable settles near-ties; it never outranks a better reason.
  const short = ranked.slice(0, LEADS * 4);
  const contacts = await contactsOnFile(short.map((c) => c.company.number)).catch(() => new Map());
  const leads = short
    .map((c) => ({ ...c, onFile: onFileLabel(contacts.get(c.company.number)) }))
    .sort((a, b) => b.value + (b.onFile ? 8 : 0) - (a.value + (a.onFile ? 8 : 0)))
    .slice(0, LEADS)
    .map(({ company: r, s, reasons, onFile, learned }): DailyLead => {
      const top = leadReason(reasons, lens)!;
      return {
        number: r.number,
        name: r.name,
        trade: r.classification?.category ?? r.classification?.sector ?? null,
        town: r.locality ?? r.region ?? null,
        reason: { id: top.id, title: top.title, date: top.date, detail: top.detail },
        trading: s.trading,
        tradingNote: s.tradingNote,
        onFile,
        ...(learned ? { learned } : {}),
      };
    });
  return { day, basis: markets.map((m) => m.label).join(", "), leads };
}

/** The list for today, or null when it hasn't been built. Throws when it can't be read. */
export async function todaysList(userId: string, now = Date.now()): Promise<DailyList | null> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const { data, error } = await db.from("daily_leads").select("day,basis,leads").eq("user_id", userId).eq("day", leadDay(now)).maybeSingle();
  if (error) throw new Error(`Could not read today's leads (has supabase/lead-signals.sql been run?): ${error.message}`);
  return (data as DailyList | null) ?? null;
}

/** Keep a list. If another request got there first, theirs stands. */
async function keep(db: Db, userId: string, list: DailyList): Promise<DailyList> {
  const { error } = await db.from("daily_leads").insert({ user_id: userId, ...list });
  if (!error) return list;
  const { data } = await db.from("daily_leads").select("day,basis,leads").eq("user_id", userId).eq("day", list.day).maybeSingle();
  if (data) return data as DailyList;
  throw new Error(`Could not save today's leads: ${error.message}`);
}

/** Build today's list for someone waiting on the page. An empty one isn't kept, so they can try again. */
export async function buildNow(userId: string, now = Date.now()): Promise<DailyList> {
  const have = await todaysList(userId, now);
  if (have) return have;
  const db = getSupabaseAdmin()!;
  const list = await buildList(db, userId, { day: leadDay(now), maxWaitMs: () => 0, checkMs: VISIT_CHECK_MS, visit: true });
  return list.leads.length ? keep(db, userId, list) : list;
}

export interface LeadRun {
  customers: number;
  built: number;
  /** Not reached: their list is built when they open the page. */
  waiting: number;
  failed: number;
}

async function userIds(db: Db, table: string, since?: string): Promise<string[]> {
  const out: string[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select("user_id");
    if (since) q = q.gt("day", since);
    const { data, error } = await q.order("user_id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read ${table}: ${error.message}`);
    out.push(...(data ?? []).map((r) => r.user_id as string));
    if ((data?.length ?? 0) < PAGE) return out;
  }
}

/** The morning job. */
export async function runDailyLeads(now: () => number = Date.now): Promise<LeadRun> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const started = now();
  const day = leadDay(started);
  const run: LeadRun = { customers: 0, built: 0, waiting: 0, failed: 0 };
  const left = () => JOB_BUDGET_MS - (now() - started);

  const [savers, recent, done] = await Promise.all([
    userIds(db, "saved_searches"),
    userIds(db, "daily_leads", isoDate(Date.parse(day) - ACTIVE_DAYS * DAY)),
    db.from("daily_leads").select("user_id").eq("day", day),
  ]);
  if (done.error) throw new Error(`Could not read today's lists: ${done.error.message}`);
  const have = new Set((done.data ?? []).map((r) => r.user_id as string));
  // A different customer goes first each day, so a short run isn't always short for the same people.
  const users = [...new Set([...savers, ...recent])].filter((u) => !have.has(u)).sort((a, b) => dayOrder(day, a) - dayOrder(day, b));
  const pools: PoolCache = new Map();

  for (const userId of users) {
    try {
      const plan = await planForJob(userId);
      if (!plan.caps.savedSearches) continue;
      run.customers++;
      if (left() <= 0 || !(await waitForLow(left()))) {
        run.waiting++;
        continue;
      }
      const list = await buildList(db, userId, { day, maxWaitMs: left, pools });
      if (!list.leads.length) run.waiting++;
      else {
        await keep(db, userId, list);
        run.built++;
      }
    } catch (e) {
      pools.clear(); // a failed market read must not be reused
      if (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited")) {
        run.waiting++;
        continue;
      }
      run.failed++;
      console.error("[daily-leads] a list was not built", e instanceof Error ? e.message : e);
    }
  }
  if (run.waiting) console.warn(`[daily-leads] ${run.waiting} of ${run.customers} lists left to be built on the next visit`);
  return run;
}
