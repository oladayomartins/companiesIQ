// ============================================================
// Google Places (New) — digital-presence enrichment probe
// ------------------------------------------------------------
// Looks up a business by name + locality and returns measured,
// citable facts: Google Business Profile presence, review count,
// rating, website. Server-only — the key never reaches the browser.
//
// Evidence-first: a result is only trusted when the matched place
// name is genuinely similar to the company name. Registered office
// ≠ trading premises, and a text search will otherwise match whatever
// business sits at that address. Weak matches → "Not Assessed" (null),
// never a false positive. Part of the Phase-2 enrichment layer
// (see docs/enrichment.md), fenced from the CH/ONS/Nomis layer.
// ============================================================
import "server-only";
import type { MatchConfidence } from "./types";

export type { MatchConfidence };

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
const DETAILS_ENDPOINT = "https://places.googleapis.com/v1/places";

// Only request the fields we use — Places (New) bills by field-mask tier.
const FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "rating",
  "userRatingCount",
  "websiteUri",
  "googleMapsUri",
  "businessStatus",
  "nationalPhoneNumber",
];

// Minimum name-similarity to trust a match (0..1). Below this → Not Assessed.
// At 0.6, "T.D. Haynes" matched "Carter Haynes" and "Auto Assist Plus" matched
// "Auto Assist Group": one shared word in a short name is not a match.
const MATCH_THRESHOLD = 0.8;

interface RawPlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
  googleMapsUri?: string;
  businessStatus?: string;
  nationalPhoneNumber?: string;
}

export interface PlaceMatch {
  placeId: string;
  name: string;
  address?: string;
  rating?: number;
  reviewCount?: number;
  website?: string;
  phone?: string;
  mapsUrl?: string;
  businessStatus?: string;
  matchScore: number; // 0..1 similarity to the company name
}

export interface PlacesLookup {
  query: string;
  matchName: string; // the company name we scored against
  confidence: MatchConfidence;
  found: boolean; // a high-confidence match was found
  best: PlaceMatch | null; // top candidate by score (shown even when low-confidence, for transparency)
  candidates: PlaceMatch[];
  // Enrichment signals — only populated on a high-confidence match; null = Not Assessed.
  gbpPresent: boolean | null;
  reviewCount: number | null;
  reviewRating: number | null;
  website: string | null;
  phone: string | null;
  source: string | null; // Google Maps URL of the trusted match (the citation)
  checkedAt: string;
}

// ---- Name matching --------------------------------------------------------

// Conservative suffix strip — only legal-form noise, not distinguishing words.
const SUFFIX = /\b(ltd|limited|plc|llp|llc|inc|co|company|the)\b/g;

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(SUFFIX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSet(s: string): Set<string> {
  return new Set(normalizeName(s).split(" ").filter((t) => t.length > 1));
}

/**
 * Similarity 0..1 between a company name and a place name: Dice on tokens, with
 * a floor when one name starts with the other ("Starling" / "Starling Bank").
 * Only the same name, legal suffix and spacing aside, scores 1.
 */
function nameScore(company: string, place: string): number {
  const a = tokenSet(company);
  const b = tokenSet(place);
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const dice = (2 * inter) / (a.size + b.size);
  const na = normalizeName(company);
  const nb = normalizeName(place);
  if (na.replace(/ /g, "") === nb.replace(/ /g, "")) return 1;
  // From the start only: "Vitality" is not "UK Health and Vitality".
  const starts = na.length > 2 && nb.length > 2 && (na.startsWith(`${nb} `) || nb.startsWith(`${na} `));
  return Math.max(Math.min(dice, 0.95), starts ? 0.85 : 0);
}

function mapPlace(p: RawPlace, company: string): PlaceMatch {
  const name = p.displayName?.text ?? "";
  return {
    placeId: p.id ?? "",
    name,
    address: p.formattedAddress,
    rating: p.rating,
    reviewCount: p.userRatingCount,
    website: p.websiteUri,
    phone: p.nationalPhoneNumber,
    mapsUrl: p.googleMapsUri,
    businessStatus: p.businessStatus,
    matchScore: Number(nameScore(company, name).toFixed(2)),
  };
}

// ---- Lookup ---------------------------------------------------------------

/**
 * Text-search Google Places for a UK business, then gate on name similarity.
 * Returns the candidates (with scores) plus a reduced, trust-gated enrichment
 * shape. Throws if the key is missing or the API errors.
 */
export async function lookupPlace(input: { name: string; locality?: string; postcode?: string }): Promise<PlacesLookup> {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw new Error("GOOGLE_PLACES_API_KEY is not set");

  const query = [input.name, input.locality, input.postcode, "UK"].filter(Boolean).join(" ");
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": FIELDS.map((f) => `places.${f}`).join(","),
    },
    body: JSON.stringify({ textQuery: query, maxResultCount: 5, regionCode: "GB", languageCode: "en" }),
    cache: "no-store",
  });

  if (!res.ok) throw await refused(res);

  const data = (await res.json()) as { places?: RawPlace[] };
  return assess(data.places ?? [], input.name, query);
}

/**
 * The same facts for a place we matched before. Google lets us keep its place
 * ID but nothing else, so a repeat view asks again by ID (cheaper than a
 * search). Null when Google no longer knows the ID: search afresh.
 */
export async function lookupPlaceById(placeId: string, name: string): Promise<PlacesLookup | null> {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw new Error("GOOGLE_PLACES_API_KEY is not set");

  const res = await fetch(`${DETAILS_ENDPOINT}/${encodeURIComponent(placeId)}?regionCode=GB&languageCode=en`, {
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELDS.join(",") },
    cache: "no-store",
  });
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok) throw await refused(res);
  return assess([(await res.json()) as RawPlace], name, placeId);
}

/**
 * Pages carry on without Google's details when a lookup fails, so the log is the
 * only sign of a dead key or a used-up daily limit (429).
 */
async function refused(res: Response): Promise<Error> {
  const message = `Places API ${res.status}: ${(await res.text()).replace(/\s+/g, " ").slice(0, 400)}`;
  console.error(`[places] ${message}`);
  return new Error(message);
}

/** Score what Google returned against the company's name, and trust only a close match. */
function assess(places: RawPlace[], name: string, query: string): PlacesLookup {
  const candidates = places
    .map((p) => mapPlace(p, name))
    .sort((a, b) => b.matchScore - a.matchScore);
  const best = candidates[0] ?? null;

  const confidence: MatchConfidence = !best ? "none" : best.matchScore >= MATCH_THRESHOLD ? "high" : "low";
  const trusted = confidence === "high" ? best : null;

  return {
    query,
    matchName: name,
    confidence,
    found: confidence === "high",
    best,
    candidates,
    gbpPresent: confidence === "none" ? false : confidence === "high" ? true : null,
    reviewCount: trusted?.reviewCount ?? null,
    reviewRating: trusted?.rating ?? null,
    website: trusted?.website ?? null,
    phone: trusted?.phone ?? null,
    source: trusted?.mapsUrl ?? null,
    checkedAt: new Date().toISOString(),
  };
}
