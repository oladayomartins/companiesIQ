// Paging a company's filing history. Pure, safe on client and server.
//
// Reports open with the latest FIRST_FILINGS (one Companies House request, and
// all that most companies have). Older ones are fetched only when a paying
// reader asks, a page at a time, so crawlers never cost us long histories.
import type { Filing } from "@/lib/types";

export const FIRST_FILINGS = 25;
/** Companies House's own maximum page size. */
export const OLDER_FILINGS = 100;

export interface FilingPage {
  filings: Filing[];
  /** Filings Companies House holds for the company. */
  total: number;
  /** Where the next page starts, or null when this was the last one. */
  next: number | null;
}

/** Add a page, dropping any already shown: a filing made since the first page
 *  was read pushes the rest down by one, so pages can overlap. */
export function appendFilings(shown: Filing[], more: Filing[]): Filing[] {
  const key = (f: Filing) => f.id || `${f.date}|${f.type}|${f.label}`;
  const seen = new Set(shown.map(key));
  return [...shown, ...more.filter((f) => !seen.has(key(f)))];
}
