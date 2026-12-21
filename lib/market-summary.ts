// ============================================================
// Market summary — the numbers behind a "prospect list" search.
//
// A search like "new construction companies in Birmingham" is the start of a
// prospect list, so the search page frames it as one: how many ACTIVE
// companies the register holds for that sector and place, and how many formed
// in the last 30 days. Both counts come from Companies House advanced search
// (its own `hits` total), not from the sampled page the results table shows.
//
// Honesty notes the UI must carry (see MarketHeader):
//   • a sector is queried as every SIC 2007 code in its divisions
//     (allSicCodesForSector), so counts are real sector totals and the
//     newest-companies list draws from the same set (split across requests
//     only for Manufacturing — see countCompaniesAcross);
//   • place is Companies House's registered-office `location` text match, so it
//     is where companies are registered, not necessarily where they trade.
// Cached for 6 hours per (sector, location) — the register moves daily, not by
// the minute, and every count is two Companies House calls.
// ============================================================
import "server-only";
import { unstable_cache } from "next/cache";
import * as ch from "@/lib/companies-house";
import { allSicCodesForSector } from "@/lib/sic";
import { explore } from "@/lib/data";

/** Regions Companies House's location text can match reliably (as data.ts does). */
const REGION_LOCATION: Record<string, string> = {
  London: "London",
  Scotland: "Scotland",
  Wales: "Wales",
  "Northern Ireland": "Northern Ireland",
};

export interface MarketSummary {
  sector: string | null;
  location: string | null; // the place / region text actually queried
  sicCodes: number; // SIC codes counted — all of the sector's (0 = any sector)
  active: number; // active companies matching
  new30: number; // incorporated in the last 30 days (active)
  new12m: number; // incorporated in the last 12 months (active)
}

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

async function compute(sector: string | null, location: string | null): Promise<MarketSummary | null> {
  const sicCodes = sector ? allSicCodesForSector(sector) : [];
  if (sector && !sicCodes.length) return null; // unknown sector — don't guess
  // Low priority: these counts decorate pages; company lookups come first.
  const base: ch.AdvancedSearchParams = { sicCodes, location: location ?? undefined, status: ["active"], size: 1, priority: "low" };
  // Three counts; check the whole cost before spending any of it.
  if (!ch.canAffordLow(3 * ch.requestsFor(base))) throw new Error("deferred: Companies House budget near reserve");
  const [all, fresh, year] = await Promise.all([
    ch.countCompaniesAcross(base),
    ch.countCompaniesAcross({ ...base, incorporatedFrom: isoDaysAgo(30) }),
    ch.countCompaniesAcross({ ...base, incorporatedFrom: isoDaysAgo(365) }),
  ]);
  return { sector, location, sicCodes: sicCodes.length, active: all.total, new30: fresh.total, new12m: year.total };
}

// v3: counts moved to full SIC coverage — a new key so v2's subset counts aren't served.
const cached = unstable_cache(compute, ["market-summary-v3"], { revalidate: 6 * 3600 });

/**
 * Summary for a sector and/or place. Needs at least one of them; a region only
 * counts when Companies House can match it as text (see REGION_LOCATION) —
 * otherwise we'd be presenting a text match on "West Midlands" as the region.
 */
export async function getMarketSummary(input: { sector?: string | null; place?: string | null; region?: string | null }): Promise<MarketSummary | null> {
  const sector = input.sector?.trim() || null;
  const location = input.place?.trim() || (input.region ? REGION_LOCATION[input.region] ?? null : null);
  if (!sector && !location) return null;
  try {
    return await cached(sector, location);
  } catch {
    return null; // Companies House busy — the header simply shows without numbers
  }
}

export type TownSummary = Pick<MarketSummary, "sector" | "location" | "sicCodes" | "active" | "new30"> & { about: boolean };

async function computeTown(sector: string | null, town: string): Promise<TownSummary> {
  const base = { sector: sector ?? undefined, location: town, status: ["active"], sectorBySic: true, size: 1, priority: "low" as const };
  const sicCodes = sector ? allSicCodesForSector(sector) : [];
  if (!ch.canAffordLow(2 * ch.requestsFor({ sicCodes, location: town, status: ["active"] }))) {
    throw new Error("deferred: Companies House budget near reserve");
  }
  const [all, fresh] = await Promise.all([explore(base), explore({ ...base, incorporatedFrom: isoDaysAgo(30) })]);
  return { sector, location: town, sicCodes: sicCodes.length, active: all.total, new30: fresh.total, about: !!(all.about || fresh.about) };
}

const cachedTown = unstable_cache(computeTown, ["town-summary-v1"], { revalidate: 6 * 3600 });

/**
 * The search page's header for a town. Counts only companies really in the town,
 * exactly as the list under it does, where getMarketSummary (used across the
 * city pages) reports Companies House's raw address-text match.
 */
export async function getTownSummary(sector: string | null, town: string): Promise<TownSummary | null> {
  if (sector && !allSicCodesForSector(sector).length) return null;
  try {
    return await cachedTown(sector, town.trim());
  } catch {
    return null;
  }
}

/**
 * The newest ACTIVE companies in a market (last 12 months), queried the same
 * way as the counts above so the list and the numbers agree. Up to 100 are
 * fetched (one Companies House page) and sorted newest first; `sample` is that
 * page, used for "most common activity" — labelled as recent formations.
 */
async function newest(sector: string | null, location: string | null): Promise<ch.SearchResultPage | null> {
  const sicCodes = sector ? allSicCodesForSector(sector) : [];
  if (sector && !sicCodes.length) return null;
  const r = await ch.advancedSearchAcross({
    sicCodes,
    location: location ?? undefined,
    status: ["active"],
    incorporatedFrom: isoDaysAgo(365),
    size: 100,
    priority: "low",
  });
  const sample = [...r.results].sort((a, b) => (b.incorporated ?? "").localeCompare(a.incorporated ?? ""));
  return { total: r.total, results: sample };
}

const cachedNewest = unstable_cache(newest, ["market-newest-v2"], { revalidate: 3600 });

export async function getNewestInMarket(input: { sector?: string | null; place?: string | null }): Promise<ch.SearchResultPage | null> {
  const sector = input.sector?.trim() || null;
  const location = input.place?.trim() || null;
  if (!sector && !location) return null;
  try {
    return await cachedNewest(sector, location);
  } catch {
    return null;
  }
}
