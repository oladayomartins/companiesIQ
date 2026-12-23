// A public page that couldn't read the register must say so, never "0" or "none
// found". Every deploy rebuilds these pages while Companies House is refusing
// low-priority reads, so for an hour each one claimed there were no companies
// (2026-12-22: 90 trade-and-town pages and the SIC code pages).
import "server-only";
import { unstable_cache } from "next/cache";

/** A page takes the shortest lifetime of anything it reads, so one that calls
 *  this is rebuilt on the first visit after five minutes instead of an hour.
 *  Not sooner: around 200 pages can be waiting, on one Companies House limit. */
export const retrySoon = unstable_cache(async () => true, ["page-retry"], { revalidate: 300 });

/** The result, or null (and an early retry) when it couldn't be read. */
export async function readOrRetry<T>(read: Promise<T | null>): Promise<T | null> {
  const value = await read.catch(() => null);
  if (value == null) await retrySoon();
  return value;
}

export const NOT_LOADED = "The newest companies couldn’t be loaded just now. Please try again in a few minutes.";
