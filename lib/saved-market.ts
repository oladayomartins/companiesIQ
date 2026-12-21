// ============================================================
// A saved search, read back as a market to watch for new companies. Shared by
// the daily email job and the buttons that switch it on, so a market that can't
// be watched is never offered. Client-safe and pure.
//
// The stored query is not trusted: row-level security lets an account write its
// own `saved_searches` rows directly, so every field goes through the same
// checks as a link from outside (lib/market-link).
// ============================================================
import { marketSearchHref, parsePreset, presetApiParams } from "@/lib/market-link";
import { readQuery } from "@/lib/search-parse";
import { textSearchParams } from "@/lib/search-query";

export interface SavedSearchQuery {
  q?: string;
  sector?: string;
  region?: string;
  place?: string;
  status?: string[];
  incorporated?: string;
  sic?: string;
  name?: string;
}

export interface SavedSearch {
  id: string;
  label: string | null;
  query: SavedSearchQuery;
  created_at: string;
  /** New companies in this market are emailed every morning. */
  daily: boolean;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * The register search for a saved market, without its incorporation window (the
 * daily job supplies its own). Null when there is nothing to watch: a search for
 * one company by name, or for companies that have closed.
 */
export function marketParams(query: SavedSearchQuery | null | undefined): URLSearchParams | null {
  if (!query || typeof query !== "object") return null;
  const text = str(query.q)?.slice(0, 200) ?? "";
  const read = readQuery(text);
  // The words are the fuller record (they can carry part of a name), but a
  // search saved from a market link has filters words can't express.
  const wordsSayItAll =
    !!text && !query.sic && (["sector", "region", "place"] as const).every((k) => (read[k] ?? undefined) === (str(query[k]) || undefined));
  let sp: URLSearchParams;
  if (wordsSayItAll) sp = textSearchParams(text);
  else {
    const preset = parsePreset({ sector: str(query.sector), region: str(query.region), place: str(query.place), sic: str(query.sic) });
    if (!preset) return null;
    sp = presetApiParams(preset);
  }
  sp.delete("incorporated");
  if (!["sector", "region", "location", "sic"].some((k) => sp.has(k))) return null;
  const status = sp.getAll("status");
  if (status.length && !status.includes("active")) return null;
  return sp;
}

/** Same string for the same market, however it was typed. */
export function marketKey(query: SavedSearchQuery): string | null {
  const sp = marketParams(query);
  if (!sp) return null;
  sp.sort();
  return sp.toString();
}

/** Where a saved market opens showing its newest companies. */
export function newestHref(query: SavedSearchQuery): string {
  const sp = marketParams(query);
  if (!sp || sp.has("q")) return `/search?q=${encodeURIComponent(str(query.q) ?? "")}`;
  return marketSearchHref({
    sector: sp.get("sector") ?? undefined,
    place: sp.get("location") ?? undefined,
    region: sp.get("region") ?? undefined,
    sic: sp.getAll("sic").join(",") || undefined,
    name: str(query.name),
    incorporated: "30d",
  });
}
