// ============================================================
// Profile helpers — names + greetings (server-only)
// ------------------------------------------------------------
// Wraps the public.profiles table. A greeting is always available: the user's
// saved name if they've set one (Settings, or the name Stripe captured at
// checkout), otherwise a best-effort first name derived from their email
// (lib/identity.ts). So the app is personalized from the first visit.
// ============================================================
import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { deriveIdentity } from "@/lib/identity";
import { onboardingQuestions } from "@/lib/onboarding";

/** The user's saved full name, or null if none set. */
async function getFullName(userId: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data } = await admin.from("profiles").select("full_name").eq("id", userId).maybeSingle();
  const n = ((data?.full_name as string | undefined) || "").trim();
  return n || null;
}

/** First name + safe greeting: saved name first, else derived from the email. */
export async function getGreeting(user: User | null): Promise<{ firstName: string | null; greeting: string }> {
  if (!user) return { firstName: null, greeting: "Hi there" };
  const full = await getFullName(user.id).catch(() => null);
  if (full) {
    const first = full.split(/\s+/)[0];
    return { firstName: first, greeting: `Hi ${first}` };
  }
  const id = deriveIdentity(user.email ?? "");
  return { firstName: id.firstName, greeting: id.greeting };
}

/**
 * Which first-run questions the dashboard should still ask (lib/onboarding.ts),
 * with email-derived suggestions to pre-fill the name fields.
 */
export async function getOnboardingState(
  user: User | null,
): Promise<{ askName: boolean; askLens: boolean; suggestedName: string; suggestedCompany: string }> {
  const empty = { askName: false, askLens: false, suggestedName: "", suggestedCompany: "" };
  if (!user) return empty;
  const admin = getSupabaseAdmin();
  if (!admin) return empty;
  // A failed read asks nothing, rather than asking everyone again.
  const { data, error } = await admin.from("profiles").select("full_name, onboarded_at, lens_profile").eq("id", user.id).maybeSingle();
  if (error) return empty;
  const id = deriveIdentity(user.email ?? "");
  return { ...onboardingQuestions(data ?? {}), suggestedName: id.firstName ?? "", suggestedCompany: id.company ?? "" };
}

/**
 * Save a name captured at Stripe checkout — but NEVER overwrite a name the user
 * has already set themselves. Best-effort; called from the webhook.
 */
export async function setProfileNameIfEmpty(userId: string, email: string | null, name: string | null): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin || !userId) return;
  const cleaned = (name || "").trim().slice(0, 120);
  if (!cleaned) return;
  try {
    const { data } = await admin.from("profiles").select("full_name").eq("id", userId).maybeSingle();
    if (!data) {
      await admin.from("profiles").insert({ id: userId, email, full_name: cleaned });
    } else if (!((data.full_name as string | null) || "").trim()) {
      await admin.from("profiles").update({ full_name: cleaned }).eq("id", userId);
    }
  } catch {
    /* best-effort — never block the webhook */
  }
}

/**
 * The user's saved default lens (what they sell), or null. Read on the company
 * report and search so the saved choice wins over the general default; the
 * client still overrides it with a session switch from localStorage.
 */
export async function getSavedLens(userId: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  try {
    const { data } = await admin.from("profiles").select("lens_profile").eq("id", userId).maybeSingle();
    const v = ((data?.lens_profile as string | undefined) || "").trim();
    return v || null;
  } catch {
    // Column not provisioned yet (supabase/profiles-lens.sql) — no default.
    return null;
  }
}

/** Has this user finished or skipped the company-report tour? null = unknown
 *  (column not provisioned yet — supabase/profiles-report-tour.sql). */
export async function getReportTourSeen(userId: string): Promise<boolean | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  try {
    const { data, error } = await admin.from("profiles").select("report_tour_at").eq("id", userId).maybeSingle();
    if (error) return null;
    return !!data?.report_tour_at;
  } catch {
    return null;
  }
}
