// Shared "similar companies" lookup: same primary SIC, nearest first,
// excluding the subject. Used by the standard report and the founder funnel.
import "server-only";
import { unstable_cache } from "next/cache";
import { explore } from "./data";
import type { SimilarCompany } from "./analytics";

const HOURS_6 = 6 * 60 * 60;
/** Companies read per SIC code. One request whatever the number, and 60 of them
 *  spread over the UK left most regions with two or three. */
const READ = 1000;
/** With this many in the region, the list stays in the region. */
export const LOCAL_ENOUGH = 8;
const KEEP = 60;

/** Same region only when there are enough; otherwise the region first, then the
 *  rest of the UK. The page reads the rows to say which one it got. */
export function pickSimilar(all: SimilarCompany[], region: string | undefined): SimilarCompany[] {
  const known = !!region && region !== "Unknown";
  const near = known ? all.filter((x) => x.region === region) : [];
  if (near.length >= LOCAL_ENOUGH) return near;
  return [...near, ...all.filter((x) => !near.includes(x))];
}

// The big answer is boiled down to a short list per SIC code and region, so a
// company page reads a few kilobytes rather than a thousand companies. A
// failure throws, and is not kept.
const shortlist = unstable_cache(
  async (sic: string, region: string): Promise<SimilarCompany[]> => {
    const r = await explore({ sicCodes: [sic], status: ["active"], size: READ, cacheSeconds: HOURS_6 });
    return pickSimilar(
      r.results.map((x) => ({
        number: x.number,
        name: x.name,
        sicCode: x.sicCodes.includes(sic) ? sic : x.sicCodes[0],
        region: x.region,
        locality: x.locality,
        incorporated: x.incorporated,
        status: x.status,
      })),
      region || undefined
    ).slice(0, KEEP);
  },
  ["similar-v1"],
  { revalidate: HOURS_6 }
);

export async function getSimilarCompanies(
  number: string,
  sic: string | undefined,
  region: string | undefined,
  limit = 6,
  town?: string
): Promise<SimilarCompany[]> {
  if (!sic) return [];
  try {
    const others = (await shortlist(sic, region ?? "")).filter((x) => x.number !== number);
    const t = town?.trim().toLowerCase();
    const sameTown = (x: SimilarCompany) => (t && x.locality?.trim().toLowerCase() === t ? 0 : 1);
    const sameRegion = (x: SimilarCompany) => (region && x.region === region ? 0 : 1);
    return others.sort((a, b) => sameTown(a) - sameTown(b) || sameRegion(a) - sameRegion(b)).slice(0, Math.max(1, limit));
  } catch {
    return [];
  }
}
