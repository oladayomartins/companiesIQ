// ============================================================
// Live register statistics
// ------------------------------------------------------------
// Real aggregates computed from the Companies House advanced-search
// API (hit counts + recent listings). No seed data. Used by the
// dashboard and analytics. Results are cached by the CH client's
// revalidate window, so repeated page loads don't re-hit the API.
// ============================================================
import "server-only";
import { countCompanies, isoDaysAgo } from "./companies-house";
import { daysBetween, daysToRead, getDayTallies, rank, type NewCompany } from "./register-days";
import { fastestGrowingSectors, regionBreakdown } from "./analytics";
import { classifySic } from "./sic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The formation trend is the same for every viewer of a given window, but costs
// one Companies House call per bucket (~30 for the daily 30-day view). Cache it
// in-process so warm dashboard loads cost zero CH calls.
const TREND_TTL_MS = 60 * 60 * 1000; // 1 hour
const trendCache = new Map<string, { at: number; data: { month: string; value: number }[] }>();

/** ISO date `days` before the given ISO anchor (UTC). */
function isoBefore(anchorIso: string, days: number): string {
  const d = new Date(anchorIso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// Companies House publishes new incorporations a few days in arrears, so any
// window ending "today" sits partly (or wholly) in the unpublished tail and
// reads as empty. Find the most recent date that actually has published
// incorporations, so the dashboard's live windows anchor to real data instead
// of the blank tail. Cached in-process for an hour.
const ASOF_TTL_MS = 60 * 60 * 1000;
let asOfCache: { at: number; date: string } | null = null;

/** Latest register date with published incorporations (the "data as of" date). */
export async function getRegisterAsOf(maxLagDays = 10): Promise<string> {
  if (asOfCache && Date.now() - asOfCache.at < ASOF_TTL_MS) return asOfCache.date;
  const today = isoDaysAgo(0);
  const days = Array.from({ length: maxLagDays + 1 }, (_, i) => isoBefore(today, i));
  const counts = await Promise.allSettled(
    days.map((d) => countCompanies({ incorporatedFrom: d, incorporatedTo: d, status: ["active"] }))
  );
  let date = today; // fall back to today if the whole window is somehow empty
  for (let i = 0; i < days.length; i++) {
    const r = counts[i];
    if (r.status === "fulfilled" && r.value > 0) {
      date = days[i];
      break;
    }
  }
  asOfCache = { at: Date.now(), date };
  return date;
}

export interface RegisterKpis {
  active: number;
  incorporations: number;
  dissolutions: number;
  netNew: number;
  days: number;
  // Same-length window immediately before this one, for period-over-period deltas.
  prevIncorporations: number;
  prevDissolutions: number;
}

/** Register KPIs over a window (days), plus the preceding window for comparison. */
export async function getRegisterKpis(days = 30, toAnchor?: string): Promise<RegisterKpis> {
  const to = toAnchor ?? isoDaysAgo(0);
  const from = isoBefore(to, days);
  const prevTo = from;
  const prevFrom = isoBefore(from, days);
  const [active, incorporations, dissolutions, prevIncorporations, prevDissolutions] = await Promise.all([
    countCompanies({ status: ["active"] }),
    countCompanies({ incorporatedFrom: from, incorporatedTo: to }),
    countCompanies({ dissolvedFrom: from, dissolvedTo: to }),
    countCompanies({ incorporatedFrom: prevFrom, incorporatedTo: prevTo }),
    countCompanies({ dissolvedFrom: prevFrom, dissolvedTo: prevTo }),
  ]);
  return { active, incorporations, dissolutions, netNew: incorporations - dissolutions, days, prevIncorporations, prevDissolutions };
}



/** Real monthly incorporation counts for the trailing 12 months. */
export async function getIncorporationTrend(): Promise<{ month: string; value: number }[]> {
  const now = new Date();
  const windows: { month: string; from: string; to: string }[] = [];
  for (let i = 11; i >= 0; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 0));
    windows.push({
      month: MONTHS[start.getUTCMonth()],
      from: start.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10),
    });
  }
  const counts = await Promise.all(windows.map((w) => countCompanies({ incorporatedFrom: w.from, incorporatedTo: w.to })));
  return windows.map((w, i) => ({ month: w.month, value: counts[i] }));
}

const DAY_MS = 86400000;

/** The latest days are what "newest" means, so they may use the page reserve. */
export const URGENT_DAYS = 2;

/**
 * Incorporation trend that adapts its granularity to the selected window:
 * daily for short ranges, weekly for medium, monthly for long. `toAnchor`
 * lets a custom range end on a historical date. Bucket labels reuse the
 * `month` key so the existing TrendLine chart renders them unchanged.
 */
export async function getFormationTrend(days = 30, toAnchor?: string): Promise<{ month: string; value: number }[]> {
  const endIso = toAnchor ?? isoDaysAgo(0);
  if (days <= 31) {
    // Daily, at least a week so the line has shape. Same day tallies as the
    // rankings, so this costs nothing extra. Unread days are left off the line.
    const tallies = await getDayTallies(daysBetween(isoBefore(endIso, Math.max(days, 7) - 1), endIso), URGENT_DAYS);
    return tallies.map((t) => ({ month: `${Number(t.date.slice(8))} ${MONTHS[Number(t.date.slice(5, 7)) - 1]}`, value: t.total }));
  }
  const cacheKey = `${days}:${endIso}`;
  const hit = trendCache.get(cacheKey);
  if (hit && Date.now() - hit.at < TREND_TTL_MS) return hit.data;
  const end = new Date(endIso + "T00:00:00Z");
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const buckets: { label: string; from: string; to: string }[] = [];

  if (days <= 183) {
    // Weekly.
    const weeks = Math.ceil(days / 7);
    for (let i = weeks - 1; i >= 0; i--) {
      const wEnd = new Date(end.getTime() - i * 7 * DAY_MS);
      const wStart = new Date(wEnd.getTime() - 6 * DAY_MS);
      buckets.push({ label: `${wStart.getUTCDate()} ${MONTHS[wStart.getUTCMonth()]}`, from: iso(wStart), to: iso(wEnd) });
    }
  } else {
    // Monthly, up to 12.
    const months = Math.min(12, Math.max(3, Math.round(days / 30)));
    for (let i = months - 1; i >= 0; i--) {
      const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 1));
      const mEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i + 1, 0));
      buckets.push({ label: MONTHS[start.getUTCMonth()], from: iso(start), to: iso(mEnd) });
    }
  }

  // allSettled so a single rate-limited bucket doesn't blank the whole chart —
  // failed buckets are dropped; the line still renders with the points we got.
  const settled = await Promise.allSettled(
    buckets.map((b) => countCompanies({ incorporatedFrom: b.from, incorporatedTo: b.to }))
  );
  const data = buckets
    .map((b, i) => ({ b, r: settled[i] }))
    .filter((x) => x.r.status === "fulfilled")
    .map((x) => ({ month: x.b.label, value: (x.r as PromiseFulfilledResult<number>).value }));

  // Only cache a reasonably complete result, so a mostly-rate-limited run
  // doesn't poison the cache for an hour.
  if (data.length >= Math.ceil(buckets.length / 2)) trendCache.set(cacheKey, { at: Date.now(), data });
  return data;
}

// ---------------------------------------------------------------
// Activity breakdowns, counted from every company registered in the window
// (lib/register-days.ts). Factual counts (region / SIC), not keyword guesses.
// ---------------------------------------------------------------
export interface CountItem {
  key: string;
  label: string;
  count: number;
}

export interface ActivityBreakdown {
  regions: CountItem[];
  cities: CountItem[];
  sics: CountItem[];
}

const items = (ranked: [string, number][], label: (k: string) => string = (k) => k): CountItem[] =>
  ranked.map(([key, count]) => ({ key, label: label(key), count }));

/** Enough of the window to rank from: with half its days missing, say nothing. */
const enough = (read: number, wanted: number) => read > 0 && read >= wanted / 2;

/** Most active regions, towns/cities + most-registered SIC codes among recent incorporations. */
export async function getActivityBreakdown(days = 30): Promise<ActivityBreakdown> {
  const to = isoDaysAgo(0);
  const dates = daysToRead(isoBefore(to, days), to).days;
  const tallies = await getDayTallies(dates);
  if (!enough(tallies.length, dates.length)) throw new Error("activity breakdown: too few days read");
  return {
    regions: items(rank(tallies, "regions", 6)),
    cities: items(rank(tallies, "towns", 6)),
    sics: items(rank(tallies, "sics", 6), (k) => classifySic(k).category),
  };
}

export interface QuickInsights {
  fastestSector: { name: string; growth: number };
  fastestRegion: { name: string; index: number };
  topSic: CountItem | null;
}

/** Headline insight cards for the home page. */
export async function getQuickInsights(days = 30): Promise<QuickInsights> {
  const sec = fastestGrowingSectors(1)[0];
  const reg = regionBreakdown()[0];
  const breakdown = await getActivityBreakdown(days).catch(() => null); // that tile is simply left out
  return {
    fastestSector: { name: sec.sector, growth: sec.growth },
    fastestRegion: { name: reg.region, index: reg.growthIndex },
    topSic: breakdown?.sics[0] ?? null,
  };
}

// ---------------------------------------------------------------
// The dashboard's rankings and newest registrations
// ---------------------------------------------------------------
export interface RadarBucket {
  key: string;
  label: string;
  sub?: string;
  count: number;
}

export interface RadarData {
  activities: RadarBucket[];
  industries: RadarBucket[];
  regions: RadarBucket[];
  /** Latest registrations, newest first; null when the latest days couldn't be read. */
  newest: NewCompany[] | null;
  /** Said under the rankings when they are not a full count; null when they are. */
  basis: string | null;
}

const NEWEST = 10;

/**
 * Rankings and newest companies for a window. Up to a month is a full count.
 * Longer (custom) windows are estimated from four whole weeks and scaled to the
 * window's real total.
 */
export async function getRadarData(days = 30, toAnchor?: string): Promise<RadarData> {
  const to = toAnchor ?? isoDaysAgo(0);
  const from = isoBefore(to, days);
  const { days: dates, every } = daysToRead(from, to);
  const [tallies, total] = await Promise.all([
    getDayTallies(dates, URGENT_DAYS),
    every ? null : countCompanies({ incorporatedFrom: from, incorporatedTo: to }),
  ]);

  const ranked = enough(tallies.length, dates.length);
  const read = tallies.reduce((n, t) => n + t.total, 0);
  const scale = total && read ? total / read : 1;
  const count = (n: number) => (scale === 1 ? n : Math.round((n * scale) / 10) * 10);
  const buckets = (kind: "sics" | "sectors" | "regions", n: number) => (ranked ? rank(tallies, kind, n).map(([key, v]) => ({ key, label: key, count: count(v) })) : []);

  // Newest first, never skipping an unread day: an older company must not be
  // shown as the newest because the days after it failed to load.
  const byDate = new Map(tallies.map((t) => [t.date, t]));
  const newest: NewCompany[] = [];
  let reached = true;
  for (let i = dates.length - 1; i >= 0 && newest.length < NEWEST; i--) {
    const t = byDate.get(dates[i]);
    if (!t) {
      reached = newest.length > 0;
      break;
    }
    newest.push(...t.newest);
  }

  return {
    activities: buckets("sics", 6).map((b) => ({ ...b, label: classifySic(b.key).description, sub: classifySic(b.key).sector })),
    industries: buckets("sectors", 6),
    regions: buckets("regions", 6),
    newest: reached ? newest.slice(0, NEWEST) : null,
    basis: !ranked
      ? "The register is busy, so the rankings didn’t load. Refresh in a few minutes."
      : !every
        ? "Rankings are estimated from four full weeks spread across this range."
        : tallies.length < dates.length
          ? `Rankings cover ${tallies.length} of ${dates.length} days; the register is busy. Refresh in a few minutes for the rest.`
          : null,
  };
}
