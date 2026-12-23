"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button, Card, CardBody, Select } from "@/components/ds";
import { ANYONE, tradeFor, TOWNS, TRADE_OPTIONS, type Count, type TownRow } from "@/lib/territory-rules";

const show = (c: Count | null) => (c ? `${c.about ? "about " : ""}${c.n.toLocaleString("en-GB")}` : "—");
const lower = (s: string) => (/^IT\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const trades = TRADE_OPTIONS.map((t) => ({ value: t.key, label: t.label }));

export function TerritoryScreen({ region, sell, to, rows, missing, children }: { region: string; sell: string; to: string; rows: TownRow[] | null; missing: number; children?: React.ReactNode }) {
  const router = useRouter();
  const [moving, startMove] = useTransition();
  const [counting, setCounting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  const customers = to === ANYONE.key ? ANYONE : tradeFor(to)!;
  const sellers = tradeFor(sell);

  const go = (change: Record<string, string>) => startMove(() => router.push(`/app/territory?${new URLSearchParams({ region, sell, to, ...change })}`));

  async function fill() {
    setCounting(true);
    setError(null);
    try {
      const r = await fetch("/api/territory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ region, sell, to }) });
      if (!r.ok) setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Some towns could not be counted. Try again shortly.");
      startMove(() => router.refresh()); // "Loading…" until the new counts are on the page
    } catch {
      setError("Some towns could not be counted. Check your connection and try again.");
    } finally {
      setCounting(false);
    }
  }
  useEffect(() => {
    if (asked.current || !missing) return;
    asked.current = true;
    void fill();
    // Once for each choice: the page gives this component a new key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const listOf = (town: string) => `/search?${new URLSearchParams({ place: town, region, inc: "12m", ...(customers.codes.length ? { sic: customers.codes.join(","), name: customers.label } : {}) })}`;

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Where to sell</div>
          <h1 className="screen-title">Territory</h1>
        </div>
      </div>
      <p className="muted lead-basis">Compare towns: how many new companies you could sell to, and how many companies there already sell what you sell.</p>

      <div className="territory-pick">
        <label>
          I sell what these do
          <Select options={trades} placeholder="Choose a trade" value={sell} onChange={(e) => go({ sell: e.target.value })} />
        </label>
        <label>
          I sell to new
          <Select options={[{ value: ANYONE.key, label: ANYONE.label }, ...trades]} value={to} onChange={(e) => go({ to: e.target.value })} />
        </label>
        <label>
          Region
          <Select options={Object.keys(TOWNS)} placeholder="Choose a region" value={region} onChange={(e) => go({ region: e.target.value })} />
        </label>
      </div>

      {children}
      {!region || !sellers ? <p className="muted">Choose {!sellers && !region ? "what you sell and a region" : !region ? "a region" : "what you sell"} to compare its towns.</p> : null}
      {counting || moving ? <p className="muted" role="status">{counting ? "Counting companies in each town. This can take up to a minute." : "Loading…"}</p> : null}
      {error ? (
        <div className="client-add__bar">
          <p className="app-error" role="alert">{error}</p>
          <Button variant="secondary" size="sm" onClick={fill} disabled={counting}>Try again</Button>
        </div>
      ) : null}

      {rows && sellers ? (
        <Card>
          <CardBody flush>
            <div className="table-scroll">
              <table className="data-table data-table--full data-table--still">
                <thead>
                  <tr>
                    <th>Town</th>
                    <th className="num">New {lower(customers.label)}, last 12 months</th>
                    <th className="num">{sellers.label} there now</th>
                    <th className="num">New companies for each firm there</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.town}>
                      <td>{r.town}</td>
                      <td className="num mono">{r.fresh?.n ? <Link href={listOf(r.town)}>{show(r.fresh)}</Link> : show(r.fresh)}</td>
                      <td className="num mono">{show(r.sellers)}</td>
                      <td className="num mono">{r.each != null ? r.each.toLocaleString("en-GB", { maximumFractionDigits: r.each < 10 ? 2 : 0 }) : r.fresh && r.sellers ? "None there" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      ) : null}
      {rows ? (
        <p className="muted territory-note">
          Active companies by registered office, counted at most a month ago. A registered office can be an accountant&apos;s or agent&apos;s address, and sole traders are not on the register, so read these as a guide to where to look.
        </p>
      ) : null}
    </div>
  );
}
