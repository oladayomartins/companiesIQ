// Saved searches and their daily-email switch, for the page and its API.
import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { dailyMarketLimit } from "@/lib/access";
import { marketParams, type SavedSearch } from "@/lib/saved-market";

export const MAX_SAVED = 50;

export async function listSavedSearches(userId: string): Promise<SavedSearch[]> {
  const db = getSupabaseAdmin();
  if (!db) return [];
  const [{ data: rows }, { data: on }] = await Promise.all([
    db.from("saved_searches").select("id,label,query,created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(MAX_SAVED),
    db.from("market_emails").select("saved_search_id").eq("user_id", userId),
  ]);
  const daily = new Set((on ?? []).map((r) => r.saved_search_id as string));
  return ((rows ?? []) as Omit<SavedSearch, "daily">[]).map((s) => ({ ...s, daily: daily.has(s.id) }));
}

type SetResult = { ok: true } | { ok: false; status: number; error: string };
const refuse = (status: number, error: string): SetResult => ({ ok: false, status, error });

/** Switch a market's daily email on or off. Off always works, whatever the plan. */
export async function setDailyEmail(user: User, id: string, on: boolean): Promise<SetResult> {
  const db = getSupabaseAdmin();
  if (!db) return refuse(503, "Not configured");
  if (!on) {
    const { error } = await db.from("market_emails").delete().eq("saved_search_id", id).eq("user_id", user.id);
    return error ? refuse(500, "Couldn’t switch that email off. Try again.") : { ok: true };
  }

  const limit = await dailyMarketLimit(user);
  if (!limit) return refuse(403, "Daily emails are part of the paid plans.");
  // Scoped to the caller's own rows: someone else's id is simply not found.
  const { data: search, error: readError } = await db.from("saved_searches").select("id,query").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (readError) return refuse(500, "Couldn’t switch that email on. Try again.");
  if (!search) return refuse(404, "That saved search no longer exists.");
  if (!marketParams(search.query)) return refuse(400, "Daily emails need a sector, place or SIC code to watch.");

  const { data: current, error: countError } = await db.from("market_emails").select("saved_search_id").eq("user_id", user.id);
  if (countError) return refuse(500, "Couldn’t switch that email on. Try again.");
  if ((current ?? []).some((r) => r.saved_search_id === id)) return { ok: true };
  if ((current ?? []).length >= limit) return refuse(409, `Your plan emails up to ${limit} markets a day. Switch one off first.`);
  const { error } = await db.from("market_emails").insert({ saved_search_id: id, user_id: user.id });
  return error ? refuse(500, "Couldn’t switch that email on. Try again.") : { ok: true };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isStopToken = (token: string) => UUID.test(token);

/** The stop link in the email: works without signing in. */
export async function stopByToken(token: string): Promise<boolean> {
  const db = getSupabaseAdmin();
  if (!db || !isStopToken(token)) return false;
  const { error } = await db.from("market_emails").delete().eq("token", token);
  return !error;
}
