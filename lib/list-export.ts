// ============================================================
// Exporting a list of companies (client-safe). Both search screens build the
// same CSV from here, so a list means the same thing wherever it came from.
// ============================================================
import type { SearchResult } from "@/lib/types";
import { toCSV } from "@/lib/csv";
import type { ListCheck } from "@/lib/list-check";

/** Lists up to this size carry directors: one Companies House request each. */
export const DIRECTOR_LIMIT = 100;
/** Most companies saved to a prospect list in one go. */
export const LIST_SAVE_LIMIT = 1000;

export interface ListDetail {
  directors?: string[];
  website?: string;
  email?: string;
  phone?: string;
}

export interface ListDetails {
  details: Record<string, ListDetail>;
  /** False when directors were left out (list too long, or the register is busy). */
  directors: boolean;
}

export type ExportRow = SearchResult;

export async function fetchFullList(params: URLSearchParams | string): Promise<{ total: number; results: SearchResult[]; capped: boolean; exact: boolean; about?: boolean }> {
  const res = await fetch(`/api/search/export?${params.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "The register didn’t return the full list. Try again in a moment.");
  return data;
}

/** Never throws: an export without directors beats no export. */
export async function fetchListDetails(numbers: string[]): Promise<ListDetails> {
  try {
    const res = await fetch("/api/companies/list-details", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ numbers }),
    });
    if (res.ok) return (await res.json()) as ListDetails;
  } catch {
    /* fall through */
  }
  return { details: {}, directors: false };
}

/**
 * The CSV. Columns nobody in the list has a value for (directors on a long
 * list, contacts not looked up yet) are left out rather than exported blank.
 */
export function listCsv(rows: ExportRow[], { details, directors }: ListDetails): string {
  const has = (k: keyof ListDetail) => rows.some((r) => details[r.number]?.[k]);
  const cols: [string, (r: ExportRow) => string | number | undefined][] = [
    ["Company", (r) => r.name],
    ["Number", (r) => r.number],
    ["Status", (r) => r.status],
    ["Incorporated", (r) => r.incorporated],
    ["Registered address", (r) => r.address],
    ["Town", (r) => r.locality],
    ["Postcode", (r) => r.postcode],
    ["Region", (r) => r.region],
    ["Industry", (r) => r.classification?.sector],
    ["Activity", (r) => r.classification?.description],
    ["SIC codes", (r) => r.sicCodes.join(" ")],
  ];
  // What a filing or accounts filter looked up, when it did.
  const looked: [string, (r: ExportRow) => string | number | undefined][] = [
    ["Accounts due", (r) => r.accountsNextDue?.slice(0, 10)],
    ["Accounts overdue", (r) => (r.accountsOverdue ? "Yes" : undefined)],
    ["Confirmation statement due", (r) => r.confirmationNextDue?.slice(0, 10)],
    ["Net assets (£)", (r) => r.finNetAssets ?? undefined],
    ["Turnover (£)", (r) => r.finTurnover ?? undefined],
    ["Employees", (r) => r.finEmployees ?? undefined],
    ["Trading check", (r) => r.trading],
    ["Trading check, why", (r) => r.tradingNote],
    ["Reason to contact", (r) => (r.trigger ? `${r.trigger.name}: ${r.trigger.detail}` : undefined)],
    ["Reason date", (r) => r.trigger?.date?.slice(0, 10)],
    ["Contact details", (r) => r.onFile],
    ["Owner nationality", (r) => r.pscNationalities?.join("; ") || undefined],
  ];
  cols.push(...looked.filter(([, get]) => rows.some((r) => get(r) != null)));
  if (directors) cols.push(["Directors", (r) => details[r.number]?.directors?.join("; ")]);
  if (has("website")) cols.push(["Website", (r) => details[r.number]?.website]);
  if (has("email")) cols.push(["Email", (r) => details[r.number]?.email]);
  if (has("phone")) cols.push(["Phone", (r) => details[r.number]?.phone]);
  return toCSV(cols.map((c) => c[0]), rows.map((r) => cols.map((c) => c[1](r))));
}

/** "Exported 876 companies to CSV", plus how far a checked list has got and why
 *  directors are missing, if they are. */
export function exportMessage(n: number, directors: boolean, check?: ListCheck | null): string {
  const sofar = check?.next ? `, the matches so far: ${check.checked.toLocaleString("en-GB")} of ${Math.max(check.of, check.checked).toLocaleString("en-GB")} checked` : "";
  const base = `Exported ${n.toLocaleString("en-GB")} ${n === 1 ? "company" : "companies"} to CSV${sofar}`;
  if (directors) return base;
  return n > DIRECTOR_LIMIT
    ? `${base}. Export ${DIRECTOR_LIMIT} or fewer to include directors.`
    : `${base}. Directors weren’t available just now; try again in a few minutes to include them.`;
}
