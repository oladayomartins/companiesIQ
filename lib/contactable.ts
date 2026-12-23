// ============================================================
// Which companies we already hold contact details for. Says only that a detail
// exists: showing it is a metered look-up (/api/contacts). Nothing from Google
// counts, because its terms don't allow its details to be kept or listed.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { chunksOf } from "@/lib/lead-signals";
import type { ContactPoint } from "@/lib/enrichment/contact-types";
import { printable } from "@/lib/report-brief";
import type { ContactKindFilter, OnFile } from "@/lib/contact-filter";

/** Look-ups older than this are too old to call verified. */
const MAX_AGE_MS = 90 * 86_400_000;

/** Every company looked up recently, whether or not anything was found. */
export async function contactsOnFile(numbers: string[]): Promise<Map<string, OnFile>> {
  const db = getSupabaseAdmin();
  const out = new Map<string, OnFile>();
  if (!db || !numbers.length) return out;
  await Promise.all(
    chunksOf(numbers).map(async (part) => {
      const { data, error } = await db.from("company_contacts").select("company_number,status,website,emails,phones,checked_at").in("company_number", part);
      if (error) throw new Error("company_contacts unreadable");
      const rows = (data ?? []).filter((r) => Date.now() - Date.parse(r.checked_at as string) < MAX_AGE_MS);
      const usable = (ps: unknown) => ((ps ?? []) as ContactPoint[]).filter((p) => printable(p) && p.confidence !== "low").map((p) => p.value);
      const blocked = new Set<string>();
      for (const values of chunksOf(rows.flatMap((r) => [...usable(r.emails), ...usable(r.phones)]))) {
        const s = await db.from("contact_suppressions").select("value").in("value", values);
        if (s.error) throw new Error("contact_suppressions unreadable");
        for (const v of s.data ?? []) blocked.add(v.value as string);
      }
      for (const r of rows) {
        out.set(r.company_number as string, {
          email: usable(r.emails).some((v) => !blocked.has(v)),
          phone: usable(r.phones).some((v) => !blocked.has(v)),
          website: !!r.website,
          noWebsiteOn: r.status === "no_website" ? (r.checked_at as string) : null,
        });
      }
    })
  );
  return out;
}

export const hasContact = (c: OnFile | undefined, want: ContactKindFilter): boolean => !!c && (want === "any" ? c.email || c.phone || c.website : c[want]);
