// Watchlist membership for the report "Watch" toggle. RLS-scoped via the SSR
// client, so every query is automatically limited to the signed-in user's own
// lists. A user's first watchlist ("Watchlist") is created on demand.
import "server-only";
import { getSupabaseServer, getSupabaseAdmin, getCurrentUser } from "@/lib/supabase/server";
import { watchlistLimit, WATCHLIST_COMPANY_LIMIT } from "@/lib/access";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClientProfile, ClientWarning } from "@/lib/client-risk";

export interface WatchedCompany {
  number: string;
  name: string | null;
  sector: string | null;
  region: string | null;
  addedAt: string;
  /** One of the customer's own clients, so watched for warning signs. */
  isClient: boolean;
  warnings: ClientWarning[];
  /** The day its record was last read for warning signs; null = not yet. */
  checkedOn: string | null;
}

async function defaultListId(sb: SupabaseClient, userId: string): Promise<string | null> {
  const { data: existing } = await sb
    .from("watchlists")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id as string;
  const { data: created } = await sb.from("watchlists").insert({ user_id: userId, name: "Watchlist" }).select("id").maybeSingle();
  return (created?.id as string) ?? null;
}

/** Is this company in any of the signed-in user's watchlists? */
export async function isWatched(companyNumber: string): Promise<boolean> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return false;
  // RLS scopes watchlist_companies to the user's own lists.
  const { data } = await sb.from("watchlist_companies").select("company_number").eq("company_number", companyNumber).limit(1);
  return (data?.length ?? 0) > 0;
}

/** The signed-in user's watched companies, newest first, with names/sector/
 *  region resolved from the register cache where available. */
export async function getWatchedCompanies(): Promise<WatchedCompany[]> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return [];
  const { data: rows } = await sb
    .from("watchlist_companies")
    .select("watchlist_id,company_number,added_at,is_client")
    .order("added_at", { ascending: false });
  const numbers = (rows ?? []).map((r) => r.company_number as string);
  if (!numbers.length) return [];

  const meta = new Map<string, { name: string | null; primary_sector: string | null; region: string | null }>();
  const admin = getSupabaseAdmin();
  if (admin) {
    // In parts: a long client list would not fit in one request's address.
    const parts = Array.from({ length: Math.ceil(numbers.length / 200) }, (_, i) => numbers.slice(i * 200, (i + 1) * 200));
    const found = await Promise.all(parts.map((p) => admin.from("companies").select("number,name,primary_sector,region").in("number", p)));
    for (const { data } of found) for (const c of data ?? []) meta.set(c.number as string, c);
  }
  // Service-role table, so read only the rows of lists RLS has just shown us.
  const checks = new Map<string, { warnings: ClientWarning[] | null; profile: ClientProfile | null; checked_at: string }>();
  if (admin && rows?.some((r) => r.is_client)) {
    const { data } = await admin.from("watchlist_checks").select("company_number,warnings,profile,checked_at").in("watchlist_id", [...new Set(rows.map((r) => r.watchlist_id as string))]);
    for (const c of data ?? []) checks.set(c.company_number as string, c as never);
  }
  return (rows ?? []).map((r) => {
    const m = meta.get(r.company_number as string);
    const check = r.is_client ? checks.get(r.company_number as string) : undefined;
    return {
      number: r.company_number as string,
      name: m?.name ?? check?.profile?.name ?? null,
      sector: m?.primary_sector ?? null,
      region: m?.region ?? null,
      addedAt: r.added_at as string,
      isClient: !!r.is_client,
      warnings: check?.warnings ?? [],
      checkedOn: check?.profile ? check.checked_at.slice(0, 10) : null,
    };
  });
}

export type WatchResult = { ok: true } | { ok: false; reason: "auth" | "limit" | "plan" };

/**
 * Add a company to the user's default watchlist.
 *
 * Enforces the per-plan company limit the pricing page advertises. Analyst is
 * sold as "1 watchlist · 50 companies"; without this, it was unlimited, which
 * made the Team upgrade meaningless.
 */
export async function addWatchChecked(companyNumber: string): Promise<WatchResult> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return { ok: false, reason: "auth" };
  const limit = await watchlistLimit(user);
  // Free has no watchlist. Saving anyway put the company on a page the account
  // can't open, with none of the change emails that watching implies.
  if (limit === 0) return { ok: false, reason: "plan" };
  const listId = await defaultListId(sb, user.id);
  if (!listId) return { ok: false, reason: "auth" };

  if (limit !== -1) {
    const { count } = await sb
      .from("watchlist_companies")
      .select("company_number", { count: "exact", head: true })
      .eq("watchlist_id", listId);
    // Already-watched companies are an upsert, not a new row, so they must not
    // be refused once the list is full.
    const already = await isWatched(companyNumber);
    if (!already && (count ?? 0) >= WATCHLIST_COMPANY_LIMIT) return { ok: false, reason: "limit" };
  }

  const { error } = await sb
    .from("watchlist_companies")
    .upsert({ watchlist_id: listId, company_number: companyNumber }, { onConflict: "watchlist_id,company_number" });
  return error ? { ok: false, reason: "auth" } : { ok: true };
}

/** Mark a watched company as a client, or as just watched. */
export async function setClient(companyNumber: string, isClient: boolean): Promise<boolean> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return false;
  const { data, error } = await sb.from("watchlist_companies").update({ is_client: isClient }).eq("company_number", companyNumber).select("company_number");
  return !error && !!data?.length;
}

export type AddClientsResult = { ok: true; added: number; marked: number; noRoom: number } | { ok: false; reason: "auth" | "plan" };

/** Watch a list of the customer's own clients, up to what the plan has room for. */
export async function addClients(numbers: string[]): Promise<AddClientsResult> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return { ok: false, reason: "auth" };
  const limit = await watchlistLimit(user);
  if (limit === 0) return { ok: false, reason: "plan" };
  const listId = await defaultListId(sb, user.id);
  if (!listId) return { ok: false, reason: "auth" };

  const { data: rows, error: readError } = await sb.from("watchlist_companies").select("company_number").eq("watchlist_id", listId);
  if (readError) return { ok: false, reason: "auth" };
  const have = new Set((rows ?? []).map((r) => r.company_number as string));
  const already = numbers.filter((n) => have.has(n));
  const fresh = numbers.filter((n) => !have.has(n));
  const room = limit === -1 ? fresh.length : Math.max(0, WATCHLIST_COMPANY_LIMIT - have.size);
  const fits = fresh.slice(0, room);
  const save = [...already, ...fits].map((n) => ({ watchlist_id: listId, company_number: n, is_client: true }));
  if (save.length) {
    const { error } = await sb.from("watchlist_companies").upsert(save, { onConflict: "watchlist_id,company_number" });
    if (error) return { ok: false, reason: "auth" };
  }
  return { ok: true, added: fits.length, marked: already.length, noRoom: fresh.length - fits.length };
}

export async function removeWatch(companyNumber: string): Promise<boolean> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return false;
  // RLS scopes the delete to the user's own lists.
  const { error } = await sb.from("watchlist_companies").delete().eq("company_number", companyNumber);
  return !error;
}
