"use client";
// Settings → Team. The account holder adds seats and people; a teammate sees
// whose team they are on and can leave it.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Input } from "@/components/ds";
import { fmtDate } from "@/lib/format";
import { toast } from "@/lib/toast";
import { MAX_SEATS } from "@/lib/team-rules";
import type { TeamOwnerView, TeamView } from "@/lib/team";

type Reply = { error?: string } & Record<string, unknown>;

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: Reply }> {
  try {
    const r = await fetch(url, {
      method,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    return { ok: r.ok, data: (await r.json().catch(() => ({}))) as Reply };
  } catch {
    return { ok: false, data: {} };
  }
}
const FAILED = "That didn't work. Please try again.";
const money = (n: number) => `£${n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const count = (n: number) => `${n} ${n === 1 ? "seat" : "seats"}`;

export function TeamSection({ team }: { team: NonNullable<TeamView> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function leave() {
    if (!confirm("Leave this team? You lose its plan straight away. Your own lists and saved markets stay in your account.")) return;
    setBusy(true);
    const r = await call("/api/team/members", "DELETE");
    if (r.ok) router.refresh();
    else toast(r.data.error ?? FAILED, { tone: "error" });
    setBusy(false);
  }

  return (
    <section className="set-section">
      <div className="set-section__head">
        <h2 className="set-section__title">Team</h2>
        <p className="set-section__sub">
          {team.role === "owner"
            ? "Everyone has their own sign-in, lists, alerts and monthly allowances. You pay one bill."
            : team.plan
              ? `Your plan is paid for by ${team.ownerEmail ?? "your team"}.`
              : `You're on ${team.ownerEmail ?? "a"}${team.ownerEmail ? "'s" : ""} team, but it has no paid seat for you at the moment. Ask them to add one.`}
        </p>
      </div>
      <div className="set-section__body">
        {team.role === "owner" ? (
          <Owner team={team} />
        ) : (
          <div className="set-actions">
            <Button variant="secondary" onClick={leave} disabled={busy}>
              Leave team
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

interface Quote {
  from: number;
  seats: number;
  dueNow: number;
  prorationDate: number;
  price: number | null;
  interval: "month" | "year";
  periodEnd: string | null;
}

function Owner({ team }: { team: TeamOwnerView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string; emailed: boolean } | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const [seatError, setSeatError] = useState<string | null>(null);
  const free = Math.max(0, team.seats - team.used);

  async function invite(address: string) {
    setBusy(true);
    setError(null);
    const r = await call("/api/team/invites", "POST", { email: address });
    if (r.ok) {
      setLink({ email: r.data.email as string, url: r.data.link as string, emailed: r.data.emailed as boolean });
      setEmail("");
      router.refresh();
    } else setError(r.data.error ?? FAILED);
    setBusy(false);
  }

  async function remove(url: string, question: string) {
    if (!confirm(question)) return;
    setBusy(true);
    const r = await call(url, "DELETE");
    if (r.ok) {
      setLink(null);
      router.refresh();
    } else toast(r.data.error ?? FAILED, { tone: "error" });
    setBusy(false);
  }

  async function price(seats: number) {
    setSeatError(null);
    setPayUrl(null);
    if (seats === team.seats) return setQuote(null); // back where they started
    setBusy(true);
    const r = await call("/api/team/seats", "POST", { seats });
    if (r.ok) setQuote(r.data as unknown as Quote);
    else {
      setQuote(null);
      setSeatError(r.data.error ?? FAILED);
    }
    setBusy(false);
  }

  async function confirmSeats(q: Quote) {
    setBusy(true);
    const r = await call("/api/team/seats", "POST", { seats: q.seats, from: q.from, prorationDate: q.prorationDate });
    setQuote(null);
    if (!r.ok) setSeatError(r.data.error ?? "We couldn't confirm the change. Check your billing history before trying again.");
    else if (r.data.pending) {
      setSeatError("Your bank needs you to approve this payment, or the card was declined. The seat is added once it's paid.");
      setPayUrl((r.data.payUrl as string | null) ?? null);
    } else {
      toast(`You now have ${count(q.seats)}`);
      router.refresh();
    }
    setBusy(false);
  }

  const adding = quote ? quote.seats > quote.from : false;

  return (
    <>
      <div className="set-billing__row">
        <div>
          <div className="set-field__label">Seats</div>
          <div className="set-billing__plan">
            <strong>
              {team.used} of {team.seats} in use
            </strong>
          </div>
        </div>
        {team.selfServe ? (
          <div className="set-actions">
            <Button variant="ghost" onClick={() => price((quote?.seats ?? team.seats) - 1)} disabled={busy || (quote?.seats ?? team.seats) <= Math.max(1, team.used)}>
              Remove a seat
            </Button>
            <Button variant="secondary" onClick={() => price((quote?.seats ?? team.seats) + 1)} disabled={busy || (quote?.seats ?? team.seats) >= MAX_SEATS}>
              Add a seat
            </Button>
          </div>
        ) : (
          <span className="set-field__hint">
            To change seats, email <a href="mailto:sales@companiesiq.co.uk">sales@companiesiq.co.uk</a>
          </span>
        )}
      </div>

      {quote && quote.seats !== quote.from ? (
        <div className="team-quote" role="status">
          <p>
            <strong>
              {count(quote.from)} → {count(quote.seats)}.
            </strong>{" "}
            {adding
              ? `You pay ${money(quote.dueNow)} now for the rest of this ${quote.interval}.`
              : `The seat goes now, with no refund for the rest of this ${quote.interval}.`}
            {quote.price != null ? ` From ${quote.periodEnd ? fmtDate(quote.periodEnd) : "your next bill"} your plan is ${money(quote.price)} a ${quote.interval}, before any discount or tax.` : ""}
          </p>
          <div className="set-actions">
            <Button variant="primary" onClick={() => confirmSeats(quote)} disabled={busy}>
              {busy ? "One moment…" : adding ? (quote.dueNow > 0 ? `Pay ${money(quote.dueNow)} and add` : "Add seats") : "Remove"}
            </Button>
            <Button variant="ghost" onClick={() => setQuote(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {seatError ? (
        <p className="team-error" role="alert">
          {seatError}{" "}
          {payUrl ? (
            <a href={payUrl} target="_blank" rel="noreferrer">
              Finish the payment
            </a>
          ) : null}
        </p>
      ) : null}

      <div className="apikeys__list team-list">
        <div className="apikeys__row">
          <div className="apikeys__name">You</div>
          <Badge tone="neutral">Account holder</Badge>
        </div>
        {team.members.map((m) => (
          <div className="apikeys__row" key={m.id}>
            <div className="team-who">
              <div className="apikeys__name">{m.email}</div>
              <div className="apikeys__meta">{m.seated ? `Joined ${fmtDate(m.joinedAt)}` : "No seat: add one to give them access"}</div>
            </div>
            <Button variant="ghost" aria-label={`Remove ${m.email}`} disabled={busy} onClick={() => remove(`/api/team/members?id=${encodeURIComponent(m.id)}`, `Remove ${m.email}? They lose access to your plan straight away.`)}>
              Remove
            </Button>
          </div>
        ))}
        {team.invites.map((i) => (
          <div className="apikeys__row" key={i.id}>
            <div className="team-who">
              <div className="apikeys__name">{i.email}</div>
              <div className="apikeys__meta">{i.expired ? "Invitation expired" : "Invited, not joined yet"}</div>
            </div>
            <div className="set-actions">
              <Button variant="ghost" aria-label={`Send ${i.email} a new invitation`} disabled={busy} onClick={() => invite(i.email)}>
                Resend
              </Button>
              <Button variant="ghost" aria-label={`Withdraw the invitation to ${i.email}`} disabled={busy} onClick={() => remove(`/api/team/invites?id=${encodeURIComponent(i.id)}`, `Withdraw the invitation to ${i.email}?`)}>
                Withdraw
              </Button>
            </div>
          </div>
        ))}
      </div>

      {link ? (
        <div className="team-quote" role="status">
          <p>
            {link.emailed ? `Invitation sent to ${link.email}.` : `The email to ${link.email} didn't send. Give them this link instead.`} The link works only for that address.
          </p>
          <div className="set-actions">
            <Button
              variant="secondary"
              onClick={() =>
                navigator.clipboard.writeText(link.url).then(
                  () => toast("Link copied", { tone: "info" }),
                  () => toast("Couldn't copy the link", { tone: "error" })
                )
              }
            >
              Copy link
            </Button>
          </div>
        </div>
      ) : null}

      {free > 0 ? (
        <form
          className="team-invite"
          onSubmit={(e) => {
            e.preventDefault();
            void invite(email);
          }}
        >
          <Input label="Invite a teammate" type="email" placeholder="name@company.co.uk" value={email} onChange={(e) => setEmail(e.target.value)} required error={error ?? undefined} />
          <Button variant="primary" type="submit" disabled={busy}>
            {busy ? "One moment…" : "Send invitation"}
          </Button>
        </form>
      ) : (
        <>
          <p className="set-field__hint">All your seats are in use. {team.selfServe ? "Add a seat to invite someone." : ""}</p>
          {error ? (
            <p className="team-error" role="alert">
              {error}
            </p>
          ) : null}
        </>
      )}
    </>
  );
}
