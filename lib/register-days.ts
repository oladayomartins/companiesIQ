// ============================================================
// What was registered on one day, counted from every company that day.
//
// Companies House can't rank or sort: advanced search returns matches in its
// own order, not newest first. The dashboard used to rank the first 200 of a
// month's ~58,000 registrations and call the latest of those 200 "newest", which
// on 2026-12-21 meant companies from 24 November. But one day (at most ~3,200
// companies) fits in ONE request, so we read whole days and keep a small tally.
//
// Load: a day costs one request, then its tally is shared by every page and
// server instance: an hour for the latest two days, six for the rest of the
// week, seven days after that. All of it is low priority except where the caller
// marks the latest days urgent.
// ============================================================
import "server-only";
import { unstable_cache } from "next/cache";
import { advancedSearch } from "./companies-house";
import type { Priority } from "./ch-quota";
import type { SearchResult } from "./types";

const DAY_MS = 86_400_000;
const READ = 5000; // most rows Companies House returns in one request
const NEWEST_KEPT = 10;

export type NewCompany = Pick<SearchResult, "number" | "name" | "status" | "incorporated" | "region" | "locality"> & {
  /** What it does, from its first SIC code. Missing on tallies cached before this was kept. */
  trade?: string;
};

export interface DayTally {
  date: string;
  total: number;
  /** Counts by the company's first SIC code, that code's sector, and its registered office. */
  sics: Record<string, number>;
  sectors: Record<string, number>;
  regions: Record<string, number>;
  towns: Record<string, number>;
  /** The day's latest active registrations, highest company number first. */
  newest: NewCompany[];
}

export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Every date from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const n = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
  return n < 0 ? [] : Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

/** Title-case a registered-office town, e.g. "LONDON" → "London". */
const titleTown = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Of|The|And|Upon|On)\b/g, (m) => m.toLowerCase());

// England & Wales numbers (digits only) are issued in order, about 95% of
// registrations. Scottish and Northern Irish ones (SC…, NI…) run separately.
const byNumber = (a: SearchResult, b: SearchResult) =>
  Number(/^\d/.test(b.number)) - Number(/^\d/.test(a.number)) || b.number.localeCompare(a.number);

async function readDay(date: string, priority: Priority): Promise<DayTally> {
  const rows: SearchResult[] = [];
  let total = 0;
  do {
    // The raw answer is over 1 MB and used once: only the tally is cached.
    const page = await advancedSearch({ incorporatedFrom: date, incorporatedTo: date, size: READ, startIndex: rows.length, priority, cacheSeconds: 0 });
    total = page.total;
    if (!page.results.length) break;
    rows.push(...page.results);
  } while (rows.length < total);

  const t: DayTally = { date, total, sics: {}, sectors: {}, regions: {}, towns: {}, newest: [] };
  const add = (m: Record<string, number>, k: string | undefined | null) => {
    if (k) m[k] = (m[k] ?? 0) + 1;
  };
  for (const c of rows) {
    add(t.sics, c.sicCodes[0]);
    add(t.sectors, c.classification?.sector);
    add(t.regions, c.region === "Unknown" ? null : c.region);
    add(t.towns, c.locality && titleTown(c.locality));
  }
  t.newest = rows
    .filter((c) => c.status === "active")
    .sort(byNumber)
    .slice(0, NEWEST_KEPT)
    .map(({ number, name, status, incorporated, region, locality, classification }) => ({ number, name, status, incorporated, region, locality: locality && titleTown(locality), trade: classification?.category }));
  return t;
}

function cacheSeconds(date: string): number {
  const age = (Date.now() - Date.parse(date)) / DAY_MS;
  return age < 2 ? 3600 : age < 8 ? 6 * 3600 : 7 * 86_400;
}

// The trend and the rankings ask for the same days at the same moment.
const inFlight = new Map<string, Promise<DayTally>>();

function dayTally(date: string, priority: Priority): Promise<DayTally> {
  const running = inFlight.get(date);
  if (running) return running;
  const p = unstable_cache(() => readDay(date, priority), ["register-day-v1", date], { revalidate: cacheSeconds(date) })().finally(() => inFlight.delete(date));
  inFlight.set(date, p);
  return p;
}

/**
 * Tallies for these dates, oldest first; a day that couldn't be read is left
 * out, so callers compare lengths. `urgent`: how many of the latest days may
 * use the quota reserved for people waiting on a page.
 */
export async function getDayTallies(dates: string[], urgent = 0): Promise<DayTally[]> {
  const settled = await Promise.allSettled(dates.map((d, i) => dayTally(d, i >= dates.length - urgent ? "high" : "low")));
  return settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}

/** A dashboard month, plus the few days the register can run behind. */
const WARM_DAYS = 35;

/**
 * Keep the last month's tallies ready, so a customer never waits for (or, when
 * the register is busy, goes without) the rankings. Run every 15 minutes by
 * /api/ingest: reads only what is missing or due, always at low priority, and
 * whatever the quota refuses is picked up next time. Returns days ready.
 */
export async function warmDayTallies(): Promise<number> {
  const to = new Date().toISOString().slice(0, 10);
  return (await getDayTallies(daysBetween(addDays(to, 1 - WARM_DAYS), to))).length;
}

/** Longest window read day by day. */
export const FULL_WINDOW_DAYS = 32;

/**
 * The days to read for a window: all of them up to 32, otherwise four whole
 * weeks spread evenly across it (whole weeks, because weekends register about a
 * tenth of a weekday's companies).
 */
export function daysToRead(from: string, to: string): { days: string[]; every: boolean } {
  const all = daysBetween(from, to);
  if (all.length <= FULL_WINDOW_DAYS) return { days: all, every: true };
  const gap = (all.length - 7) / 3;
  return { days: [0, 1, 2, 3].flatMap((k) => all.slice(Math.round(k * gap), Math.round(k * gap) + 7)), every: false };
}

/** Add up one kind of count across days, biggest first. */
export function rank(tallies: DayTally[], kind: "sics" | "sectors" | "regions" | "towns", n: number): [string, number][] {
  const sum = new Map<string, number>();
  for (const t of tallies) for (const [k, v] of Object.entries(t[kind])) sum.set(k, (sum.get(k) ?? 0) + v);
  return [...sum].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);
}
