// Which /company/* pages we list for search engines, and how they are split
// into sitemap files. Read from the Supabase `companies` table.
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";

/**
 * How many company pages to list. Raise it in steps, not all at once: search
 * engines are never made to wait for the shared Companies House allowance, and
 * a page nobody has opened lately costs it about 6-7 requests. Before raising
 * it, check the [ch-telemetry] logs still show room to spare.
 */
export const COMPANY_SITEMAP_LIMIT = 10_000;

/** Sitemaps allow up to 50,000 URLs each; stay comfortably under. */
export const SITEMAP_CHUNK = 45_000;

/** Supabase returns at most this many rows per read, whatever range is asked for. */
const READ = 1000;

/**
 * Only companies whose accounts gave us at least one figure. A date alone isn't
 * enough: PDF-only accounts have one too, and leave the page with nothing to show.
 */
const HAS_FIGURES = ["fin_turnover", "fin_net_assets", "fin_cash", "fin_employees"].map((c) => `${c}.not.is.null`).join(",");

export interface SitemapCompany {
  number: string;
  updated_at: string | null;
}

/** How many sitemap files the index should list. */
export async function companyChunks(): Promise<number> {
  const admin = getSupabaseAdmin();
  if (!admin) return 0;
  const { count, error } = await admin
    .from("companies")
    .select("number", { count: "exact", head: true })
    .not("fin_period_end", "is", null)
    .or(HAS_FIGURES);
  // The index is cached for a day, so a failed count must not publish an empty one.
  const total = error || count == null ? COMPANY_SITEMAP_LIMIT : Math.min(count, COMPANY_SITEMAP_LIMIT);
  return Math.ceil(total / SITEMAP_CHUNK);
}

/**
 * One file's companies: those with figures from filed accounts, latest accounts
 * first. Throws if a read fails, so a partial list is never cached in place of the last full one.
 */
export async function companyChunk(id: number): Promise<SitemapCompany[]> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  const from = id * SITEMAP_CHUNK;
  const end = Math.min(from + SITEMAP_CHUNK, COMPANY_SITEMAP_LIMIT);
  // Keyed by number: a row can move between two reads and turn up in both.
  const rows = new Map<string, SitemapCompany>();
  for (let start = from; start < end; start += READ) {
    const size = Math.min(READ, end - start);
    const { data, error } = await admin
      .from("companies")
      .select("number, updated_at")
      .not("fin_period_end", "is", null)
      .or(HAS_FIGURES)
      .order("fin_period_end", { ascending: false })
      .order("number", { ascending: true })
      .range(start, start + size - 1);
    if (error) throw new Error(`Company sitemap read failed: ${error.message}`);
    for (const r of (data ?? []) as SitemapCompany[]) rows.set(r.number, r);
    if ((data ?? []).length < size) break;
  }
  return [...rows.values()];
}
