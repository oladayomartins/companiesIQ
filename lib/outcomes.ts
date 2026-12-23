// Keeps how each lead turned out, with what was true of the company at the time.
// See lib/outcome-rules.ts for what is learned from it.
import "server-only";
import { waitForLow } from "@/lib/companies-house";
import { readTraits } from "@/lib/company-traits";
import { leadReason } from "@/lib/daily-lead-rules";
import { readSignals, saveSignals, storedSignals } from "@/lib/lead-signals";
import type { LeadStatus } from "@/lib/lead-status";
import { DEFAULT_PROFILE, lensForProfile, type LensKey } from "@/lib/lens";
import { ageBand, type LeadOutcome, type LeadTraits, type Outcome } from "@/lib/outcome-rules";
import { rankReasons } from "@/lib/report-brief";
import { tradeName } from "@/lib/sic";
import { getSupabaseAdmin } from "@/lib/supabase/server";

type Db = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

/** Leads whose details are read after one status change; more than one catches up after a failure. */
const FILL = 5;
const FILL_MS = 20_000;

export const tradeOf = (sicCodes: string[]) => (sicCodes[0] ? tradeName(sicCodes[0]) : null);

export async function lensOf(db: Db, userId: string): Promise<LensKey> {
  const { data } = await db.from("profiles").select("lens_profile").eq("id", userId).maybeSingle();
  return lensForProfile(((data?.lens_profile as string) || "").trim() || DEFAULT_PROFILE);
}

/** Record a lead's latest status. Back to "New" forgets it. */
export async function recordOutcome(userId: string, companyNumber: string, status: LeadStatus): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db) return;
  const { error } =
    status === "new"
      ? await db.from("lead_outcomes").delete().eq("user_id", userId).eq("company_number", companyNumber)
      : await db.from("lead_outcomes").upsert({ user_id: userId, company_number: companyNumber, status, changed_at: new Date().toISOString() }, { onConflict: "user_id,company_number" });
  if (error) console.error("[outcomes] not recorded", error.message);
}

/** Add the company's details to outcomes that don't have them yet. Runs after the reply is sent. */
export async function fillOutcomes(userId: string): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db) return;
  const { data } = await db.from("lead_outcomes").select("company_number").eq("user_id", userId).is("traits", null).order("changed_at", { ascending: false }).limit(FILL);
  const numbers = (data ?? []).map((r) => r.company_number as string);
  if (!numbers.length) return;
  const [lens, companies, signals] = await Promise.all([lensOf(db, userId), readTraits(numbers, FILL_MS), storedSignals(numbers)]);
  for (const number of numbers) {
    const c = companies.get(number);
    if (!c) continue;
    let found = signals.get(number);
    if (!found) {
      if (!(await waitForLow(FILL_MS))) return;
      found = await readSignals(number, "low").catch(() => undefined);
      if (!found) continue; // tried again after the next change
      await saveSignals(new Map([[number, found]]));
    }
    const top = leadReason(rankReasons(found.reasons, lens), lens);
    const traits: LeadTraits = { trade: tradeOf(c.sicCodes), region: c.region, age: ageBand(c.formed), reason: top ? { id: top.id, title: top.title } : null };
    const { error } = await db.from("lead_outcomes").update({ traits, lens }).eq("user_id", userId).eq("company_number", number);
    if (error) console.error("[outcomes] details not saved", error.message);
  }
}

export async function outcomesOf(db: Db, userId: string): Promise<LeadOutcome[]> {
  const out: LeadOutcome[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("lead_outcomes").select("status,changed_at,traits").eq("user_id", userId).order("company_number").range(from, from + 999);
    if (error) throw new Error(`Could not read lead_outcomes (has supabase/advantage.sql been run?): ${error.message}`);
    out.push(...(data ?? []).map((r) => ({ status: r.status as Outcome, changedAt: r.changed_at as string, traits: (r.traits as LeadTraits | null) ?? null })));
    if ((data?.length ?? 0) < 1000) return out;
  }
}
