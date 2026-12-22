// The live figures shown on the marketing pages. Everything here is a real
// count; a figure that can't be read is null and its tile is left out, because
// an empty value under "live" advertises a dead feed.
//
// A deploy rebuilds these pages while the register is refusing low-priority
// reads, which left them without figures for minutes (2026-12-22). So the cron
// saves each complete reading, and a page that can't get its own shows that one.
import "server-only";
import { unstable_cache } from "next/cache";
import { getRadarData, getRegisterKpis, URGENT_DAYS, type RegisterKpis } from "@/lib/live-stats";
import { getMarketSummary, type MarketSummary } from "@/lib/market-summary";
import { addDays, daysBetween, getDayTallies, type NewCompany } from "@/lib/register-days";
import { slugify } from "@/lib/slug";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { LEAD_SECTORS, USE_CASES } from "@/lib/use-cases";

const DAYS = 30;

/** Saved readings are rows in research_datasets. The leading underscore keeps them
 *  out of the public dataset downloads (lib/research/store.ts). */
const SAVED = "_register-snapshot";
const savedSector = (sector: string) => `_sector-counts-${slugify(sector)}`;
/** Every sector a marketing page shows counts for. */
const SECTORS = [...new Set([...LEAD_SECTORS, ...USE_CASES.flatMap((u) => u.sectorFocus?.map((f) => f.sector) ?? [])])];
/** Older than this, a saved reading is no longer "the last 30 days". */
const SAVED_MAX_AGE_MS = 24 * 3600 * 1000;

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
  /** Totals for the pages that only show a label (getRegisterTotals). */
  kpis: RegisterKpis | null;
}

async function readRegister(): Promise<{ snapshot: RegisterSnapshot; complete: boolean }> {
  const today = new Date().toISOString().slice(0, 10);
  const dates = daysBetween(addDays(today, 1 - DAYS), today);
  const [kpis, tallies, radar] = await Promise.all([
    getRegisterKpis(DAYS).catch(() => null),
    getDayTallies(dates, URGENT_DAYS).catch(() => []),
    getRadarData(DAYS).catch(() => null),
  ]);
  const complete = !!kpis && tallies.length === dates.length && !!radar?.newest?.length && radar.industries.length > 0;

  const read = new Map(tallies.map((t) => [t.date, t.total]));
  const daily = tallies.length < dates.length / 2 ? [] : dates.map((d) => ({ label: dayLabel(d), value: read.get(d) ?? null }));
  // Companies House publishes a little in arrears: days with nothing on them yet
  // at the end of the window are unpublished, not quiet.
  while (daily.length && daily[daily.length - 1].value === 0) daily.pop();
  const top = (b?: { label: string; count: number }) => (b ? { name: b.label, count: b.count } : null);
  return {
    complete,
    snapshot: {
      active: kpis?.active ?? null,
      registered: kpis?.incorporations ?? null,
      daily,
      newest: radar?.newest ?? [],
      industry: top(radar?.industries[0]),
      region: top(radar?.regions[0]),
      kpis,
    },
  };
}

/** A saved reading, if there is one from the past day. */
async function readSaved<T>(slug: string): Promise<T | null> {
  try {
    // Next caches this request by its address, and that cache can outlive a
    // deploy. The cut-off time makes every address new, so the row is never stale.
    const cutoff = new Date(Date.now() - SAVED_MAX_AGE_MS).toISOString();
    const res = await getSupabaseAdmin()?.from("research_datasets").select("payload").eq("slug", slug).gt("generated_at", cutoff).maybeSingle();
    return (res?.data?.payload as T) ?? null;
  } catch {
    return null;
  }
}

/** Figures for a page: read now, or the last complete reading if any are missing. */
export async function getRegisterSnapshot(): Promise<RegisterSnapshot> {
  const { snapshot, complete } = await readRegister();
  if (complete) return snapshot;
  await retrySoon();
  return (await readSaved<RegisterSnapshot>(SAVED)) ?? snapshot;
}

/** The register's 30-day totals for a public page: read now, or from the last
 *  complete reading. Null when there is neither. */
export async function getRegisterTotals(): Promise<RegisterKpis | null> {
  try {
    return await getRegisterKpis(DAYS);
  } catch {
    await retrySoon();
    return (await readSaved<RegisterSnapshot>(SAVED))?.kpis ?? null;
  }
}

/** Save the current figures for the functions above to fall back on. Run every 15
 *  minutes by /api/ingest; an incomplete reading never replaces a complete one. */
export async function saveRegisterSnapshot(): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { snapshot, complete } = await readRegister();
  if (!complete) return false;
  return write(admin, [{ slug: SAVED, title: "Latest register figures", payload: snapshot }]);
}

async function write(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, rows: { slug: string; title: string; payload: unknown }[]): Promise<boolean> {
  const now = new Date().toISOString();
  const { error } = await admin
    .from("research_datasets")
    .upsert(rows.map((r) => ({ ...r, study: "register-snapshot", period_id: "latest", generated_at: now, updated_at: now })), { onConflict: "slug" });
  if (error) console.error(`[register-snapshot] save failed: ${error.message}`);
  return !error;
}

/** One sector's counts for a public page: read now, or the last saved ones. */
export async function getSectorTotals(sector: string): Promise<MarketSummary | null> {
  const live = await getMarketSummary({ sector });
  if (live) return live;
  await retrySoon();
  return readSaved<MarketSummary>(savedSector(sector));
}

/** Save the counts getSectorTotals falls back on, run with saveRegisterSnapshot.
 *  A sector that can't be read keeps its last ones. Returns sectors saved. */
export async function saveSectorTotals(): Promise<number> {
  const admin = getSupabaseAdmin();
  if (!admin) return 0;
  const read = await Promise.all(SECTORS.map(async (sector) => ({ sector, m: await getMarketSummary({ sector }) })));
  const rows = read.flatMap(({ sector, m }) => (m ? [{ slug: savedSector(sector), title: `Latest counts: ${sector}`, payload: m }] : []));
  return rows.length && (await write(admin, rows)) ? rows.length : 0;
}
