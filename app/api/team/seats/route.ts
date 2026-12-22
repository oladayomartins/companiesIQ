// Change how many seats a Team subscription has.
//   POST { seats }                          → what it would cost; changes nothing
//   POST { seats, from, prorationDate }     → make that change
//
// Adding charges the rest of the current period straight away, and the seat
// exists only once that payment succeeds. Removing gives no refund (the period
// is paid for, as when cancelling); the next bill is lower.
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getCurrentUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { planForPriceId } from "@/lib/subscriptions";
import { seatsInUse } from "@/lib/team";
import { MAX_SEATS, isPaidUp, validProrationDate } from "@/lib/team-rules";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const say = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return say(401, "Sign in first.");
  const db = getSupabaseAdmin();
  const key = process.env.STRIPE_SECRET_KEY;
  if (!db || !key) return say(503, "Billing isn't available right now.");

  const body = (await req.json().catch(() => ({}))) as { seats?: unknown; from?: unknown; prorationDate?: unknown };
  const seats = body.seats;
  if (!Number.isInteger(seats) || (seats as number) < 1) return say(400, "Choose a number of seats.");
  if ((seats as number) > MAX_SEATS) return say(400, `For more than ${MAX_SEATS} seats, email sales@companiesiq.co.uk.`);
  const wanted = seats as number;
  const confirming = body.from !== undefined;
  const now = Math.floor(Date.now() / 1000);

  let changing = false;
  try {
    const { data: row, error } = await db.from("subscriptions").select("stripe_subscription_id").eq("user_id", user.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row?.stripe_subscription_id) return say(403, "Seats are part of the Team plan.");

    // Asked of Stripe, not our table, which can lag a payment.
    const stripe = new Stripe(key);
    const sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id);
    const item = sub.items.data[0];
    if (!item || planForPriceId(item.price.id) !== "team") return say(403, "Seats are part of the Team plan.");
    if (!isPaidUp(sub.status)) return say(409, "Your last payment didn't go through. Update your card under Manage billing first.");
    if (sub.cancel_at_period_end || sub.cancel_at) return say(409, "Your plan is set to cancel. Renew it under Manage billing before changing seats.");
    const current = item.quantity ?? 1;
    if (wanted === current) return say(409, `You already have ${current} ${current === 1 ? "seat" : "seats"}. Refresh the page.`);
    if (wanted < current) {
      const used = await seatsInUse(user.id);
      if (wanted < used) return say(409, `${used} seats are in use. Remove a teammate or withdraw an invitation first.`);
    }
    const adding = wanted > current;
    const items = [{ id: item.id, quantity: wanted }];

    if (!confirming) {
      let dueNow = 0;
      if (adding) {
        const invoice = await stripe.invoices.createPreview({
          customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
          subscription: sub.id,
          subscription_details: { items, proration_behavior: "always_invoice", proration_date: now },
        });
        dueNow = invoice.amount_due / 100;
      }
      const unit = item.price.unit_amount;
      return NextResponse.json({
        from: current,
        seats: wanted,
        dueNow,
        prorationDate: now,
        price: unit == null ? null : (unit * wanted) / 100,
        interval: item.price.recurring?.interval === "year" ? "year" : "month",
        periodEnd: item.current_period_end ? new Date(item.current_period_end * 1000).toISOString() : null,
      });
    }

    if (body.from !== current) return say(409, "Your seats have changed since this page loaded. Refresh and try again.");
    if (adding && !validProrationDate(body.prorationDate, now)) return say(409, "That price is out of date. Please check it again.");

    changing = true;
    const updated = await stripe.subscriptions.update(
      sub.id,
      adding
        ? {
            items,
            proration_behavior: "always_invoice",
            proration_date: body.prorationDate as number,
            payment_behavior: "pending_if_incomplete",
            expand: ["latest_invoice"],
          }
        : { items, proration_behavior: "none" }
    );
    if (updated.pending_update) {
      const invoice = updated.latest_invoice;
      return NextResponse.json({ pending: true, payUrl: invoice && typeof invoice !== "string" ? invoice.hosted_invoice_url ?? null : null });
    }
    // Stripe's webhook records this too; writing it now means the page that
    // reloads next already shows the new seats.
    const { error: saveError } = await db.from("subscriptions").update({ seats: wanted }).eq("user_id", user.id);
    if (saveError) console.error("[team] seats changed in Stripe; waiting for the webhook to record it", saveError.message);
    await audit({ userId: user.id, actorEmail: user.email ?? null, action: "team.seats", subject: `${current} to ${wanted}`, req });
    return NextResponse.json({ ok: true, seats: wanted });
  } catch (e) {
    console.error("[team] seat change failed", e instanceof Error ? e.message : e);
    return say(502, changing ? "We couldn't confirm the change. Check your billing history before trying again." : "Couldn't check the price. Nothing has changed or been charged.");
  }
}
