// ============================================================
// Subscription billing helpers (server-only).
//
// Recurring price IDs are supplied via env so the same code runs against
// Stripe TEST keys (validate the flow) and then LIVE keys (go live) with no
// code change — just swap STRIPE_SECRET_KEY + the STRIPE_PRICE_* values.
// The webhook writes the resulting state into public.subscriptions via the
// service role; lib/access.ts reads it to gate the report.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { SubscriptionState } from "@/lib/subscription-rules";

export type BillingInterval = "monthly" | "annual";

// plan → { interval → Stripe price id }. Only paid, self-serve tiers
// (Analyst, Team) are billable here; Enterprise is sales-led.
const PRICE_ENV: Record<string, Record<BillingInterval, string | undefined>> = {
  analyst: {
    monthly: process.env.STRIPE_PRICE_ANALYST_MONTHLY,
    annual: process.env.STRIPE_PRICE_ANALYST_ANNUAL,
  },
  team: {
    monthly: process.env.STRIPE_PRICE_TEAM_MONTHLY,
    annual: process.env.STRIPE_PRICE_TEAM_ANNUAL,
  },
};

export function priceIdFor(plan: string, interval: BillingInterval): string | null {
  return PRICE_ENV[plan]?.[interval] ?? null;
}

/** Reverse lookup: which plan does a Stripe price id belong to? */
export function planForPriceId(priceId: string | null | undefined): string | null {
  if (!priceId) return null;
  for (const [plan, intervals] of Object.entries(PRICE_ENV)) {
    if (intervals.monthly === priceId || intervals.annual === priceId) return plan;
  }
  return null;
}

export interface SubscriptionRow {
  user_id: string;
  plan: string;
  status: string;
  /** People paid for. Left out when unknown, so a known count isn't reset. */
  seats?: number;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  current_period_end?: string | null;
}

/** Upsert the user's subscription row (service role; called from the webhook).
 *  Throws when the write fails, so the webhook answers 5xx and Stripe retries:
 *  swallowing it left a customer charged but locked out. */
export async function upsertSubscription(row: SubscriptionRow): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Supabase service role is not configured.");
  const { error } = await admin
    .from("subscriptions")
    .upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw new Error(`Could not save the subscription: ${error.message}`);
}

/** Which subscription our row currently describes. Throws on a failed read. */
export async function getSubscriptionState(userId: string): Promise<SubscriptionState | null> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Supabase service role is not configured.");
  const { data, error } = await admin
    .from("subscriptions")
    .select("status,stripe_subscription_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the subscription: ${error.message}`);
  return data ? { status: data.status, subscriptionId: data.stripe_subscription_id ?? null } : null;
}

/** The user's existing Stripe customer id, if they've checked out before.
 *  Throws on a failed read: "unknown" must not be taken for "none", or checkout
 *  would create a second customer and a second subscription. */
export async function getStripeCustomerId(userId: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin
    .from("subscriptions")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read the billing record.");
  return data?.stripe_customer_id ?? null;
}
