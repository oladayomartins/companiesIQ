// The live figures shown on the marketing pages. Everything here is a real
// count; a figure that can't be read is null and its tile is left out, because
// an empty value under "live" advertises a dead feed.
import { unstable_cache } from "next/cache";
import { getRadarData, getRegisterKpis, URGENT_DAYS } from "@/lib/live-stats";
import { addDays, daysBetween, getDayTallies, type NewCompany } from "@/lib/register-days";

const DAYS = 30;

/** A page takes the shortest lifetime of anything it reads. Reading this one
 *  makes a page that rendered with figures missing (a build reads the register at
 *  low priority and is often refused) try again in a minute, not in an hour. */
const retrySoon = unstable_cache(async () => true, ["register-snapshot-retry"], { revalidate: 60 });

const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export interface RegisterSnapshot {
  active: number | null;
  registered: number | null;
  /** Registrations per day, oldest first, ending on the last day published; null
   *  where a day could not be read. Empty when too few were. */
  daily: { label: string; value: number | null }[];
  newest: NewCompany[];
  industry: { name: string; count: number } | null;
  region: { name: string; count: number } | null;
}

export async function getRegisterSnapshot(): Promise<RegisterSnapshot> {
  const today = new Date().toISOString().slice(0, 10);
  const dates = daysBetween(addDays(today, 1 - DAYS), today);
  const [kpis, tallies, radar] = await Promise.all([
    getRegisterKpis(DAYS).catch(() => null),
    getDayTallies(dates, URGENT_DAYS).catch(() => []),
    getRadarData(DAYS).catch(() => null),
  ]);
  if (!kpis || tallies.length < dates.length || !radar?.newest || !radar.industries.length) await retrySoon();

  const read = new Map(tallies.map((t) => [t.date, t.total]));
  const daily = tallies.length < dates.length / 2 ? [] : dates.map((d) => ({ label: dayLabel(d), value: read.get(d) ?? null }));
  // Companies House publishes a little in arrears: days with nothing on them yet
  // at the end of the window are unpublished, not quiet.
  while (daily.length && daily[daily.length - 1].value === 0) daily.pop();
  const top = (b?: { label: string; count: number }) => (b ? { name: b.label, count: b.count } : null);
  return {
    active: kpis?.active ?? null,
    registered: kpis?.incorporations ?? null,
    daily,
    newest: radar?.newest ?? [],
    industry: top(radar?.industries[0]),
    region: top(radar?.regions[0]),
  };
}
