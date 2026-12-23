"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Card, CardBody, Button, Badge, Icon, CompanyAvatar } from "@/components/ds";
import { fmtDate } from "@/lib/format";
import { toast } from "@/lib/toast";
import type { WatchedCompany } from "@/lib/watchlist";

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export function WatchlistsScreen({ companies }: { companies: WatchedCompany[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const clients = companies.filter((c) => c.isClient).sort((a, b) => Number(b.warnings.length > 0) - Number(a.warnings.length > 0));
  const others = companies.filter((c) => !c.isClient);
  const warned = clients.filter((c) => c.warnings.length).length;

  async function change(number: string, request: () => Promise<Response>, done: string) {
    setBusy(number);
    try {
      const r = await request().catch(() => null);
      if (!r?.ok) {
        toast("That could not be saved. Try again.", { tone: "error" });
        return;
      }
      toast(done, { tone: "info" });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }
  const unwatch = (n: string) => change(n, () => fetch(`/api/watch?number=${encodeURIComponent(n)}`, { method: "DELETE" }), "Removed from watchlist");
  const setClient = (n: string, client: boolean) =>
    change(n, () => fetch("/api/watch", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyNumber: n, client }) }), client ? "Marked as your client" : "No longer marked as your client");

  const table = (rows: WatchedCompany[], isClients: boolean) => (
    <Card variant="flat">
      <CardBody flush>
        <div className="table-scroll">
          <table className="data-table data-table--full">
            <thead>
              <tr>
                <th>Company</th>
                {isClients ? <th>Warning signs</th> : <><th>Sector</th><th>Region</th></>}
                <th>Watched</th>
                <th />
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.number} onClick={() => router.push(`/company/${c.number}`)}>
                  <td>
                    <div className="cell-co">
                      <CompanyAvatar name={c.name ?? c.number} size="sm" />
                      <div>
                        <div className="cell-co__name">{c.name ?? c.number}</div>
                        <div className="cell-co__no mono">{c.number}</div>
                      </div>
                    </div>
                  </td>
                  {isClients ? (
                    <td>
                      {c.warnings.length ? (
                        <ul className="watch-warnings">
                          {c.warnings.map((w) => (
                            <li key={w.id}>
                              <Icon name="alert" size={14} /> {w.text.replace(/^./, (x) => x.toUpperCase())}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="muted">{c.checkedOn ? `None found on ${fmtDate(c.checkedOn)}` : "Waiting for its first daily check"}</span>
                      )}
                    </td>
                  ) : (
                    <>
                      <td className="muted">{c.sector ?? "—"}</td>
                      <td className="muted">{c.region ?? "—"}</td>
                    </>
                  )}
                  <td className="mono">{c.addedAt ? fmtDate(c.addedAt) : "—"}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <Button variant="ghost" size="sm" disabled={busy === c.number} onClick={() => setClient(c.number, !isClients)}>
                      {isClients ? "Not a client" : "Mark as client"}
                    </Button>
                  </td>
                  <td className="num" onClick={(e) => e.stopPropagation()}>
                    <button className="prospect-row__rm" onClick={() => unwatch(c.number)} disabled={busy === c.number} aria-label={`Stop watching ${c.name ?? c.number}`}>
                      <Icon name="x" size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Saved companies</div>
          <h1 className="screen-title">Watchlist</h1>
        </div>
        {companies.length ? (
          <Badge tone="neutral" dot>
            {companies.length} watched
          </Badge>
        ) : null}
      </div>

      <p className="muted" style={{ marginBottom: 16 }}>
        We check these companies once a day and email you when something new is filed: directors, charges, accounts, address, ownership or status.
      </p>

      <section className="watch-group">
        <h2>Your clients</h2>
        <p className="muted" style={{ marginBottom: 12 }}>
          {clients.length
            ? warned
              ? `${warned} of your ${plural(clients.length, "client")} ${warned === 1 ? "shows" : "show"} a warning sign.`
              : clients.every((c) => c.checkedOn)
                ? `No warning signs found at your ${plural(clients.length, "client")}.`
                : "New clients are checked for warning signs in the next daily run."
            : "Add the companies you already work for. We email you if one gets a strike-off notice, enters insolvency, closes, or is late filing."}
        </p>
        {clients.length ? table(clients, true) : null}
        {adding ? (
          <AddClients onDone={() => setAdding(false)} />
        ) : (
          <div style={{ marginTop: 14 }}>
            <Button variant={clients.length ? "secondary" : "primary"} size="sm" iconLeft="plus" onClick={() => setAdding(true)}>
              Add clients
            </Button>
          </div>
        )}
      </section>

      {others.length ? (
        <section className="watch-group">
          <h2>Other companies you watch</h2>
          {table(others, false)}
        </section>
      ) : !companies.length ? (
        <Card variant="flat">
          <CardBody>
            <div className="prospects__empty">
              <Icon name="bookmark" size={28} />
              <p>To watch any other company, open its report and press &ldquo;Watch&rdquo;.</p>
              <Button href="/app/companies" variant="secondary" size="sm" iconRight="arrowRight">
                Find companies
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

interface Added {
  added: number;
  marked: number;
  noRoom: number;
  unread: string[];
  unreadCount: number;
}

function AddClients({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Added | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await fetch("/api/watch/clients", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const d = (await r.json().catch(() => ({}))) as Partial<Added> & { error?: string };
      if (!r.ok) {
        setError(d.error ?? "Your clients could not be saved. Try again.");
        return;
      }
      router.refresh();
      if (d.noRoom || d.unreadCount) {
        setResult(d as Added);
        return;
      }
      toast(`${plural(d.added! + d.marked!, "client")} saved`);
      onDone();
    } catch {
      setError("Your clients could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="client-add" onSubmit={submit}>
      <label>
        Paste your clients&apos; company numbers, one on each line. You can paste rows from a spreadsheet; other words are ignored.
        <textarea className="text-area" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"01234567\nSC123456"} />
      </label>
      {error ? <p className="app-error" role="alert">{error}</p> : null}
      {result ? (
        <div role="status" className="muted">
          <p>{plural(result.added + result.marked, "client")} saved.</p>
          {result.noRoom ? <p>{plural(result.noRoom, "client")} did not fit: your plan&apos;s watchlist is full.</p> : null}
          {result.unreadCount ? (
            <p>
              No company number found on {plural(result.unreadCount, "line")}: {result.unread.join("; ")}
              {result.unreadCount > result.unread.length ? "…" : ""}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="client-add__bar">
        <Button variant="primary" size="sm" type="submit" disabled={busy || !text.trim()}>
          {busy ? "Saving…" : "Save clients"}
        </Button>
        <Button variant="ghost" size="sm" type="button" onClick={onDone}>
          Close
        </Button>
      </div>
    </form>
  );
}
