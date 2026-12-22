// ============================================================
// Enrichment orchestrator
// ------------------------------------------------------------
// enrichCompany() is the single entry point for Google Places facts (Business
// Profile, reviews, website, phone).
//
// Google's terms (Maps Platform 3.2.3) forbid storing or exporting its content;
// only the place ID may be kept. So public.company_enrichment remembers which
// place a company matched, or that nothing did, and the facts themselves are
// asked for each time and never written down.
// See docs/enrichment.md.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { lookupPlace, lookupPlaceById, type PlacesLookup } from "./places";
import type { CompanyEnrichment, MatchConfidence } from "./types";

export type { CompanyEnrichment } from "./types";

/** How long a match, or the lack of one, stands before we search again. */
const MATCH_TTL_DAYS = 30;

interface Input {
  number: string;
  name: string;
  locality?: string;
  postcode?: string;
  /** Search again even if we already know the match. */
  force?: boolean;
}

export async function enrichCompany(input: Input): Promise<CompanyEnrichment> {
  const admin = getSupabaseAdmin();

  if (admin && !input.force) {
    const { data } = await admin
      .from("company_enrichment")
      .select("match_confidence,raw,checked_at")
      .eq("company_number", input.number)
      .maybeSingle();
    if (data && Date.now() - new Date(data.checked_at).getTime() < MATCH_TTL_DAYS * 86_400_000) {
      const confidence = data.match_confidence as MatchConfidence;
      if (confidence !== "high") return shape(input, null, confidence, data.checked_at);
      const placeId = (data.raw as { placeId?: string } | null)?.placeId;
      const known = placeId ? await lookupPlaceById(placeId, input.name) : null;
      if (known) return shape(input, known, known.confidence, known.checkedAt);
    }
  }

  const places = await lookupPlace({ name: input.name, locality: input.locality, postcode: input.postcode });

  // Best-effort. The columns that used to hold Google's facts are blanked so an
  // older row doesn't keep them.
  if (admin) {
    await admin.from("company_enrichment").upsert(
      {
        company_number: input.number,
        company_name: input.name,
        match_confidence: places.confidence,
        raw: places.found && places.best ? { placeId: places.best.placeId } : null,
        checked_at: places.checkedAt,
        ttl_days: MATCH_TTL_DAYS,
        gbp_present: null,
        review_count: null,
        review_rating: null,
        website_url: null,
        match_score: null,
        places_source: null,
      },
      { onConflict: "company_number" }
    );
  }

  return shape(input, places, places.confidence, places.checkedAt);
}

function shape(input: Input, places: PlacesLookup | null, confidence: MatchConfidence, checkedAt: string): CompanyEnrichment {
  return {
    companyNumber: input.number,
    companyName: input.name,
    gbpPresent: confidence === "high" ? true : confidence === "none" ? false : null,
    reviewCount: places?.reviewCount ?? null,
    reviewRating: places?.reviewRating ?? null,
    websiteUrl: places?.website ?? null,
    phone: places?.phone ?? null,
    matchConfidence: confidence,
    matchScore: places?.best?.matchScore ?? null,
    placesSource: places?.source ?? null,
    aiVisible: null,
    checkedAt,
  };
}
