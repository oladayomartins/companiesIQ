"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Badge, Icon, Card } from "@/components/ds";
import { SiteFooter } from "@/components/marketing/Footer";
import { RegisterField } from "@/components/marketing/RegisterField";
import { BillingToggle } from "@/components/marketing/BillingToggle";
import { PRICING_TIERS, type Plan } from "@/lib/subscription";
import { FAQS } from "@/lib/pricing-faqs";
import { track, getGaIds } from "@/lib/track";
import { growthEvent } from "@/lib/growth/beacon";

function PricingTier({ tier, annual, onChoose, busy }: { tier: Plan; annual: boolean; onChoose: () => void; busy: boolean }) {
  const custom = tier.monthly === null;
  const free = tier.monthly === 0;
  // What it actually costs to say out loud, rather than only the /mo equivalent.
  const billed = custom
    ? "Annual contract"
    : free
      ? "free forever · no card"
      : annual
        ? tier.annualTotal
          ? `£${tier.annualTotal.toLocaleString("en-GB")} per user, billed once a year`
          : "billed annually"
        : "billed monthly";
  return (
    <Card className={"tier" + (tier.popular ? " tier--popular" : "")} variant={tier.popular ? "raised" : "default"}>
      <div className="tier__inner">
        {/* Rendered on every card, badge or not: when only the popular card
            carried it, that column's name, price and CTA sat 38px lower than
            its neighbours' and the row could not be read across. */}
        <div className="tier__flag">{tier.popular ? <Badge tone="accent">Most popular</Badge> : null}</div>
        <div className="tier__name">{tier.name}</div>
        <div className="tier__tag">{tier.tagline}</div>
        <div className="tier__price">
          {custom ? (
            <span className="tier__custom">Custom</span>
          ) : (
            <>
              <span className="tier__amt">£{annual ? tier.annual : tier.monthly}</span>
              {free ? null : <span className="tier__per">/user/mo</span>}
            </>
          )}
        </div>
        <div className="tier__billed">{billed}</div>
        <Button variant={tier.ctaVariant} block iconRight={custom ? undefined : "arrowRight"} onClick={onChoose} disabled={busy}>
          {busy ? "One moment…" : tier.cta}
        </Button>
        <ul className="tier__feats">
          {tier.features.map((f) => (
            <li key={f}>
              <Icon name="check" size={16} color="var(--accent)" />
              <span>{f}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

export function PricingScreen() {
  // Read the resume params from window rather than useSearchParams(): this page
  // is statically prerendered, and useSearchParams() there demands a Suspense
  // boundary whose fallback would flash an empty pricing table. The resume is a
  // client-side action anyway, so it costs nothing to wait for mount.
  // Default to MONTHLY so the headline price matches what a cold visitor is
  // actually charged (£39/mo, as advertised on the homepage). Defaulting to
  // Annual headlined the £31/mo annual-equivalent but sent the default path to
  // Stripe for £372 upfront — a price change discovered at the till. Annual is
  // one toggle away, with the "Save 20%" badge.
  const [annual, setAnnual] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resumed = useRef(false);

  // Coming back from sign-in with a plan in the URL: finish what they started.
  // Runs once — a failed resume must not trap them in a redirect loop, so on
  // failure we fall through to the normal table with the reason shown.
  useEffect(() => {
    if (resumed.current) return;
    growthEvent("pricing_view"); // dropped server-side unless signed in
    const sp = new URLSearchParams(window.location.search);
    const resumeAnnual = sp.get("interval") === "annual";
    setAnnual(resumeAnnual);
    const wanted = sp.get("plan");
    if (!wanted) return;
    const tier = PRICING_TIERS.find((t) => t.id === wanted);
    if (!tier || tier.monthly === null || tier.monthly === 0) return;
    resumed.current = true;
    // Pass the interval explicitly: setAnnual() above hasn't re-rendered yet,
    // so `annual` here would still be the default (monthly).
    void choose(tier, { resuming: true, annual: resumeAnnual });
    // Mount only: re-running would restart checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose(tier: Plan, opts: { resuming?: boolean; annual?: boolean } = {}) {
    const isAnnual = opts.annual ?? annual;
    const billing = isAnnual ? "annual" : "monthly";
    // Enterprise is sales-led — no self-serve checkout.
    if (tier.monthly === null) {
      window.location.href = "mailto:sales@companiesiq.co.uk?subject=CompaniesIQ%20Enterprise";
      return;
    }
    // Free has nothing to charge for — it just needs an account.
    if (tier.monthly === 0) {
      window.location.href = "/sign-in?next=/app";
      return;
    }
    growthEvent("plan_select", { plan: tier.id, billing });
    setBusy(tier.id);
    setError(null);
    try {
      // GA ids let the webhook's server-side purchase attribute to this
      // visit (Google organic → /pricing is where revenue comes from).
      const ga = await getGaIds();
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan: tier.id, interval: billing, gaClientId: ga.clientId, gaSessionId: ga.sessionId }),
      });
      if (res.status === 401) {
        if (opts.resuming) {
          // We just came back from sign-in and are still unauthenticated —
          // bouncing again would loop. Say so and let them retry by hand.
          setError("Your sign-in didn't carry over. Choose your plan again to continue.");
          return;
        }
        // Carry the choice through the auth round-trip. Sending them back to a
        // bare /pricing made them pick the same plan a second time, which reads
        // as though the first click did nothing.
        const resume = `/pricing?plan=${tier.id}&interval=${billing}`;
        window.location.href = `/sign-in?next=${encodeURIComponent(resume)}`;
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string; planChange?: boolean };
      if (data.url && data.planChange) {
        // Existing subscriber: Stripe's confirm page, not a new checkout.
        window.location.href = data.url;
        return;
      }
      if (data.url) {
        // This page never fired begin_checkout, so GA's checkout step only
        // counted in-app upgrades.
        const value = isAnnual ? (tier.annual ?? 0) * 12 : tier.monthly ?? 0;
        track("begin_checkout", { currency: "GBP", value, items: [{ item_id: tier.id, item_name: tier.name, price: value, quantity: 1 }] });
        window.location.href = data.url;
        return;
      }
      setError(data.error || "Subscriptions aren't available yet.");
    } catch {
      setError("Something went wrong starting checkout.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="site" id="main-content" tabIndex={-1}>
      <section className="pricing-hero">
        <RegisterField />
        <span className="eyebrow">Pricing</span>
        <h1 className="pricing-hero__title">Free to search. Paid when it brings you work.</h1>
        <p className="pricing-hero__sub">Search every UK company for nothing. Upgrade to get new matches every morning, contact details and exports.</p>
        <BillingToggle annual={annual} onChange={setAnnual} />
      </section>

      <section className="tiers">
        {PRICING_TIERS.map((t) => (
          <PricingTier key={t.id} tier={t} annual={annual} onChoose={() => choose(t)} busy={busy === t.id} />
        ))}
      </section>
      {error ? (
        <p className="pricing-error" role="alert" >
          {error}
        </p>
      ) : null}

      <section className="faq">
        <div className="section__head">
          <span className="eyebrow">Questions</span>
          <h2 className="section__title">Good to know.</h2>
        </div>
        <div className="faq-grid">
          {FAQS.map(([q, a]) => (
            <div className="faq-item" key={q}>
              <h3 className="faq-item__q">{q}</h3>
              <p className="faq-item__a">{a}</p>
            </div>
          ))}
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
