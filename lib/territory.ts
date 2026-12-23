// Town counts for the territory view, kept a month and shared by every customer.
import "server-only";
import { CompaniesHouseError, isoDaysAgo, waitForLow } from "@/lib/companies-house";
import { explore } from "@/lib/data";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { rankTowns, TOWNS, type Choice, type Count, type TownRow } from "@/lib/territory-rules";

const TTL_MS = 30 * 86_400_000;
const CONCURRENCY = 4;
/** How long a customer waits for the next Companies House window before being told it is busy. */
const WAIT_MS = 30_000;

const measures = ({ sell, to }: Choice) => ({ fresh: `new12|${to.codes.join(",") || "all"}`, sellers: `active|${sell.codes.join(",")}` });
const keyOf = (measure: string, town: string) => `${measure} ${town}`;

/** `region` is part of the town's stored name: Newport, Wales is not Newport, Shropshire. */
const stored = (region: string, town: string) => `${town}, ${region}`;

export async function readTerritory(choice: Choice): Promise<{ rows: TownRow[]; missing: number }> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const towns = TOWNS[choice.region];
  const m = measures(choice);
  const { data, error } = await db
    .from("territory_counts")
    .select("measure,town,n,about,read_at")
    .in("measure", [m.fresh, m.sellers])
    .in("town", towns.map((t) => stored(choice.region, t)));
  if (error) throw new Error(`Could not read territory_counts (has supabase/advantage.sql been run?): ${error.message}`);
  const have = new Map<string, Count>();
  for (const r of data ?? []) if (Date.now() - Date.parse(r.read_at as string) < TTL_MS) have.set(keyOf(r.measure as string, r.town as string), { n: r.n as number, about: !!r.about });
  const get = (measure: string, town: string) => have.get(keyOf(measure, stored(choice.region, town))) ?? null;
  const rows = rankTowns(towns.map((town) => ({ town, fresh: get(m.fresh, town), sellers: get(m.sellers, town) })));
  return { rows, missing: rows.reduce((n, r) => n + Number(!r.fresh) + Number(!r.sellers), 0) };
}

/** Count what isn't stored yet. Stops when Companies House is busy; what was counted is kept. */
export async function fillTerritory(choice: Choice): Promise<{ left: number }> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const { rows, missing } = await readTerritory(choice);
  if (!missing) return { left: 0 };
  if (!(await waitForLow(WAIT_MS, "member", missing))) return { left: missing };
  const m = measures(choice);
  const queue = rows.flatMap((r) => [...(r.fresh ? [] : [{ town: r.town, fresh: true }]), ...(r.sellers ? [] : [{ town: r.town, fresh: false }])]);
  let left = missing;
  let failed: unknown;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try {
        const codes = job.fresh ? choice.to.codes : choice.sell.codes;
        const r = await explore({
          location: job.town,
          regions: [choice.region],
          sectorBySic: true,
          ...(codes.length ? { sicCodes: codes } : {}),
          status: ["active"],
          ...(job.fresh ? { incorporatedFrom: isoDaysAgo(365) } : {}),
          size: 1,
          priority: "member",
        });
        const { error } = await db
          .from("territory_counts")
          .upsert({ measure: job.fresh ? m.fresh : m.sellers, town: stored(choice.region, job.town), n: r.total, about: !!r.about, read_at: new Date().toISOString() }, { onConflict: "measure,town" });
        if (error) throw new Error(`Could not save a count: ${error.message}`);
        left--;
      } catch (e) {
        failed = e;
        queue.length = 0;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const busy = failed instanceof CompaniesHouseError && (failed.kind === "deferred" || failed.kind === "rate_limited");
  if (failed && !busy) throw failed;
  return { left };
}
