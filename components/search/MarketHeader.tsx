"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Icon } from "@/components/ds";
import { FreeAlertForm } from "@/components/FreeAlertForm";
import { ALERT_REGIONS, ALERT_SECTORS } from "@/lib/alert-options";
import { growthEvent } from "@/lib/growth/beacon";
import { SEARCH_INTENT_LABELS, type SearchIntent } from "@/lib/growth/intent";

// ============================================================
// Prospect-list header — a market search framed as the start of a list.
//
// "new construction companies in Birmingham" isn't a look-up; it's a market.
// So above the results we say what that market is on the live register (active
// companies, how many formed in the last 30 days) and offer the next steps that
// turn a search into a workflow: newest first, save it, get it weekly, export.
// Paid steps route free users to plans; the weekly email is free for anyone, and
// paid plans get this exact market daily instead (lib/market-emails.ts).
// Counts and their caveats come from /api/market-summary (lib/market-summary.ts).
// ============================================================

interface Summary {
  sector: string | null;
  location: string | null;
  sicCodes: number;
  active: number;
  new30: number;
  about?: boolean;
}

const num = (n: number) => n.toLocaleString("en-GB");

export function MarketHeader({
  query,
  intent,
  sector,
  place,
  region,
  pro,
  signedIn,
  canSave,
  saving,
  saved,
  daily,
  onDaily,
  sortedNewest,
  onNewest,
  onSave,
  onExport,
  exporting,
  exportLabel = "Export full list",
}: {
  query: string;
  intent: SearchIntent;
  sector: string | null;
  place: string | null;
  region: string | null;
  pro: boolean;
  signedIn: boolean;
  canSave: boolean;
  saving: boolean;
  saved: boolean;
  /** Daily emails for this market: on or off, or null when they can't be offered. */
  daily: boolean | null;
  onDaily: () => void;
  sortedNewest: boolean;
  onNewest: () => void;
  onSave: () => void;
  onExport: () => void;
  exporting: boolean;
  /** What the export holds, when that isn't the whole market. */
  exportLabel?: string;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setLoaded(false);
    setSummary(null);
    setAlertOpen(false);
    const sp = new URLSearchParams();
    if (sector) sp.set("sector", sector);
    if (place) sp.set("place", place);
    if (region) sp.set("region", region);
    fetch(`/api/market-summary?${sp.toString()}`)
      .then((r) => r.json())
      .then((d: { summary: Summary | null }) => {
        if (!live) return;
        setSummary(d.summary);
        if (d.summary) {
          growthEvent("market_view", {
            meta: { intent, sector, place: place ?? region, active: d.summary.active, new30: d.summary.new30 },
          });
        }
      })
      .catch(() => {})
      .finally(() => live && setLoaded(true));
    return () => {
      live = false;
    };
    // One summary per market, not per keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const where = place ?? region;
  const title = `${sector ?? "Companies"}${where ? ` · ${where}` : ""}`;
  const upgradeHref = signedIn ? "/app/upgrade" : "/pricing";
  // The free weekly email covers sector + region; only offer scopes it supports.
  const alertSector = ALERT_SECTORS.some((o) => o.value === sector) ? sector ?? "" : "";
  const alertRegion = ALERT_REGIONS.some((o) => o.value === region) ? region ?? "" : "";
  const gated = (ref: string) => () => growthEvent("gated_action", { ref, meta: { intent } });

  return (
    <section className="mkt" aria-label="Prospect list">
      <div className="mkt__eyebrow mono">Prospect list · {SEARCH_INTENT_LABELS[intent]}</div>
      <h2 className="mkt__title">{title}</h2>

      {summary ? (
        <>
          <p className="mkt__stats">
            {summary.about ? "About " : ""}
            <strong>{num(summary.active)}</strong> active {summary.active === 1 ? "company" : "companies"}
            <span className="mkt__sep">·</span>
            <strong>{num(summary.new30)}</strong> formed in the last 30 days
          </p>
          <p className="mkt__note">
            {summary.location ? `Registered office in ${summary.location}` : "Across the UK"}
            {summary.sicCodes ? ` · all ${summary.sicCodes} ${sector} SIC codes` : ""} · live from Companies House
          </p>
        </>
      ) : loaded ? null : (
        <p className="mkt__stats muted">Counting this market on the register…</p>
      )}

      <div className="mkt__actions">
        {!sortedNewest ? (
          <Button variant="secondary" size="sm" iconLeft="clock" onClick={onNewest}>
            Newest first
          </Button>
        ) : null}
        {canSave ? (
          <Button variant="secondary" size="sm" iconLeft="bookmark" onClick={onSave} disabled={saving || saved}>
            {saved ? "Saved" : saving ? "Saving…" : "Save this market"}
          </Button>
        ) : (
          <Button href={upgradeHref} variant="secondary" size="sm" iconLeft="bookmark" onClick={gated("save_market")}>
            Save this market
          </Button>
        )}
        {daily !== null ? (
          <Button variant={daily ? "secondary" : "primary"} size="sm" iconLeft="bell" onClick={onDaily} disabled={saving} aria-pressed={daily}>
            {daily ? "Daily emails on" : "Get new ones daily"}
          </Button>
        ) : (
        <Button
          variant="primary"
          size="sm"
          iconLeft="bell"
          onClick={() => {
            if (!alertOpen) growthEvent("market_alert", { meta: { intent, sector: alertSector, region: alertRegion } });
            setAlertOpen((v) => !v);
          }}
          aria-expanded={alertOpen}
        >
          Get new ones weekly
        </Button>
        )}
        {pro ? (
          <Button variant="secondary" size="sm" iconLeft="download" onClick={onExport} disabled={exporting}>
            {exporting ? "Preparing the list…" : exportLabel}
          </Button>
        ) : (
          <Button href={upgradeHref} variant="secondary" size="sm" iconLeft="download" onClick={gated("export_market")}>
            Export list
          </Button>
        )}
      </div>

      {daily ? (
        <p className="mkt__note">
          New companies in this market are emailed to you each morning, starting with the last 7 days. Nothing new, no email.
        </p>
      ) : null}

      {alertOpen ? (
        <div className="mkt__alert">
          <p className="mkt__note">
            <Icon name="bell" size={13} /> A free weekly email of newly registered {alertSector || "UK"} companies
            {alertRegion ? ` in ${alertRegion}` : ""}. No account needed.
          </p>
          <FreeAlertForm compact sector={alertSector} region={alertRegion} source="search-market" />
        </div>
      ) : null}

      {!pro ? (
        <p className="mkt__note">
          <Link href={upgradeHref}>Analyst</Link> unlocks the full list, daily emails of new companies and CSV export.
        </p>
      ) : null}
    </section>
  );
}
