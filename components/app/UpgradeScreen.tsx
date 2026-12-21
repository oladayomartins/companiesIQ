"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Badge, Icon } from "@/components/ds";
import { BillingToggle } from "@/components/marketing/BillingToggle";
import { MARKETING_TIERS, type Plan } from "@/lib/subscription";
import { toast } from "@/lib/toast";
import { track, getGaIds } from "@/lib/track";
import { growthEvent } from "@/lib/growth/beacon";

// In-app plan picker. Subscribes directly via Stripe and the user comes
// straight back into the app with the plan unlocked. There is no trial: the
// Free plan is the try-before-you-buy, and nothing here advertises one.
export function UpgradeScreen() {
  // Monthly by default, matching /pricing and the homepage's "from £39/mo":
  // defaulting to Annual sent the default path to Stripe for £372 upfront.
  const [annual, setAnnual] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resumed = useRef(false);

  // Record the visit, and resume a checkout when arriving from a Revenue
  // Autopilot email (/app/upgrade?plan=analyst&interval=monthly): the click in
  // the email IS the plan choice, so go straight to Stripe. Runs once — a
  // failed resume falls through to the normal table with the reason shown.
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const sp = new URLSearchParams(window.location.search);
    const interval = sp.get("interval") === "annual" ? "annual" : "monthly";
    setAnnual(interval === "annual");
    growthEvent("upgrade_view");
    const tier = MARKETING_TIERS.find((t) => t.id === sp.get("plan"));
    if (tier && tier.monthly) void choose(tier, interval === "annual");
    // Mount only: re-running would restart checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function choose(t: Plan, annualChoice: boolean = annual) {
    if (t.monthly === null) {
      window.location.href = "mailto:sales@companiesiq.co.uk?subject=CompaniesIQ%20Enterprise";
      return;
    }
    const billing = annualChoice ? "annual" : "monthly";
    growthEvent("plan_select", { plan: t.id, billing });
    setBusy(t.id);
    setError(null);
    try {
      // Capture GA ids so the server-side purchase (fired from the webhook)
      // attributes to the same GA user/session. Best-effort; resolves fast.
      const ga = await getGaIds();
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan: t.id, interval: billing, gaClientId: ga.clientId, gaSessionId: ga.sessionId }),
      });
      if (res.status === 401) {
        window.location.href = "/sign-in?next=/app/upgrade";
        return;
      }
      const d = (await res.json().catch(() => ({}))) as { url?: string; error?: string; planChange?: boolean };
      if (d.url && d.planChange) {
        // Existing subscriber: Stripe's confirm page, not a new checkout.
        window.location.href = d.url;
        return;
      }
      if (d.url) {
        // Funnel event: intent to pay. Value = yearly total (annual is £/mo billed annually).
        const value = annualChoice ? (t.annual ?? 0) * 12 : t.monthly ?? 0;
        track("begin_checkout", { currency: "GBP", value, items: [{ item_id: t.id, item_name: t.name }] });
        toast("Redirecting to secure checkout…", { tone: "pending", duration: 6000 });
        window.location.href = d.url;
        return;
      }
      setError(d.error || "Subscriptions aren't available yet — check back shortly.");
      toast(d.error || "Subscriptions aren't available yet — check back shortly.", { tone: "error" });
    } catch {
      setError("Something went wrong starting checkout.");
      toast("Something went wrong starting checkout.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Upgrade</div>
          <h1 className="screen-title">Unlock the full platform</h1>
        </div>
        <BillingToggle annual={annual} onChange={setAnnual} />
      </div>

      {error ? <div className="editor-alert editor-alert--error">{error}</div> : null}

      <div className="upgrade-tiers">
        {MARKETING_TIERS.map((t) => {
          const custom = t.monthly === null;
          return (
            <div className={"upgrade-tier" + (t.popular ? " upgrade-tier--pop" : "")} key={t.id}>
              <div className="upgrade-tier__flag">{t.popular ? <Badge tone="accent">Most popular</Badge> : null}</div>
              <div className="upgrade-tier__name">{t.name}</div>
              <div className="upgrade-tier__tag">{t.tagline}</div>
              <div className="upgrade-tier__price">
                {custom ? (
                  <span className="upgrade-tier__amt">Custom</span>
                ) : (
                  <>
                    <span className="upgrade-tier__amt">£{annual ? t.annual : t.monthly}</span>
                    <span className="upgrade-tier__per mono">/user/mo</span>
                  </>
                )}
              </div>
              <div className="upgrade-tier__billed mono">
                {custom
                  ? "Annual contract"
                  : annual
                    ? t.annualTotal
                      ? `£${t.annualTotal.toLocaleString("en-GB")} per user, billed once a year`
                      : "billed annually"
                    : "billed monthly"}
              </div>
              <Button variant={t.popular ? "primary" : "secondary"} block onClick={() => choose(t)} disabled={busy === t.id}>
                {busy === t.id ? "One moment…" : custom ? "Contact sales" : `Subscribe to ${t.name}`}
              </Button>
              <ul className="upgrade-tier__feats">
                {t.features.map((f) => (
                  <li key={f}>
                    <Icon name="check" size={15} color="var(--accent)" /> {f}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <p className="upgrade-note mono">Billed securely via Stripe · cancel anytime · full access immediately.</p>
    </div>
  );
}
