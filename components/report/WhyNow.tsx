// The top of the Intelligence tab: what has happened, and who to speak to. Same
// facts as page one of the PDF (lib/report-brief.ts).
import { Card, CardHeader, CardBody } from "@/components/ds";
import type { Contactable, Reason } from "@/lib/report-brief";
import { fmtDate } from "@/lib/format";

export function WhyNow({ headline, reasons, people }: { headline: string; reasons: Reason[]; people: Contactable[] }) {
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
      </CardBody>
    </Card>
  );
}
