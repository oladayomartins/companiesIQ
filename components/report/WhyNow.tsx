// The top of the Intelligence tab: what has happened, and who to speak to. Same
// facts as page one of the PDF (lib/report-brief.ts). Without a paid plan the
// reasons stay and the names go.
import Link from "next/link";
import { Card, CardHeader, CardBody } from "@/components/ds";
import type { Contactable, Reason } from "@/lib/report-brief";
import { fmtDate } from "@/lib/format";

export function WhyNow({ headline, reasons, people, named, plansHref }: { headline: string; reasons: Reason[]; people: Contactable[]; /** On a paid plan. */ named: boolean; plansHref: string }) {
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
                    <span>{named ? r.detail : r.unnamed ?? r.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {people[0] ? (
            <div className="whynow__who">
              <span className="whynow__label">Who to contact</span>
              {named ? people.slice(0, 2).map((p) => (
                <p key={p.name}>
                  <strong>{p.name}</strong>
                  <span>
                    {p.role}. {p.why}.
                  </span>
                </p>
              )) : (
                <p>
                  <span>Paid plans pick out who to speak to, and why.</span> <Link href={plansHref}>See plans</Link>
                </p>
              )}
            </div>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}
