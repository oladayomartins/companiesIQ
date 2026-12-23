// ============================================================
// Data-access layer
// ------------------------------------------------------------
// The single entry point pages use to fetch company data. Live only:
// everything comes from the Companies House REST API, enriched with
// the keyword + opportunity-scoring engines. No sample/seed data.
// ============================================================
import "server-only";
import type { Company, SearchResult, Officer, Filing, Charge, OfficerProfile, PSC } from "./types";
import * as ch from "./companies-house";
import { allSicCodesForSector } from "./sic";
import { inTown } from "./town";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export const LIVE = true;

export interface CompanyBundle {
  company: Company;
  officers: Officer[];
  filings: Filing[];
  charges: Charge[];
  pscs: PSC[];
  live: boolean;
}

// Results are plain Companies House facts — no opportunity score, no
// keyword guessing. Factual tags are derived in the UI from these fields.
export type EnrichedResult = SearchResult;

export interface ExploreParams extends ch.AdvancedSearchParams {
  region?: string; // post-filter on resolved region
  regions?: string[]; // multiple selected regions (UI)
  sector?: string; // post-filter on classified sector
  /** Query a sector as all its SIC codes instead of post-filtering a
   *  location sample — gives Companies House's real total. Opt-in (on-site
   *  search) so pages built on the sampled behaviour don't change silently. */
  sectorBySic?: boolean;
  /** Rows to read per location term when sweeping a region (default 100).
   *  Alerts read deeper: a term's rows arrive oldest first, so a short page
   *  silently misses the newest companies. */
  regionTermSize?: number;
  /** Fail the search if any part of a region sweep fails, instead of returning
   *  what was found. An export must not hand over a quietly shorter list. */
  strict?: boolean;
  /** Newest companies first across the whole match, not just one page of it. */
  newest?: boolean;
}

// Region (ONS) isn't a Companies House search field, so we approximate it with
// a registered-office `location` text search, then refine to the selected
// region(s) from our resolved geo. Works well for nations + named places;
// best-effort for abstract English regions (the register cache is the precise
// path once populated).
const REGION_TO_LOCATION: Record<string, string> = {
  London: "London",
  Scotland: "Scotland",
  Wales: "Wales",
  "Northern Ireland": "Northern Ireland",
};

// English regions never appear in an address, so searching the region's name
// finds almost nothing ("North West" matched 9 software companies nationally;
// "Manchester" alone matched 1,589). Each region is searched instead by the
// words its addresses DO contain — its biggest cities and its counties — one
// Companies House query per term, merged, de-duplicated, and kept only when
// the postcode resolves to the region (which drops "Manchester Road, Bradford"
// and Newcastle-under-Lyme). Six terms per region, ordered by yield, chosen
// from measured hit counts; each call sits in the shared data cache.
const REGION_TERMS: Record<string, string[]> = {
  "North West": ["Manchester", "Liverpool", "Lancashire", "Cheshire", "Merseyside", "Cumbria"],
  "North East": ["Newcastle", "Sunderland", "Middlesbrough", "Durham", "Tyne and Wear", "Northumberland"],
  "Yorkshire & the Humber": ["Leeds", "Sheffield", "Bradford", "Hull", "Yorkshire", "Huddersfield"],
  "East Midlands": ["Nottingham", "Leicester", "Derby", "Northampton", "Lincolnshire", "Leicestershire"],
  "West Midlands": ["Birmingham", "West Midlands", "Coventry", "Wolverhampton", "Staffordshire", "Warwickshire"],
  "East of England": ["Essex", "Hertfordshire", "Norfolk", "Suffolk", "Cambridgeshire", "Bedfordshire"],
  "South East": ["Kent", "Surrey", "Sussex", "Hampshire", "Berkshire", "Oxfordshire"],
  "South West": ["Bristol", "Devon", "Cornwall", "Somerset", "Dorset", "Gloucestershire"],
};

/** Location terms that cover a region on the register. */
function regionTerms(region: string): string[] {
  return REGION_TO_LOCATION[region] ? [REGION_TO_LOCATION[region]] : REGION_TERMS[region] ?? [region];
}

/**
 * London and the nations are searched by name, so Companies House's total is
 * exact — but a row can match on a street name ("Prince of Wales Road" in
 * Glasgow). Drop rows whose postcode resolves to a DIFFERENT region; keep rows
 * we couldn't resolve rather than hide a real match.
 */
const inNamedRegion = (region: string) => (x: EnrichedResult) => !x.region || x.region === region;

/** Rows per term when sweeping a region — enough to fill several pages once merged. */
const REGION_TERM_SIZE = 100;

/**
 * Run one search per location term for the selected region(s), merge, and keep
 * only rows whose postcode resolves to one of them. A term that fails (quota,
 * upstream) is skipped rather than failing the whole search.
 */
async function sweepRegions(
  regions: string[],
  run: (location: string) => Promise<{ results: EnrichedResult[] }>,
  strict = false
): Promise<EnrichedResult[]> {
  const terms = [...new Set(regions.flatMap(regionTerms))];
  const settled = await Promise.allSettled(terms.map(run));
  const ok = settled.filter((r): r is PromiseFulfilledResult<{ results: EnrichedResult[] }> => r.status === "fulfilled");
  if (!ok.length || (strict && ok.length < terms.length)) {
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    throw failed?.reason ?? new Error("Region search failed");
  }
  const seen = new Set<string>();
  return ok
    .flatMap((r) => r.value.results)
    .filter((x) => x.region && regions.includes(x.region))
    .filter((x) => (seen.has(x.number) ? false : (seen.add(x.number), true)))
    .sort((a, b) => (b.incorporated ?? "").localeCompare(a.incorporated ?? ""));
}

/**
 * A region sweep, newest companies first when asked. Each place name returns
 * its matches in no order, so the last three months are read first. A quieter
 * market gets one more sweep: three years if the first found a fair few, or
 * everything. What the first found stays on top either way.
 */
async function sweepNewest(
  params: ExploreParams,
  regions: string[],
  run: (location: string, p: Partial<ch.AdvancedSearchParams>) => Promise<{ results: EnrichedResult[] }>
): Promise<EnrichedResult[]> {
  if (params.newest) {
    const wide = { size: NEWEST_READ, cacheSeconds: NEWEST_CACHE };
    const end = params.incorporatedTo ? Date.parse(params.incorporatedTo) : Date.now();
    const min = params.incorporatedFrom ?? "";
    const since = (days: number) => sweepRegions(regions, (l) => run(l, { ...wide, incorporatedFrom: isoDay(days, end) > min ? isoDay(days, end) : min || undefined }), params.strict);
    const recent = await since(90);
    if (recent.length >= NEWEST_ENOUGH || isoDay(90, end) <= min) return recent;
    const have = new Set(recent.map((r) => r.number));
    const more = await (recent.length >= 20 ? since(3 * 365) : sweepRegions(regions, (l) => run(l, wide), params.strict));
    return [...recent, ...more.filter((r) => !have.has(r.number))].sort(byNewest);
  }
  return sweepRegions(regions, (l) => run(l, {}), params.strict);
}

export async function search(
  q: string,
  startIndex = 0,
  perPage = 40,
  priority?: ch.AdvancedSearchParams["priority"]
): Promise<{ total: number; results: EnrichedResult[]; live: boolean }> {
  const r = q.trim() ? await ch.searchCompanies(q, { perPage, startIndex, priority }) : await ch.advancedSearch({ size: perPage, startIndex, priority });
  return { total: r.total, results: r.results, live: true };
}

/** Rows read to put a list in order, in one request. */
const NEWEST_READ = 1000;
/** Newest companies a window should hold: many pages, and still one request. */
const NEWEST_TARGET = 600;
const NEWEST_ENOUGH = 200;
/** Going day by day, stop once there is a page to show. */
const NEWEST_PAGE = 40;
const NEWEST_CACHE = 15 * 60;
const DAY_MS = 86_400_000;
const isoDay = (daysBefore: number, end: number) => new Date(end - daysBefore * DAY_MS).toISOString().slice(0, 10);
const byNewest = (a: EnrichedResult, b: EnrichedResult) =>
  (b.incorporated ?? "").localeCompare(a.incorporated ?? "") || b.number.localeCompare(a.number);

type Run = (p: Pick<ch.AdvancedSearchParams, "incorporatedFrom" | "incorporatedTo" | "startIndex" | "size" | "cacheSeconds">) => Promise<{ total: number; results: EnrichedResult[] }>;

/**
 * The newest companies matching a search, newest first. Companies House can't
 * sort: it returns matches in no order at all. It can filter by date, so this
 * looks for a recent stretch of days holding a few hundred matches and sorts
 * those. The stretch doesn't depend on the page asked for, so pages line up.
 * `total` is every match, not just the ones read. Usually two or three requests.
 */
async function newestMatching(run: Run, params: ExploreParams): Promise<{ total: number; rows: EnrichedResult[] }> {
  const { incorporatedFrom: min, incorporatedTo: max } = params;
  const read = (from?: string, to?: string) => run({ incorporatedFrom: from, incorporatedTo: to, startIndex: 0, size: NEWEST_READ, cacheSeconds: NEWEST_CACHE });
  const first = await read(min, max);
  if (first.total <= NEWEST_READ) return { total: first.total, rows: [...first.results].sort(byNewest) };

  const end = max ? Date.parse(max) : Date.now();
  // A first guess only. With a start date, the matches are spread over that
  // stretch; without one, about 5.4m live companies and 3,000 new ones a day.
  const spread = min ? Math.max(1, (end - Date.parse(min)) / DAY_MS) : 1800;
  let days = Math.max(1, Math.round((NEWEST_TARGET * spread) / first.total));
  let low = 0; // longest stretch known to fit
  let high = Infinity; // shortest known not to
  let best: EnrichedResult[] = [];
  for (let i = 0; i < 5 && days > low && days < high; i++) {
    const from = isoDay(days, end);
    const whole = !!min && from <= min;
    const r = await read(whole ? min : from, max);
    if (r.total > NEWEST_READ) {
      high = days;
      days = Math.max(low + 1, Math.min(days - 1, Math.floor((days * NEWEST_TARGET) / r.total)));
    } else {
      low = days;
      best = r.results;
      if (r.total >= NEWEST_ENOUGH || whole) break;
      days = Math.min(high - 1, Math.ceil(days * Math.min(12, NEWEST_TARGET / Math.max(1, r.total))));
    }
  }
  // A single day can hold more than one read (the whole UK), so go day by day.
  // Early in the morning today has only a handful, so keep going for a full page.
  if (!best.length) {
    for (let d = 0; best.length < NEWEST_PAGE && d < 7; d++) {
      const day = isoDay(d, end);
      if (min && day < min) break;
      best = [...best, ...(await read(day, day)).results];
    }
  }
  return { total: first.total, rows: [...(best.length ? best : first.results)].sort(byNewest) };
}

/** One page of a newest-first list. `scan` stops paging where the ordered rows end. */
function newestPage(params: ExploreParams, n: { total: number; rows: EnrichedResult[] }, keep: (x: EnrichedResult) => boolean = () => true): ExploreResult {
  const start = params.startIndex ?? 0;
  const rows = n.rows.filter(keep);
  return { total: n.total, results: rows.slice(start, start + (params.size ?? 40)), live: true, exact: true, scan: rows.length };
}

export interface ExploreResult {
  total: number;
  results: EnrichedResult[];
  live: boolean;
  /** The total is the register's, not a sample's. */
  exact?: boolean;
  /** Big towns: the total is scaled from the first 1,000 matches. */
  about?: boolean;
  /** Offsets run to here when paging. Differs from `total` when `about`, and in a
   *  newest-first list, which stops at the newest few hundred. */
  scan?: number;
}

/** Matches read to check a town search, in one Companies House request. */
const TOWN_READ = 1000;

/**
 * A town search, keeping only companies really in the town (see ./town). Up to
 * 1,000 matches are read and checked, so the total and the pages are exact.
 * Beyond that the total is scaled from those 1,000 and flagged `about`; pages
 * are cut from the register's own order, so they can hold a few under `size`.
 */
async function searchTown(params: ExploreParams, location: string): Promise<ExploreResult> {
  const keep = inTown(location, params.regions?.length ? params.regions : params.region ? [params.region] : []);
  const size = params.size ?? 40;
  const start = params.startIndex ?? 0;
  const read = Math.max(TOWN_READ, size);
  const first = await ch.advancedSearchAcross({ ...params, location, startIndex: 0, size: read });
  const kept = first.results.filter(keep);
  if (params.newest) kept.sort(byNewest);
  if (first.total <= read) return { total: kept.length, results: kept.slice(start, start + size), live: true, exact: true };
  // An estimate, so to the nearest ten: "about 1,130", not "about 1,129".
  const share = kept.length / Math.max(1, first.results.length);
  const total = share === 1 ? first.total : Math.round((first.total * share) / 10) * 10;
  if (params.newest) {
    const n = await newestMatching((p) => ch.advancedSearchAcross({ ...params, location, ...p }), params);
    return { ...newestPage(params, { ...n, total }, keep), about: true };
  }
  const rows =
    start + size <= read
      ? first.results.slice(start, start + size)
      : (await ch.advancedSearchAcross({ ...params, location, startIndex: start, size })).results;
  return {
    total,
    results: rows.filter(keep),
    live: true,
    exact: true,
    about: true,
    scan: first.total,
  };
}

export async function explore(params: ExploreParams): Promise<ExploreResult> {
  const regions = params.regions?.length ? params.regions : params.region ? [params.region] : [];

  // A sector plus explicit SIC codes is just the codes inside that sector, and a
  // town is something Companies House filters itself. Both used to fall through
  // to a sample of 100 rows below, so the count and the list stopped there.
  if (params.sectorBySic && params.sector && params.sicCodes?.length) {
    const inSector = new Set(allSicCodesForSector(params.sector));
    const sicCodes = params.sicCodes.filter((c) => inSector.has(c));
    if (!sicCodes.length) return { total: 0, results: [], live: true, exact: true };
    return explore({ ...params, sicCodes, sector: undefined });
  }
  if (params.sectorBySic && params.location) {
    const sicCodes = params.sector ? allSicCodesForSector(params.sector) : params.sicCodes;
    if (!params.sector || sicCodes?.length) {
      return searchTown({ ...params, sicCodes }, params.location);
    }
  }

  // Sector as SIC codes: Companies House filters and counts it, so the total is
  // real. Only a region post-filter (abstract English regions) makes it a sample.
  if (params.sectorBySic && params.sector && !params.sicCodes?.length) {
    // Every SIC code in the sector, so the total is the real sector total (and
    // matches the market header above the results).
    const sicCodes = allSicCodesForSector(params.sector);
    if (sicCodes.length) {
      const regionText = regions.length === 1 ? REGION_TO_LOCATION[regions[0]] : undefined;
      const needsRegionFilter = regions.length > 0 && !params.location && !regionText;
      if (!needsRegionFilter) {
        if (params.newest) {
          const n = await newestMatching((p) => ch.advancedSearchAcross({ ...params, sicCodes, location: params.location ?? regionText, ...p }), params);
          return newestPage(params, n, regionText && !params.location ? inNamedRegion(regions[0]) : undefined);
        }
        // One London/nation region, or an explicit town: Companies House counts it exactly.
        const r = await ch.advancedSearchAcross({ ...params, sicCodes, location: params.location ?? regionText, size: params.size ?? 40 });
        const results = regionText && !params.location ? r.results.filter(inNamedRegion(regions[0])) : r.results;
        return { total: r.total, results, live: true, exact: true };
      }
      const inRegion = await sweepNewest(params, regions, (location, p) =>
        ch.advancedSearchAcross({ ...params, sicCodes, location, startIndex: 0, size: params.regionTermSize ?? REGION_TERM_SIZE, ...p })
      );
      const start = params.startIndex ?? 0;
      return { total: inRegion.length, results: inRegion.slice(start, start + (params.size ?? 40)), live: true, exact: false };
    }
  }

  const filtering = regions.length > 0 || !!params.sector;

  // No region/sector refine → one query, keep Companies House's true total.
  if (!filtering) {
    if (params.newest) return newestPage(params, await newestMatching((p) => ch.advancedSearchAcross({ ...params, ...p }), params));
    const r = await ch.advancedSearch({ ...params, size: params.size ?? 40 });
    return { total: r.total, results: r.results, live: true, exact: true };
  }

  // Region (ONS) isn't a Companies House field — we narrow with a `location`
  // text search, then refine to the resolved region. With multiple regions
  // selected, run one location query PER region and merge (a single location
  // can't cover two regions).
  // One London/nation region with no sector refine: the region's name IS in its
  // addresses, so Companies House filters and counts it exactly — no sweep.
  if (regions.length === 1 && !params.sector && !params.location && REGION_TO_LOCATION[regions[0]]) {
    if (params.newest) {
      const location = REGION_TO_LOCATION[regions[0]];
      return newestPage(params, await newestMatching((p) => ch.advancedSearch({ ...params, location, ...p }), params), inNamedRegion(regions[0]));
    }
    const r = await ch.advancedSearch({ ...params, location: REGION_TO_LOCATION[regions[0]], size: params.size ?? 40 });
    return { total: r.total, results: r.results.filter(inNamedRegion(regions[0])), live: true, exact: true };
  }

  const base: ch.AdvancedSearchParams = { ...params, startIndex: 0, size: params.regionTermSize ?? REGION_TERM_SIZE };
  let results: EnrichedResult[];
  if (regions.length && !base.location) {
    results = await sweepNewest(params, regions, (location, p) => ch.advancedSearch({ ...base, location, ...p }));
  } else {
    results = (await ch.advancedSearch(base)).results;
    if (regions.length) results = results.filter((x) => x.region && regions.includes(x.region));
  }
  if (params.sector) results = results.filter((x) => x.classification?.sector === params.sector);
  if (params.newest) results = [...results].sort(byNewest);

  const start = params.startIndex ?? 0;
  const size = params.size ?? 40;
  return { total: results.length, results: results.slice(start, start + size), live: true };
}

export async function getOfficerProfile(officerId: string): Promise<OfficerProfile | null> {
  try {
    return await ch.getOfficerAppointments(officerId);
  } catch (e) {
    if (e instanceof ch.CompaniesHouseError && e.status === 404) return null;
    throw e;
  }
}

export async function getCompanyBundle(number: string): Promise<CompanyBundle | null> {
  try {
    const [company, officers, filings, charges, pscs] = await Promise.all([
      ch.getCompany(number),
      ch.getOfficers(number).catch(() => [] as Officer[]),
      ch.getFilingHistory(number).catch(() => [] as Filing[]),
      ch.getCharges(number).catch(() => [] as Charge[]),
      ch.getPSCs(number).catch(() => [] as PSC[]),
    ]);
    return { company, officers, filings, charges, pscs, live: true };
  } catch (e) {
    if (e instanceof ch.CompaniesHouseError && e.status === 404) return null;
    throw e;
  }
}

/** Our stored copy of a company (Supabase `companies`, written by the ingest
 *  job and enrichment). Only what the row actually holds — nothing inferred. */
export interface StoredCompany {
  number: string;
  name: string;
  status: string;
  type: string | null;
  incorporated: string;
  dissolved: string | null;
  sicCodes: string[];
  sector: string | null;
  category: string | null;
  region: string | null;
  nation: string | null;
  postcode: string | null;
  accountsNextDue: string | null;
  accountsOverdue: boolean | null;
  confirmationNextDue: string | null;
  confirmationOverdue: boolean | null;
  filingCheckedAt: string | null;
  updatedAt: string | null;
}

/**
 * The stored copy, for when Companies House is rate-limiting us. Returns null
 * unless the row is substantial enough to stand as a labelled partial page:
 * many rows hold only a number and name (written by other features), and a
 * near-empty page served to a crawler is worse than a temporary error.
 */
export async function getStoredCompany(number: string): Promise<StoredCompany | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin
    .from("companies")
    .select(
      "number,name,status,type,incorporated,dissolved,sic_codes,primary_sector,primary_category,region,nation,postcode,accounts_next_due,accounts_overdue,confirmation_next_due,confirmation_overdue,filing_checked_at,updated_at"
    )
    .eq("number", number.toUpperCase())
    .maybeSingle();
  if (error || !data || !data.name || !data.status || !data.incorporated) return null;
  return {
    number: data.number,
    name: data.name,
    status: data.status,
    type: data.type ?? null,
    incorporated: data.incorporated,
    dissolved: data.dissolved ?? null,
    sicCodes: data.sic_codes ?? [],
    sector: data.primary_sector ?? null,
    category: data.primary_category ?? null,
    region: data.region ?? null,
    nation: data.nation ?? null,
    postcode: data.postcode ?? null,
    accountsNextDue: data.accounts_next_due ?? null,
    accountsOverdue: data.accounts_overdue ?? null,
    confirmationNextDue: data.confirmation_next_due ?? null,
    confirmationOverdue: data.confirmation_overdue ?? null,
    filingCheckedAt: data.filing_checked_at ?? null,
    updatedAt: data.updated_at ?? null,
  };
}
