// Runs one alert rule against the live register. Shared by the daily run and
// the on-page test, so a test shows exactly what the run would find.
import "server-only";
import { explore, type EnrichedResult } from "@/lib/data";
import { isoDaysAgo } from "@/lib/companies-house";
import { matchAll, rulePeriods, type AlertRule } from "@/lib/alerts";

/** Days looked back. Longer than the daily schedule on purpose: the register
 *  publishes some companies late, and alert_hits stops repeats. */
export const ALERT_WINDOW_DAYS = 7;

/** Companies read per request, and requests per rule. 5,000 a week covers every
 *  sector-and-region rule; "all new companies" (~15,000) is reported as capped. */
const PAGE = 1000;
const MAX_PAGES = 5;

/** `capped`: the rule matched more than we read, so the list is not complete. */
export async function searchForRule(rule: AlertRule): Promise<{ matches: EnrichedResult[]; capped: boolean }> {
  const since = isoDaysAgo(ALERT_WINDOW_DAYS);
  const found = new Map<string, EnrichedResult>();
  let capped = false;
  for (const period of rulePeriods(rule, since)) {
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await explore({
        ...period,
        // A SIC code is narrower than its sector; matchAll still checks both.
        ...(rule.sic ? { sicCodes: [rule.sic] } : { sector: rule.sector || undefined, sectorBySic: true }),
        region: rule.region || undefined,
        size: PAGE,
        startIndex: page * PAGE,
        regionTermSize: PAGE,
      });
      for (const m of matchAll(rule, r.results)) found.set(m.number, m);
      if (r.total <= (page + 1) * PAGE) break;
      if (page === MAX_PAGES - 1) capped = true;
    }
  }
  const matches = [...found.values()].sort((a, b) => (b.incorporated ?? "").localeCompare(a.incorporated ?? ""));
  return { matches, capped };
}
