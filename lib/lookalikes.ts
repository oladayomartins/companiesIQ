// ============================================================
// Companies like the customer's own clients: read what the clients have in
// common, search the register for more of the same, and keep the list until they
// ask for a new one.
//
// Companies House use: one request per client not read in the last month (at
// most 100), then up to 16 searches. The customer is waiting: member priority.
// ============================================================
import "server-only";
import { canAffordLow, CompaniesHouseError, waitForLow } from "@/lib/companies-house";
import { readTraits } from "@/lib/company-traits";
import { explore } from "@/lib/data";
import { storedSignals } from "@/lib/lead-signals";
import { FEWEST_CLIENTS, rankLookalikes, sharedBy, type Lookalike, type Shared } from "@/lib/lookalike-rules";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { SearchResult } from "@/lib/types";

const MOST_CLIENTS = 100;
const READ_MS = 30_000;
/** Most rows one Companies House request returns. */
const WHOLE = 5000;
const PAGE = 1000;

export interface LookalikeList {
  madeAt: string;
  basis: Shared & { /** Clients there are; more than were compared when the list is long or some couldn't be read. */ total: number };
  companies: Lookalike[];
}

type Db = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

function database(): Db {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  return db;
}

async function idsOf(db: Db, table: "watchlists" | "prospect_lists", userId: string): Promise<string[]> {
  const { data, error } = await db.from(table).select("id").eq("user_id", userId);
  if (error) throw new Error(`Could not read ${table}: ${error.message}`);
  return (data ?? []).map((r) => r.id as string);
}

async function allRows(db: Db, table: string, columns: string, key: string, ids: string[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ids.length; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).in(key, ids).order("added_at", { ascending: false }).order("company_number").range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read ${table}: ${error.message}`);
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data?.length ?? 0) < PAGE) break;
  }
  return out;
}

/** The customer's clients and won leads, newest first, and everyone they already know about. */
export async function clientsOf(userId: string): Promise<{ clients: string[]; known: Set<string> }> {
  const db = database();
  const [watchlists, lists] = await Promise.all([idsOf(db, "watchlists", userId), idsOf(db, "prospect_lists", userId)]);
  const [watched, saved] = await Promise.all([
    allRows(db, "watchlist_companies", "company_number,is_client", "watchlist_id", watchlists),
    allRows(db, "prospect_list_items", "company_number,status", "list_id", lists),
  ]);
  const num = (r: Record<string, unknown>) => r.company_number as string;
  return {
    clients: [...new Set([...watched.filter((r) => r.is_client), ...saved.filter((r) => r.status === "won")].map(num))],
    known: new Set([...watched, ...saved].map(num)),
  };
}

export async function savedLookalikes(userId: string): Promise<LookalikeList | null> {
  const { data, error } = await database().from("lookalikes").select("made_at,basis,companies").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Could not read lookalikes (has supabase/advantage.sql been run?): ${error.message}`);
  return data ? { madeAt: data.made_at as string, basis: data.basis as LookalikeList["basis"], companies: data.companies as Lookalike[] } : null;
}

/** Active companies in one trade: all of them, or those in the clients' towns when there are too many to read at once. */
async function inTrade(code: string, towns: string[]): Promise<SearchResult[]> {
  const base = { sicCodes: [code], status: ["active"], size: WHOLE, priority: "member" as const };
  const all = await explore(base);
  if (all.total <= WHOLE || !towns.length) return all.results;
  const near = await Promise.all(towns.map((location) => explore({ ...base, location, sectorBySic: true })));
  return [...near.flatMap((r) => r.results), ...all.results];
}

const busy = () => new CompaniesHouseError("Companies House budget near reserve.", 429, "deferred");

export type MakeResult = { ok: true; list: LookalikeList } | { ok: false; reason: "few-clients" | "unread" | "no-trade" };

/** `pasted`: clients given for this list only, on top of the saved ones. */
export async function makeLookalikes(userId: string, pasted: string[] = []): Promise<MakeResult> {
  const saved = await clientsOf(userId);
  const clients = [...new Set([...pasted, ...saved.clients])];
  const known = new Set([...saved.known, ...pasted]);
  if (clients.length < FEWEST_CLIENTS) return { ok: false, reason: "few-clients" };
  const ends = Date.now() + READ_MS;
  const traits = [...(await readTraits(clients.slice(0, MOST_CLIENTS), READ_MS, "member")).values()];
  if (traits.length < FEWEST_CLIENTS) {
    // Nothing wrong with their numbers when the register had no room for us.
    if (!canAffordLow(1, "member")) throw busy();
    return { ok: false, reason: "unread" };
  }
  const shared = sharedBy(traits);
  if (!shared.trades.length) return { ok: false, reason: "no-trade" };
  if (!(await waitForLow(Math.max(0, ends - Date.now()), "member", shared.trades.length * (1 + shared.towns.length)))) throw busy();

  const found = (await Promise.all(shared.trades.map((t) => inTrade(t.code, shared.towns)))).flat();
  let companies = rankLookalikes(shared, found, known);
  // A check made earlier may already know one is closing or has stopped trading.
  const checks = await storedSignals(companies.map((c) => c.number)).catch(() => new Map());
  companies = companies.filter((c) => !/^(Probably inactive|Closed)$/.test(checks.get(c.number)?.trading ?? ""));

  const list: LookalikeList = { madeAt: new Date().toISOString(), basis: { ...shared, areas: shared.areas.slice(0, 5), total: clients.length }, companies };
  const { error } = await database().from("lookalikes").upsert({ user_id: userId, made_at: list.madeAt, basis: list.basis, companies }, { onConflict: "user_id" });
  if (error) throw new Error(`Could not save lookalikes: ${error.message}`);
  return { ok: true, list };
}
