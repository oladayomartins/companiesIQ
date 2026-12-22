// Stripe webhook — two flows, distinguished by event/mode:
//   • DigitWarehouse one-time package (mode "payment") → funnel purchase + lead.
//   • CompaniesIQ subscription (mode "subscription" + subscription.* events) →
//     upsert public.subscriptions so lib/access.ts unlocks the report.
// Signature-verified (STRIPE_WEBHOOK_SECRET). Must read the raw body for
// verification, so no JSON parsing before constructEvent.
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { markPurchased, recordFunnelEvent } from "@/lib/leads";
import { upsertSubscription, planForPriceId, getSubscriptionState } from "@/lib/subscriptions";
import { shouldApply } from "@/lib/subscription-rules";
import { setProfileNameIfEmpty } from "@/lib/profile";
import { sendGa4Purchase, isGaServerPurchaseEnabled } from "@/lib/ga-mp";
import { recordGrowthEvent } from "@/lib/growth/events";
import { planById, type PlanId } from "@/lib/subscription";

export const dynamic = "force-dynamic";

// In recent Stripe API versions the billing period moved to the subscription
// item level (multi-item subscriptions can bill on different cycles).
function periodEndIso(sub: Stripe.Subscription): string | null {
  const ts = sub.items?.data?.[0]?.current_period_end;
  return ts ? new Date(ts * 1000).toISOString() : null;
}

export async function POST(req: NextRequest) {
  const key = process.env.STRIPE_SECRET_KEY;
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!key || !secret) {
    // Not configured — acknowledge so Stripe doesn't disable the endpoint.
    return NextResponse.json({ received: false, reason: "not configured" });
  }

  const sig = req.headers.get("stripe-signature") || "";
  const raw = await req.text();
  const stripe = new Stripe(key);

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, sig, secret);
  } catch (e) {
    return NextResponse.json({ error: `Signature verification failed: ${e instanceof Error ? e.message : "unknown"}` }, { status: 400 });
  }

  try {
    return await handleEvent(stripe, event);
  } catch (e) {
    // 5xx makes Stripe retry (for up to three days), so a brief database fault
    // delays access instead of losing it.
    console.error(`[stripe] ${event.type} ${event.id} failed, Stripe will retry`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Could not process the event." }, { status: 500 });
  }
}

async function handleEvent(stripe: Stripe, event: Stripe.Event): Promise<NextResponse> {
  // --- Subscription lifecycle (CompaniesIQ plans) ---
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const sent = event.data.object as Stripe.Subscription;
    const userId = sent.metadata?.user_id;
    if (userId) {
      // Events can arrive late or out of order (retries do), so act on the
      // subscription as it stands now, not as it was when the event was made.
      const sub = await stripe.subscriptions.retrieve(sent.id).catch(() => sent);
      // One row per user: an old subscription ending must not overwrite the
      // newer one they are paying for.
      if (!shouldApply(await getSubscriptionState(userId), { status: sub.status, subscriptionId: sub.id })) {
        return NextResponse.json({ received: true, ignored: "not the current subscription" });
      }
      const plan = planForPriceId(sub.items.data[0]?.price?.id) ?? sub.metadata?.plan ?? "analyst";
      const status = event.type === "customer.subscription.deleted" ? "canceled" : sub.status;
      await upsertSubscription({
        user_id: userId,
        plan,
        status,
        seats: sub.items.data[0]?.quantity ?? 1,
        stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
        stripe_subscription_id: sub.id,
        current_period_end: periodEndIso(sub),
      });
    }
    return NextResponse.json({ received: true });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;

    // CompaniesIQ subscription → activate the user's plan.
    if (session.mode === "subscription") {
      const userId = session.client_reference_id || session.metadata?.user_id || "";
      const plan = session.metadata?.plan || "analyst";
      const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id ?? null;
      const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;
      let status = "active";
      let periodEnd: string | null = null;
      let seats: number | undefined;
      if (subId) {
        try {
          const sub = await stripe.subscriptions.retrieve(subId);
          status = sub.status;
          periodEnd = periodEndIso(sub);
          seats = sub.items.data[0]?.quantity ?? 1;
        } catch {
          /* keep defaults */
        }
      }
      if (userId) {
        await upsertSubscription({
          user_id: userId,
          plan,
          status,
          ...(seats ? { seats } : {}),
          stripe_customer_id: customerId,
          stripe_subscription_id: subId,
          current_period_end: periodEnd,
        });
        // Stripe collects the cardholder name at checkout — capture it for
        // personalization (never overwriting a name the user already set).
        await setProfileNameIfEmpty(
          userId,
          session.customer_details?.email ?? session.customer_email ?? null,
          session.customer_details?.name ?? null,
        );
        // First-party funnel: closes the open checkout (stops recovery emails)
        // and is the revenue the admin Revenue screen attributes to emails.
        await recordGrowthEvent({
          userId,
          event: "checkout_completed",
          plan,
          value: (session.amount_total ?? 0) / 100,
          ref: session.id,
        });
      }
      // Server-side purchase (bulletproof revenue). Real Stripe amount, GA ids
      // from metadata for attribution. Dark unless GA4_MP_API_SECRET is set.
      if (isGaServerPurchaseEnabled()) {
        await sendGa4Purchase({
          clientId: session.metadata?.ga_client_id,
          sessionId: session.metadata?.ga_session_id,
          transactionId: session.id,
          value: (session.amount_total ?? 0) / 100,
          currency: (session.currency ?? "gbp").toUpperCase(),
          // price + quantity are what GA4 needs for item revenue (it reported
          // £0 item revenue against a real purchase without them).
          items: [{ item_id: plan, item_name: planById(plan as PlanId).name, price: (session.amount_total ?? 0) / 100, quantity: 1 }],
        });
      }
      return NextResponse.json({ received: true });
    }

    // DigitWarehouse one-time package purchase → funnel tracking.
    const company = session.metadata?.company || "";
    const source = session.metadata?.source || undefined;
    const email = session.customer_details?.email ?? session.customer_email ?? null;
    if (company) {
      await recordFunnelEvent(company, "purchase", source);
      await markPurchased(company, email);
    }
  }

  // Abandoned CompaniesIQ checkout (Stripe expires sessions after 24h). Add
  // `checkout.session.expired` to the webhook's events in the Stripe dashboard.
  if (event.type === "checkout.session.expired") {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId = session.client_reference_id || session.metadata?.user_id || "";
    if (session.mode === "subscription" && userId) {
      await recordGrowthEvent({ userId, event: "checkout_expired", plan: session.metadata?.plan ?? null, ref: session.id });
    }
  }

  return NextResponse.json({ received: true });
}
