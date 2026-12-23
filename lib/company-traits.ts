// ============================================================
// The few facts that say what kind of company this is: its trade, where it is
// and how old. Used to compare companies with a customer's clients and results.
// One Companies House request each, kept for a month.
// ============================================================
import "server-only";
import { getCompany, CompaniesHouseError, waitForLow } from "@/lib/companies-house";
import { postcodeArea } from "@/lib/geography";
import type { Yielding } from "@/lib/ch-quota";
import { chunksOf } from "@/lib/lead-signals";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export interface CompanyTraits {
  number: string;
  name: string;
  status: string;
  sicCodes: string[];
  /** Postcode area: "LS" for Leeds. */
  area: string | null;
  town: string | null;
  region: string | null;
  formed: string | null;
}

const TTL_MS = 30 * 86_400_000;
const CONCURRENCY = 5;

/** Traits of these companies, reading the ones not kept until `maxMs` is up. A company that couldn't be read is left out. */
export async function readTraits(numbers: string[], maxMs: number, priority: Yielding = "low"): Promise<Map<string, CompanyTraits>> {
  const out = new Map<string, CompanyTraits>();
  const db = getSupabaseAdmin();
  if (!db) return out;
  await Promise.all(
    chunksOf(numbers).map(async (part) => {
      const { data, error } = await db.from("company_traits").select("company_number,traits,read_at").in("company_number", part);
      if (error) throw new Error(`Could not read company_traits (has supabase/advantage.sql been run?): ${error.message}`);
      for (const r of data ?? []) if (Date.now() - Date.parse(r.read_at as string) < TTL_MS) out.set(r.company_number as string, r.traits as CompanyTraits);
    })
  );
  const queue = numbers.filter((n) => !out.has(n));
  const read: CompanyTraits[] = [];
  const ends = Date.now() + maxMs;
  const worker = async () => {
    while (queue.length && Date.now() < ends) {
      if (!(await waitForLow(Math.max(0, ends - Date.now()), priority))) return;
      const number = queue.shift();
      if (!number) return;
      try {
        const c = await getCompany(number, priority);
        read.push({
          number,
          name: c.name,
          status: c.status,
          sicCodes: c.sicCodes,
          area: postcodeArea(c.address?.postcode),
          town: c.address?.locality ?? null,
          region: c.geo?.region && c.geo.region !== "Unknown" ? c.geo.region : null,
          formed: c.incorporated ?? null,
        });
      } catch (e) {
        // Out of room: stop. Anything else is about this one company.
        if (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited")) return;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  for (const t of read) out.set(t.number, t);
  if (read.length) {
    const { error } = await db.from("company_traits").upsert(read.map((t) => ({ company_number: t.number, traits: t, read_at: new Date().toISOString() })), { onConflict: "company_number" });
    if (error) console.error("[traits] not saved", error.message);
  }
  return out;
}
