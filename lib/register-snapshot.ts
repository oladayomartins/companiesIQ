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
import { addDays, daysBetween, getDayTallies, type NewCompany } from "@/lib/register-days";
import { getSupabaseAdmin } from "@/lib/supabase/server";

const DAYS = 30;

/** The saved reading's row in research_datasets. The leading underscore keeps it
 *  out of the public dataset downloads (lib/research/store.ts). */
const SAVED = "_register-snapshot";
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

/** The last complete reading, if there is one from the past day. */
async function savedSnapshot(): Promise<RegisterSnapshot | null> {
  try {
    // Next caches this request by its address, and that cache can outlive a
    // deploy. The cut-off time makes every address new, so the row is never stale.
    const cutoff = new Date(Date.now() - SAVED_MAX_AGE_MS).toISOString();
    const res = await getSupabaseAdmin()?.from("research_datasets").select("payload").eq("slug", SAVED).gt("generated_at", cutoff).maybeSingle();
    return (res?.data?.payload as RegisterSnapshot) ?? null;
  } catch {
    return null;
  }
}

/** Figures for a page: read now, or the last complete reading if any are missing. */
export async function getRegisterSnapshot(): Promise<RegisterSnapshot> {
  const { snapshot, complete } = await readRegister();
  if (complete) return snapshot;
  await retrySoon();
  return (await savedSnapshot()) ?? snapshot;
}

/** The register's 30-day totals for a public page: read now, or from the last
 *  complete reading. Null when there is neither. */
export async function getRegisterTotals(): Promise<RegisterKpis | null> {
  try {
    return await getRegisterKpis(DAYS);
  } catch {
    await retrySoon();
    return (await savedSnapshot())?.kpis ?? null;
  }
}

/** Save the current figures for the functions above to fall back on. Run every 15
 *  minutes by /api/ingest; an incomplete reading never replaces a complete one. */
export async function saveRegisterSnapshot(): Promise<boolean> {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { snapshot, complete } = await readRegister();
  if (!complete) return false;
  const now = new Date().toISOString();
  const { error } = await admin
    .from("research_datasets")
    .upsert({ slug: SAVED, study: "register-snapshot", period_id: "latest", title: "Latest register figures", payload: snapshot, generated_at: now, updated_at: now }, { onConflict: "slug" });
  if (error) console.error(`[register-snapshot] save failed: ${error.message}`);
  return !error;
}
