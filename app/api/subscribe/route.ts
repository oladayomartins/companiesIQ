// Subscription checkout for CompaniesIQ plans (Analyst / Team).
// POST { plan: "analyst"|"team", interval: "monthly"|"annual" } → { url }.
// Login-gated; reuses the user's Stripe customer if they've subscribed before.
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getCurrentUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { priceIdFor, getStripeCustomerId, type BillingInterval } from "@/lib/subscriptions";
import { isLive } from "@/lib/subscription-rules";
import { recordGrowthEvent } from "@/lib/growth/events";
import { planById, type PlanId } from "@/lib/subscription";
import { MAX_SEATS } from "@/lib/team-rules";
import { teamSeat } from "@/lib/team";

export const dynamic = "force-dynamic";

/**
 * Send an existing subscriber to Stripe's own "confirm your new plan" page,
 * which shows the prorated amount before anything is charged. The webhook
 * (customer.subscription.updated) then moves them to the new plan.
 */
async function changePlan(stripe: Stripe, current: Stripe.Subscription, plan: string, price: string, customer: string, origin: string) {
  const item = current.items.data[0];
  if (item?.price?.id === price && !current.cancel_at_period_end) {
    return NextResponse.json({ error: "You're already on this plan. Manage billing in Settings." }, { status: 409 });
  }
  // Stripe would carry the seats over and bill for people the plan can't have.
  if ((item?.quantity ?? 1) > 1 && !planById(plan as PlanId).caps.teammates) {
    return NextResponse.json({ error: "That plan is for one person. In Settings, remove your teammates and reduce to 1 seat first." }, { status: 409 });
  }
  const return_url = `${origin}/app/settings`;
  try {
    // Same price but cancelling: the plain portal is where it is renewed. An
    // overdue one has to be paid before it can change plan.
    const plain = item?.price?.id === price || current.status === "past_due" || current.status === "unpaid";
    const session = await stripe.billingPortal.sessions.create({
      customer,
      return_url,
      ...(plain
        ? {}
        : {
            flow_data: {
              type: "subscription_update_confirm" as const,
              subscription_update_confirm: { subscription: current.id, items: [{ id: item.id, price, quantity: item.quantity ?? 1 }] },
              after_completion: { type: "redirect" as const, redirect: { return_url } },
            },
          }),
    });
    return NextResponse.json({ url: session.url, planChange: true });
  } catch (e) {
    // Usually the portal isn't set up for plan changes: Stripe Dashboard →
    // Settings → Billing → Customer portal → "Customers can switch plans",
    // with the Analyst and Team prices added.
    console.error("[subscribe] plan change unavailable; check the Stripe customer portal allows switching plans", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { error: "We couldn't switch your plan online. Email support@companiesiq.co.uk and we'll change it for you. You haven't been charged." },
      { status: 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in to subscribe." }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    plan?: string;
    interval?: BillingInterval;
    gaClientId?: string;
    gaSessionId?: string;
  };
  const plan = body.plan ?? "";
  const interval: BillingInterval = body.interval === "annual" ? "annual" : "monthly";
  // GA ids flow through to the webhook so the server-side purchase attributes correctly.
  const gaMeta: Record<string, string> = {};
  if (body.gaClientId) gaMeta.ga_client_id = String(body.gaClientId).slice(0, 100);
  if (body.gaSessionId) gaMeta.ga_session_id = String(body.gaSessionId).slice(0, 100);

  const key = process.env.STRIPE_SECRET_KEY;
  const price = priceIdFor(plan, interval);
  if (!key || !price) {
    return NextResponse.json({ error: "Subscriptions aren't available yet." }, { status: 503 });
  }

  try {
    const stripe = new Stripe(key);
    const origin = req.nextUrl.origin;
    const existingCustomer = await getStripeCustomerId(user.id);

    // On a colleague's team already: a plan of their own would bill twice.
    const db = getSupabaseAdmin();
    if (db && (await teamSeat(db, user.id))) {
      return NextResponse.json({ error: "Your team already pays for your plan. To buy your own, leave the team in Settings first." }, { status: 409 });
    }

    // Already subscribed? Change that subscription; a new checkout would start
    // a second one and bill both. Asked of Stripe, not our table, because the
    // table can lag a payment.
    if (existingCustomer) {
      const { data: subs } = await stripe.subscriptions.list({ customer: existingCustomer, status: "all", limit: 20 });
      const current = subs.find((s) => isLive(s.status));
      if (current) return await changePlan(stripe, current, plan, price, existingCustomer, origin);
    }

    const teammates = planById(plan as PlanId).caps.teammates;
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price, quantity: 1, ...(teammates ? { adjustable_quantity: { enabled: true, minimum: 1, maximum: MAX_SEATS } } : {}) }],
      // Carry plan + interval + Stripe session id back so GA4 can fire a
      // `purchase` with value and transaction_id on the return page.
      success_url: `${origin}/app?subscribed=1&plan=${encodeURIComponent(plan)}&interval=${interval}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing`,
      client_reference_id: user.id,
      ...(existingCustomer ? { customer: existingCustomer } : { customer_email: user.email ?? undefined }),
      // user_id + plan flow through to the webhook on both the session and the
      // subscription, so later subscription.updated/deleted events resolve too.
      metadata: { user_id: user.id, plan, ...gaMeta },
      subscription_data: { metadata: { user_id: user.id, plan } },
    });
    if (!session.url) return NextResponse.json({ error: "Checkout session has no URL." }, { status: 502 });
    // First-party funnel: the Revenue Autopilot recovers this checkout if it
    // isn't completed (keyed on the session id, so each attempt is distinct).
    await recordGrowthEvent({
      userId: user.id,
      event: "checkout_started",
      plan,
      billing: interval,
      value: session.amount_total != null ? session.amount_total / 100 : null,
      ref: session.id,
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    console.error("subscription checkout failed", e);
    return NextResponse.json({ error: "Checkout failed. Please try again." }, { status: 502 });
  }
}
