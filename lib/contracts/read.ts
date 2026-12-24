// Reading contract wins for the list and the company report. Server-only.
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { ContractWin } from "./types";
import type { ContractFilters } from "./filters";
import { PAGE_SIZE } from "./filters";
import { covered, type Covered } from "./display";

const COLUMNS =
  "id,company_number,company_name,company_status,sector,category,region,title,buyer,value_gbp,winners,smaller_firm,award_date,published_on,won_on,source,notice_url";

export interface WinList {
  wins: ContractWin[];
  total: number;
  /** The latest unbroken run of days collected from both services. */
  covers: Covered | null;
}

/** Null when the list couldn't be read, which is not the same as "no wins". */
export async function listContractWins(f: ContractFilters, today = new Date()): Promise<WinList | null> {
  const db = getSupabaseAdmin();
  if (!db) return null;
  const since = new Date(today.getTime() - f.days * 86_400_000).toISOString().slice(0, 10);
  let q = db.from("contract_wins").select(COLUMNS, { count: "exact" }).eq("company_status", "active").gte("won_on", since);
  if (f.sector) q = q.eq("sector", f.sector);
  if (f.region) q = q.eq("region", f.region);
  if (f.smaller) q = q.eq("smaller_firm", true);
  // A framework's total is not what one winner earns, so it can't pass a value filter.
  if (f.min) q = q.eq("winners", 1).gte("value_gbp", f.min);
  const from = (f.page - 1) * PAGE_SIZE;
  const [list, days] = await Promise.all([
    q.order("won_on", { ascending: false }).order("id").range(from, from + PAGE_SIZE - 1),
    db.from("contract_days").select("source,day").order("day", { ascending: false }).limit(1000),
  ]);
  // PostgREST answers 416 for a page past the end: an empty page, not a failure.
  if (list.error && list.error.code !== "PGRST103") {
    console.error("[contracts] list failed", list.error.message);
    return null;
  }
  return { wins: (list.data ?? []) as ContractWin[], total: list.count ?? 0, covers: covered((days.data ?? []) as { source: string; day: string }[]) };
}

/** The company's latest wins. Empty on any failure: the report simply omits the card. */
export async function winsForCompany(number: string, limit = 5): Promise<ContractWin[]> {
  const db = getSupabaseAdmin();
  if (!db) return [];
  const { data, error } = await db
    .from("contract_wins")
    .select(COLUMNS)
    .eq("company_number", number)
    .order("won_on", { ascending: false })
    .limit(limit);
  if (error) console.error("[contracts] company wins failed", error.message);
  return (data ?? []) as ContractWin[];
}
