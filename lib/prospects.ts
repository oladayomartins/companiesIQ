// ============================================================
// Prospect lists — the lead-qualification workflow. User-owned lists of
// companies saved from the Opportunity Intelligence view, exportable to CSV.
// RLS-scoped (auth.uid()) via the SSR client; degrades to empty when Supabase
// isn't configured or the user isn't signed in.
// ============================================================
import "server-only";
import { getSupabaseServer, getCurrentUser } from "@/lib/supabase/server";
import { LIST_SAVE_LIMIT } from "@/lib/list-export";
import { toCSV } from "@/lib/csv";
import { FOLLOWED_UP, statusLabel, type LeadStatus } from "@/lib/lead-status";

export interface ProspectList {
  id: string;
  name: string;
  createdAt: string;
  count: number;
}

export interface ProspectItem {
  companyNumber: string;
  companyName: string | null;
  sector: string | null;
  region: string | null;
  score: number | null;
  note: string | null;
  status: LeadStatus;
  /** YYYY-MM-DD */
  followUpOn: string | null;
  addedAt: string;
}

/** A lead whose follow-up date has come, from any of the user's lists. */
export interface DueProspect extends ProspectItem {
  listId: string;
  listName: string;
}

const ITEM_COLUMNS = "company_number,company_name,sector,region,score,note,status,follow_up_on,added_at";
const toItem = (r: Record<string, unknown>): ProspectItem => ({
  companyNumber: r.company_number as string,
  companyName: (r.company_name as string) ?? null,
  sector: (r.sector as string) ?? null,
  region: (r.region as string) ?? null,
  score: (r.score as number) ?? null,
  note: (r.note as string) ?? null,
  status: (r.status as LeadStatus) ?? "new",
  followUpOn: (r.follow_up_on as string) ?? null,
  addedAt: r.added_at as string,
});

export interface ProspectCompany {
  number: string;
  name?: string | null;
  sector?: string | null;
  region?: string | null;
  score?: number | null;
}

/** All of the signed-in user's lists, newest first, with item counts. */
export async function getProspectLists(): Promise<ProspectList[]> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return [];
  try {
    const { data, error } = await sb
      .from("prospect_lists")
      .select("id,name,created_at,prospect_list_items(count)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error || !data) return [];
    return data.map((l) => ({
      id: l.id as string,
      name: l.name as string,
      createdAt: l.created_at as string,
      count: countOf(l.prospect_list_items),
    }));
  } catch {
    return []; // never break the page on a transient DB error
  }
}

/** One list plus its items (RLS guarantees ownership). */
export async function getProspectList(id: string): Promise<{ list: ProspectList; items: ProspectItem[] } | null> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return null;
  try {
    const { data: list } = await sb
      .from("prospect_lists")
      .select("id,name,created_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!list) return null;
    // Supabase returns at most 1,000 rows a request; a saved full list can be longer.
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb
        .from("prospect_list_items")
        .select(ITEM_COLUMNS)
        .eq("list_id", id)
        .order("added_at", { ascending: false })
        .order("company_number") // a bulk save shares one timestamp
        .range(from, from + 999);
      if (error) return null;
      rows.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    const items = rows.map(toItem);
    return { list: { id: list.id as string, name: list.name as string, createdAt: list.created_at as string, count: items.length }, items };
  } catch {
    return null;
  }
}

/** Leads to follow up on or before `today`, longest waiting first. */
export async function getDueProspects(lists: ProspectList[], today: string): Promise<DueProspect[]> {
  const sb = await getSupabaseServer();
  if (!sb || !lists.length) return [];
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await sb
    .from("prospect_list_items")
    .select(`list_id,${ITEM_COLUMNS}`)
    .in("list_id", lists.map((l) => l.id))
    .in("status", FOLLOWED_UP)
    .lt("follow_up_on", tomorrow)
    .order("follow_up_on", { ascending: true })
    .order("company_number")
    .limit(500);
  if (error || !data) return [];
  const nameOf = new Map(lists.map((l) => [l.id, l.name]));
  return (data as unknown as Record<string, unknown>[]).map((r) => ({ ...toItem(r), listId: r.list_id as string, listName: nameOf.get(r.list_id as string) ?? "" }));
}

/** Record where a lead has got to. Only the fields given are changed. */
export async function updateProspect(listId: string, companyNumber: string, change: { status?: LeadStatus; note?: string | null; followUpOn?: string | null }): Promise<boolean> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return false;
  const row: Record<string, unknown> = {};
  if (change.status) Object.assign(row, { status: change.status, status_at: new Date().toISOString() });
  if (change.note !== undefined) row.note = change.note;
  if (change.followUpOn !== undefined) row.follow_up_on = change.followUpOn;
  if (!Object.keys(row).length) return false;
  // RLS limits this to the user's own lists; no row back means nothing was saved.
  const { data, error } = await sb.from("prospect_list_items").update(row).eq("list_id", listId).eq("company_number", companyNumber).select("company_number");
  return !error && !!data?.length;
}

export async function createProspectList(name: string): Promise<ProspectList | null> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return null;
  const clean = name.trim().slice(0, 120) || "Untitled list";
  const { data } = await sb.from("prospect_lists").insert({ user_id: user.id, name: clean }).select("id,name,created_at").maybeSingle();
  if (!data) return null;
  return { id: data.id as string, name: data.name as string, createdAt: data.created_at as string, count: 0 };
}

export async function deleteProspectList(id: string): Promise<boolean> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return false;
  const { error } = await sb.from("prospect_lists").delete().eq("id", id).eq("user_id", user.id);
  return !error;
}

/**
 * Add a company to a list. Resolves the target list in priority order:
 * an explicit listId → a list matching listName → create from listName →
 * the user's most-recent list → a fresh "My prospects". Idempotent on
 * (list, company).
 */
export async function addProspect(input: {
  listId?: string;
  listName?: string;
  company: ProspectCompany;
}): Promise<{ ok: boolean; listId?: string }> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user || !input.company?.number) return { ok: false };

  let listId = input.listId;

  if (!listId && input.listName) {
    const name = input.listName.trim();
    const { data: existing } = await sb.from("prospect_lists").select("id").eq("user_id", user.id).ilike("name", name).maybeSingle();
    listId = (existing?.id as string) ?? (await createProspectList(name))?.id;
  }
  if (!listId) {
    const { data: recent } = await sb.from("prospect_lists").select("id").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    listId = (recent?.id as string) ?? (await createProspectList("My prospects"))?.id;
  }
  if (!listId) return { ok: false };

  // Ownership is enforced by RLS on insert (check policy joins to the list).
  const { error } = await sb.from("prospect_list_items").upsert(
    {
      list_id: listId,
      company_number: input.company.number,
      company_name: input.company.name ?? null,
      sector: input.company.sector ?? null,
      region: input.company.region ?? null,
      score: input.company.score ?? null,
    },
    { onConflict: "list_id,company_number" }
  );
  return { ok: !error, listId };
}

/**
 * Add many companies to one list in a single call (the search → bulk-save
 * workflow). Resolves/creates the target list once, then upserts all rows.
 */
export async function addProspectsBulk(input: {
  listId?: string;
  listName?: string;
  companies: ProspectCompany[];
}): Promise<{ ok: boolean; listId?: string; added: number }> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  const companies = (input.companies || []).filter((c) => c?.number).slice(0, LIST_SAVE_LIMIT);
  if (!sb || !user || !companies.length) return { ok: false, added: 0 };

  // Resolve the list once (explicit id → by name → create → most-recent → new).
  let listId = input.listId;
  if (!listId && input.listName) {
    const name = input.listName.trim();
    const { data: existing } = await sb.from("prospect_lists").select("id").eq("user_id", user.id).ilike("name", name).maybeSingle();
    listId = (existing?.id as string) ?? (await createProspectList(name))?.id;
  }
  if (!listId) {
    const { data: recent } = await sb.from("prospect_lists").select("id").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    listId = (recent?.id as string) ?? (await createProspectList("My prospects"))?.id;
  }
  if (!listId) return { ok: false, added: 0 };

  const rows = companies.map((c) => ({
    list_id: listId,
    company_number: c.number,
    company_name: c.name ?? null,
    sector: c.sector ?? null,
    region: c.region ?? null,
    score: c.score ?? null,
  }));
  const { error } = await sb.from("prospect_list_items").upsert(rows, { onConflict: "list_id,company_number" });
  return { ok: !error, listId, added: error ? 0 : rows.length };
}

export async function removeProspect(listId: string, companyNumber: string): Promise<boolean> {
  const sb = await getSupabaseServer();
  const user = await getCurrentUser();
  if (!sb || !user) return false;
  // RLS scopes the delete to lists the user owns.
  const { error } = await sb.from("prospect_list_items").delete().eq("list_id", listId).eq("company_number", companyNumber);
  return !error;
}

/** CSV for a list export. The list's name is in the filename. */
export function itemsToCsv(items: ProspectItem[]): string {
  return toCSV(
    ["Company name", "Company number", "Status", "Follow up", "Note", "Sector", "Region", "Opportunity score", "Added"],
    items.map((i) => [i.companyName, i.companyNumber, statusLabel(i.status), i.followUpOn, i.note, i.sector, i.region, i.score, i.addedAt?.slice(0, 10)])
  );
}

function countOf(rel: unknown): number {
  // Supabase returns an aggregate relation as [{ count: n }].
  if (Array.isArray(rel) && rel[0] && typeof (rel[0] as { count?: number }).count === "number") {
    return (rel[0] as { count: number }).count;
  }
  return 0;
}
