// ============================================================
// Which filings on a watched company are new since the last check?
// Pure, so it can be unit-tested (scripts/test-subscriber-jobs.mjs).
// ============================================================
import type { Filing } from "./types";

export interface WatchCheck {
  checkedAt: string; // ISO timestamp
  seen: string[]; // filing keys already seen
}

/** The register can publish a filing days after its date, so look back past the
 *  last check. `seen` stops that overlap from repeating anything. */
const LATE_DAYS = 14;

/** Transaction id, or the visible facts when Companies House omits it. */
export const filingKey = (f: Filing): string => f.id || `${f.date}|${f.type}|${f.label}`;

/**
 * First check (no `last`): only filings dated on or after the day the company
 * was watched — its earlier history is not news. Later checks: anything unseen,
 * except filings too old to be new. (The list holds the latest 25; if one is
 * removed, an old filing moves into view and must not be announced.)
 */
export function newFilings(filings: Filing[], watchedAt: string, last: WatchCheck | null): Filing[] {
  const watchedDay = watchedAt.slice(0, 10);
  if (!last) return filings.filter((f) => f.date && f.date >= watchedDay);
  const seen = new Set(last.seen);
  const floor = new Date(Date.parse(last.checkedAt) - LATE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const since = floor > watchedDay ? floor : watchedDay;
  return filings.filter((f) => f.date && f.date >= since && !seen.has(filingKey(f)));
}
