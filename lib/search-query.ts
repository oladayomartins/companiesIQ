// ============================================================
// Typed words → the search that runs. Every search box (public /search, the
// workspace's Companies page and its top bar) goes through here, so the same
// words always find the same companies. Client-safe and pure.
// ============================================================
import { readQuery, RECENCY_WORDS, type ReadQuery } from "@/lib/search-parse";
import { classifySearch, type SearchIntent } from "@/lib/growth/intent";

export interface TextSearch {
  reading: ReadQuery;
  intent: SearchIntent;
  /** What is left to match against company names. */
  name: string;
  sector?: string;
  /** Only when no town was named: the town is the narrower of the two. */
  region?: string;
  place?: string;
  status: string[];
  /** A window (lib/inc-window): the one the words name, or 30 days for "new". */
  incorporated?: string;
  /** Set instead of `sector` when the words name a trade. */
  sic?: string[];
}

export function readTextSearch(query: string): TextSearch {
  const reading = readQuery(query);
  const intent = classifySearch(query, reading);
  const scoped = !!(reading.sector || reading.region || reading.place || reading.sic || reading.incorporated);
  // In a market search, time words ("new", "latest", "formed this month")
  // describe recency, not the company name — leaving them in turned "new
  // construction companies in Birmingham" into "names containing 'new'".
  // Only when a sector/place is present, so a name like "New Look" survives.
  const left = scoped ? reading.name.replace(RECENCY_WORDS, " ").replace(/\s+/g, " ").trim() : reading.name;
  // A prospect list is live businesses: default market searches to active
  // companies, and "new …" searches to the last 30 days.
  const prospecting = scoped && intent !== "lookup";
  return {
    reading,
    intent,
    name: left || (scoped ? "" : query.trim()),
    sector: reading.sic ? undefined : reading.sector,
    sic: reading.sic,
    region: reading.place ? undefined : reading.region,
    place: reading.place,
    status: reading.status.length ? reading.status : prospecting ? ["active"] : [],
    incorporated: reading.incorporated ?? (prospecting && intent === "trigger" ? "30d" : undefined),
  };
}

/** /api/search params for typed words. */
export function textSearchParams(query: string): URLSearchParams {
  const t = readTextSearch(query);
  const sp = new URLSearchParams();
  if (t.name) sp.set("q", t.name);
  if (t.sector) sp.set("sector", t.sector);
  for (const code of t.sic ?? []) sp.append("sic", code);
  if (t.region) sp.set("region", t.region);
  if (t.place) sp.set("location", t.place);
  for (const s of t.status) sp.append("status", s);
  if (t.incorporated) sp.set("incorporated", t.incorporated);
  return sp;
}
