// ============================================================
// First-run questions — what the dashboard still needs to ask.
// Pure and client-safe, so the prompt, the API and the tests share one rule.
// ============================================================
import { PROFILE_BY_KEY } from "@/lib/lens";

/** When "What do you sell?" joined the prompt. Anyone who finished or skipped
 *  the older name-only version was never asked, so they are asked once. */
export const LENS_ASKED_FROM = Date.parse("2026-12-22T00:00:00Z");

export interface OnboardingRow {
  full_name?: string | null;
  onboarded_at?: string | null;
  lens_profile?: string | null;
}

export function onboardingQuestions(row: OnboardingRow): { askName: boolean; askLens: boolean } {
  const done = row.onboarded_at ? Date.parse(row.onboarded_at) : null;
  return {
    askName: !(row.full_name ?? "").trim() && done == null,
    askLens: !(row.lens_profile ?? "").trim() && (done == null || done < LENS_ASKED_FROM),
  };
}

/** The profile columns for a "what do you sell" answer, or null if it isn't one
 *  of ours. The free text only means something next to "Other". */
export function lensColumns(profile: unknown, other: unknown): { lens_profile: string; lens_other: string | null } | null {
  if (typeof profile !== "string" || !Object.hasOwn(PROFILE_BY_KEY, profile)) return null;
  const text = profile === "other" && typeof other === "string" ? other.trim().slice(0, 200) : "";
  return { lens_profile: profile, lens_other: text || null };
}
