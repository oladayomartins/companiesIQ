"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BulkAddToProspect } from "@/components/app/BulkAddToProspect";
import { Button, Card, CardBody, Icon } from "@/components/ds";
import { downloadCSV, toCSV } from "@/lib/csv";
import { fmtDate } from "@/lib/format";
import { FEWEST_CLIENTS } from "@/lib/lookalike-rules";
import type { LookalikeList } from "@/lib/lookalikes";

const PAGE = 50;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export function LookalikesScreen({ clients, list }: { clients: number; list: LookalikeList | null }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [pasting, setPasting] = useState(clients < FEWEST_CLIENTS && !list);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const companies = list?.companies ?? [];
  const chosen = picked.size ? companies.filter((c) => picked.has(c.number)) : companies;

  async function make(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/lookalikes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) return setError(d.error ?? "The list could not be made. Try again shortly.");
      setPicked(new Set());
      setPasting(false);
      router.refresh();
    } catch {
      setError("The list could not be made. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  const toggle = (n: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(n)) next.add(n);
      return next;
    });
  const exportCsv = () =>
    downloadCSV(
      "similar-to-your-clients.csv",
      toCSV(
        ["Company name", "Company number", "Trade", "Town", "Region", "Formed", "How it matches"],
        chosen.map((c) => [c.name, c.number, c.trade, c.town, c.region, c.formed, c.why.join("; ")])
      )
    );

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">New leads</div>
          <h1 className="screen-title">Similar to your clients</h1>
        </div>
      </div>
      <p className="muted lead-basis">
        We look at the trades, areas and ages your clients share, then list active companies that match. Your clients are the companies you marked as clients on your <Link href="/app/watchlists">watchlist</Link> and the leads you marked Won: {count(clients, "company", "companies")} now.
      </p>

      <div className="client-add lookalike-make">
        {pasting ? (
          <form onSubmit={make}>
            <label>
              Paste your clients&apos; company numbers, one on each line. They are used for this list only and not added to your watchlist.
              <textarea className="text-area" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"01234567\nSC123456"} />
            </label>
            <div className="client-add__bar">
              <Button variant="primary" size="sm" type="submit" disabled={busy || (!text.trim() && clients < FEWEST_CLIENTS)}>
                {busy ? "Comparing your clients…" : "Find similar companies"}
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => setPasting(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="client-add__bar">
            <Button variant={list ? "secondary" : "primary"} size="sm" onClick={() => make()} disabled={busy || clients < FEWEST_CLIENTS}>
              {busy ? "Comparing your clients…" : list ? "Make a new list" : "Find similar companies"}
            </Button>
            <Button variant="ghost" size="sm" iconLeft="plus" onClick={() => setPasting(true)} disabled={busy}>
              Paste more clients
            </Button>
          </div>
        )}
        {clients < FEWEST_CLIENTS && !pasting ? <p className="muted">At least {FEWEST_CLIENTS} clients are needed.</p> : null}
        {busy ? <p className="muted" role="status">This can take up to a minute.</p> : null}
        {error ? <p className="app-error" role="alert">{error}</p> : null}
      </div>

      {list ? (
        <Card>
          <CardBody>
            <div className="prospects__head">
              <div>
                <h2 className="prospects__name">{count(companies.length, "similar company", "similar companies")}</h2>
                <span className="rsec__note">
                  Made {fmtDate(list.madeAt)} from {list.basis.clients} {list.basis.total > list.basis.clients ? `of your ${list.basis.total} clients` : "clients"}. Most common: {list.basis.trades.map((t) => `${t.label} (${t.n})`).join(", ")}
                  {list.basis.areas.length ? `; postcode areas ${list.basis.areas.slice(0, 3).map((a) => `${a.area} (${a.n})`).join(", ")}` : ""}. Best matches first.
                </span>
              </div>
              {companies.length ? (
                <div className="prospects__actions">
                  <Button variant="secondary" size="sm" iconLeft="download" onClick={exportCsv}>
                    Export {chosen.length} to CSV
                  </Button>
                  <BulkAddToProspect companies={chosen} onDone={() => { setPicked(new Set()); router.refresh(); }} />
                </div>
              ) : null}
            </div>
            {companies.length ? (
              <>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th className="chk-col" aria-label="Select" />
                        <th>Company</th>
                        <th>How it matches</th>
                        <th>Town</th>
                        <th>Formed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {companies.slice(0, shown).map((c) => (
                        <tr key={c.number} className={picked.has(c.number) ? "is-selected" : ""} onClick={() => router.push(`/company/${c.number}`)}>
                          <td className="chk-col" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" checked={picked.has(c.number)} onChange={() => toggle(c.number)} aria-label={`Select ${c.name}`} />
                          </td>
                          <td>
                            <Link className="cell-co__name" href={`/company/${c.number}`} onClick={(e) => e.stopPropagation()}>{c.name}</Link>
                            <div className="muted">{c.trade}</div>
                          </td>
                          <td>{c.why.join(" · ")}</td>
                          <td className="muted">{c.town ?? "—"}</td>
                          <td className="mono">{c.formed ? fmtDate(c.formed) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {companies.length > shown ? (
                  <Button variant="secondary" size="sm" onClick={() => setShown(shown + PAGE)}>
                    Show {Math.min(PAGE, companies.length - shown)} more
                  </Button>
                ) : null}
              </>
            ) : (
              <div className="prospects__empty">
                <Icon name="users" size={28} />
                <p>No new companies match. You may already have saved them all.</p>
              </div>
            )}
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
