// ============================================================
// What an exported list needs beyond the register search row: who runs each
// company, and how to reach it.
//
//   Directors  one Companies House request per company, so only for lists of up
//              to DIRECTOR_LIMIT, at low priority, and all or nothing.
//   Contacts   never discovered here. Only details this customer has already
//              looked up (contact_lookups is the metered allowance), minus
//              anything its owner asked us to stop showing.
// ============================================================
import "server-only";
import type { User } from "@supabase/supabase-js";
import { canAffordLow, getOfficers } from "@/lib/companies-house";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { isAdmin, isPartner } from "@/lib/admin";
import { DIRECTOR_LIMIT, type ListDetail } from "@/lib/list-export";

const CHUNK = 200; // keeps the .in() filter inside a request URL
const PAGE = 1000; // PostgREST's row limit

const chunks = <T>(xs: T[]): T[][] =>
  Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

/** Current directors (or LLP members), or null when they can't all be read. */
async function directorsFor(numbers: string[]): Promise<Map<string, string[]> | null> {
  if (!numbers.length || numbers.length > DIRECTOR_LIMIT || !canAffordLow(numbers.length)) return null;
  try {
    const rows = await Promise.all(
      numbers.map(async (n) => {
        const officers = await getOfficers(n, "low").catch((e: { kind?: string }) => {
          if (e?.kind === "not_found") return []; // no officers on record
          throw e;
        });
        const names = officers.filter((o) => o.status === "active" && /director|member/i.test(o.role)).map((o) => o.name);
        return [n, names] as const;
      })
    );
    return new Map(rows);
  } catch {
    return null;
  }
}

type Point = { value: string; display?: string };
type Contact = Pick<ListDetail, "website" | "email" | "phone">;

async function contactsFor(user: User, numbers: string[]): Promise<Map<string, Contact>> {
  const out = new Map<string, Contact>();
  const admin = getSupabaseAdmin();
  if (!admin || !numbers.length) return out;

  // Comped accounts aren't metered, so there is no record of what they opened.
  let allowed = numbers;
  if (!isAdmin(user) && !isPartner(user)) {
    const seen = new Set<string>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await admin
        .from("contact_lookups")
        .select("company_number")
        .eq("user_id", user.id)
        .order("company_number")
        .range(from, from + PAGE - 1);
      if (error) throw new Error("contact_lookups unreadable");
      (data ?? []).forEach((r: { company_number: string }) => seen.add(r.company_number));
      if ((data ?? []).length < PAGE) break;
    }
    allowed = numbers.filter((n) => seen.has(n));
  }

  for (const part of chunks(allowed)) {
    const { data, error } = await admin
      .from("company_contacts")
      .select("company_number,website,emails,phones")
      .in("company_number", part);
    if (error) throw new Error("company_contacts unreadable");
    const rows = (data ?? []) as { company_number: string; website: { url?: string } | null; emails: Point[] | null; phones: Point[] | null }[];

    const blocked = new Set<string>();
    for (const values of chunks(rows.flatMap((r) => [...(r.emails ?? []), ...(r.phones ?? [])].map((p) => p.value)))) {
      const s = await admin.from("contact_suppressions").select("value").in("value", values);
      if (s.error) throw new Error("contact_suppressions unreadable"); // never risk showing an opted-out detail
      (s.data ?? []).forEach((r: { value: string }) => blocked.add(r.value));
    }
    const first = (ps: Point[] | null) => {
      const p = (ps ?? []).find((x) => !blocked.has(x.value));
      return p ? p.display ?? p.value : undefined;
    };
    for (const r of rows) {
      const c: Contact = { website: r.website?.url, email: first(r.emails), phone: first(r.phones) };
      if (c.website || c.email || c.phone) out.set(r.company_number, c);
    }
  }
  return out;
}

export async function listDetails(user: User, numbers: string[]): Promise<{ details: Record<string, ListDetail>; directors: boolean }> {
  const [directors, contacts] = await Promise.all([
    directorsFor(numbers),
    // Contact columns are a bonus; losing them must not lose the export.
    contactsFor(user, numbers).catch((e) => {
      console.error("list contacts failed", e);
      return new Map<string, Contact>();
    }),
  ]);
  const details: Record<string, ListDetail> = {};
  for (const n of numbers) {
    const d: ListDetail = { ...contacts.get(n) };
    const names = directors?.get(n);
    if (names?.length) d.directors = names;
    if (Object.keys(d).length) details[n] = d;
  }
  return { details, directors: !!directors };
}
