// ============================================================
// One reading of a register-search URL, shared by /api/search (a page at a time)
// and /api/search/export (the whole list), so an exported list is always the
// list that was on screen.
// ============================================================
import "server-only";
import { search, explore, type EnrichedResult, type ExploreParams } from "@/lib/data";
import type { Priority } from "@/lib/ch-quota";

function isoFromWindow(win: string | null): string | undefined {
  if (!win || win === "any") return undefined;
  const d = new Date();
  if (win === "12m") d.setMonth(d.getMonth() - 12);
  else if (win === "5y") d.setFullYear(d.getFullYear() - 5);
  else if (win === "30d") d.setDate(d.getDate() - 30);
  else return undefined;
  return d.toISOString().slice(0, 10);
}

export interface RegisterQuery {
  q: string;
  facets: ExploreParams;
  /** Any filter beyond the name — decides which Companies House search answers. */
  hasFacets: boolean;
}

export function readRegisterQuery(sp: URLSearchParams): RegisterQuery {
  const list = (k: string) => {
    const v = sp.getAll(k).filter(Boolean);
    return v.length ? v : undefined;
  };
  const regions = list("region");
  const facets: ExploreParams = {
    status: list("status"),
    sicCodes: list("sic"),
    companyType: list("type"),
    sector: sp.get("sector") || undefined,
    region: regions?.[0],
    regions,
    // Registered-office town. Companies House has no region field, so a town
    // search narrows on `location`.
    location: sp.get("location") || undefined,
    incorporatedFrom: isoFromWindow(sp.get("incorporated")),
  };
  return { q: sp.get("q") ?? "", facets, hasFacets: Object.values(facets).some(Boolean) };
}

/** Filters answered by checking companies one at a time (see /api/search). The
 *  full list can't apply them, so it must refuse rather than ignore them. */
const CHECKED_FILTERS = ["accountsOverdue", "accountsDue", "confirmationDue", "nationality", "minNetWorth", "minTurnover", "minEmployees", "hasAccounts"];
export const hasCheckedFilters = (sp: URLSearchParams): boolean =>
  CHECKED_FILTERS.some((k) => !["", "0"].includes(sp.get(k) ?? ""));

/** Most companies one export or "load the full list" returns. Companies House
 *  answers up to this many in a single request, so a full list costs about the
 *  same share of the 600-per-5-minutes limit as one page. */
export const FULL_LIST_CAP = 5000;
/** Name-only searches use a different endpoint: 100 a request, best match
 *  first, and only loosely related names after the first few pages. */
export const NAME_LIST_CAP = 500;
const NAME_PAGE = 100;

export interface FullList {
  total: number;
  results: EnrichedResult[];
  /** The register holds more matches than one list can carry. */
  capped: boolean;
  exact: boolean;
  about?: boolean;
}

/**
 * Every company matching a search, up to the cap. Low priority throughout: if
 * the shared Companies House budget is running down, the export is refused
 * (CompaniesHouseError "deferred") rather than starving company pages. All or
 * nothing — a list missing a chunk is never passed off as the full one.
 */
export async function fullList({ q, facets, hasFacets }: RegisterQuery): Promise<FullList> {
  const priority: Priority = "low";
  let total: number;
  let rows: EnrichedResult[] = [];
  let exact = true;
  let about: boolean | undefined;
  let cap = FULL_LIST_CAP;

  if (q && !hasFacets) {
    cap = NAME_LIST_CAP;
    const first = await search(q, 0, NAME_PAGE, priority);
    total = first.total;
    rows = first.results;
    for (let start = NAME_PAGE; start < Math.min(total, cap); start += NAME_PAGE) {
      rows.push(...(await search(q, start, NAME_PAGE, priority)).results);
    }
  } else {
    const r = await explore({
      ...facets,
      q: q || undefined,
      size: FULL_LIST_CAP,
      regionTermSize: 1000,
      sectorBySic: true,
      strict: true,
      priority,
    });
    total = r.total;
    rows = r.results;
    exact = r.exact !== false;
    about = r.about;
  }

  const seen = new Set<string>();
  const results = rows.filter((r) => !seen.has(r.number) && !!seen.add(r.number)).slice(0, cap);
  return { total, results, capped: !!about || total > cap, exact, about };
}
