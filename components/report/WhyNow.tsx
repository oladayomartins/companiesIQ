// The top of the Intelligence tab: what has happened, and who to speak to. Same
// facts as page one of the PDF (lib/report-brief.ts).
import { Card, CardHeader, CardBody } from "@/components/ds";
import { TradingBadge } from "@/components/app/TradingBadge";
import type { Contactable, Reason, TradingCheck } from "@/lib/report-brief";
import { triggerFor } from "@/lib/triggers";
import { fmtDate } from "@/lib/format";

export function WhyNow({ headline, reasons, people, trading }: { headline: string; reasons: Reason[]; people: Contactable[]; trading: TradingCheck }) {
  return (
    <Card>
      <CardHeader title="Why now" />
      <CardBody>
        <p className="whynow__lead">{headline}</p>
        <div className="whynow">
          {reasons.length ? (
            <ul className="whynow__list">
              {reasons.slice(0, 3).map((r) => (
                <li key={r.id}>
                  <span className="whynow__date mono">{r.date ? fmtDate(r.date) : "Current"}</span>
                  <span>
                    <strong>{r.title}</strong>
                    <span>{r.detail}</span>
                    {triggerFor(r.id) ? <span className="whynow__suits">{triggerFor(r.id)!.name}: suits {triggerFor(r.id)!.suits}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {people[0] ? (
            <div className="whynow__who">
              <span className="whynow__label">Who to contact</span>
              {people.slice(0, 2).map((p) => (
                <p key={p.name}>
                  <strong>{p.name}</strong>
                  <span>
                    {p.role}. {p.why}.
                  </span>
                </p>
              ))}
            </div>
          ) : null}
        </div>
        <details className="whynow__trading">
          <summary>
            <span className="whynow__label">Is it trading?</span> <TradingBadge label={trading.label} />
            <span className="whynow__see">See the evidence</span>
          </summary>
          <p>{trading.summary}</p>
          <div className="whynow__evidence">
            {([["Points to yes", trading.for], ["Points to no", trading.against]] as const).map(([title, rows]) =>
              rows.length ? (
                <div key={title}>
                  <strong>{title}</strong>
                  <ul>
                    {rows.map((e) => (
                      <li key={e.text}>
                        {e.text} <span className="muted">({e.source})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null
            )}
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
