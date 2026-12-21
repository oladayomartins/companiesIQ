// ============================================================
// Is this company actually IN the town that was searched for?
//
// Companies House matches a town as text anywhere in the address, so "Newport"
// also returns Newport Pagnell, Newport on the Isle of Wight and Newport Road in
// London: 44% of what it returned on 2026-12-21, against 1% for Reading. A list
// people pay for can't carry that. Two checks, both from the address itself:
//
//   • the postcode is in the town's own region (when we know the region);
//   • the town is named as a place, not only as a street or building
//     ("Manchester Road, Altrincham", "York House, Bradford").
//
// Anything we can't tell is kept. What this can't catch is a same-named place in
// the same region. Pure and client-safe.
// ============================================================
import { placeRegion } from "@/lib/search-parse";
import { CITIES } from "@/lib/cities";

const STREET =
  "road|rd|street|st|lane|ln|avenue|ave|way|drive|close|crescent|place|terrace|court|gardens|grove|hill|square|row|walk|parade|house|mews|gate|rise|view|green";

export function townRegion(town: string): string | undefined {
  const t = town.trim().toLowerCase();
  return placeRegion(t) ?? CITIES.find((c) => c.name.toLowerCase() === t)?.region;
}

/** A test for rows of a search on `town`; `regions` (ticked by hand) replace the town's own. */
export function inTown(town: string, regions: string[] = []): (row: { address?: string; region?: string }) => boolean {
  const own = townRegion(town);
  const allowed = regions.length ? regions : own ? [own] : [];
  // "Newcastle upon Tyne" is also written "Newcastle-upon-Tyne" and "Newcastle, Upon Tyne".
  const multi = /\s/.test(town.trim());
  const tidy = (s: string) => s.replace(multi ? /[-,\s]+/g : /[-\s]+/g, " ");
  const name = tidy(town.trim()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`\\b${name}\\b`, "i");
  const asPlace = new RegExp(`\\b${name}\\b(?!\\s+(?:${STREET})\\b)`, "i");
  return ({ address, region: rowRegion }) => {
    // London's outer boroughs have postcodes filed under neighbouring regions
    // (Croydon, Morden), so for London only the address decides.
    const known = !!rowRegion && rowRegion !== "Unknown";
    if (allowed.length && !allowed.includes("London") && known && !allowed.includes(rowRegion)) return false;
    const a = tidy(address ?? "");
    return !named.test(a) || asPlace.test(a);
  };
}
