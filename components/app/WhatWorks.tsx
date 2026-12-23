import { Card, CardBody } from "@/components/ds";
import { EACH_WAY, ENOUGH, SILENT_DAYS, type Kind, type Learning, type TraitKind } from "@/lib/outcome-rules";

const GROUPS: { kind: TraitKind; title: string }[] = [
  { kind: "trade", title: "Trade" },
  { kind: "reason", title: "Reason to contact" },
  { kind: "region", title: "Region" },
  { kind: "age", title: "Company age" },
];
const effect = (k: Kind) => (k.points > 0 ? "Moved up" : k.points < 0 ? "Moved down" : "No change");

/** What the customer's own results show, and what they change in the Daily Top 10. */
export function WhatWorks({ results }: { results: Learning | null }) {
  const bad = results ? results.decided - results.good : 0;
  return (
    <Card>
      <CardBody>
        <div className="prospects__head">
          <div>
            <h2 className="prospects__name">What works for you</h2>
            <span className="rsec__note">
              Your own results set the order of your Daily Top 10. They never change a company&apos;s score.
            </span>
          </div>
        </div>
        {!results ? (
          <p className="app-error" role="alert">Your results could not be loaded. Try again shortly.</p>
        ) : (
          <>
            <dl className="stat-line">
              {([["Contacted", results.counts.contacted], ["Replied", results.counts.replied], ["Won", results.counts.won], ["Bad fit", results.counts.bad_fit]] as const).map(([label, n]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{n.toLocaleString("en-GB")}</dd>
                </div>
              ))}
            </dl>
            {!results.kinds ? (
              <p className="muted">
                Nothing has changed yet. Your order starts to adapt after {ENOUGH} leads with a result, including at least {EACH_WAY} that replied or were won and {EACH_WAY} that did not work out. You have {results.good} and {bad} so far. A lead still marked Contacted after {SILENT_DAYS} days counts as not working out.
              </p>
            ) : results.kinds.length ? (
              <>
                <p className="muted">
                  {results.good} of your {results.decided} leads with a result replied or became customers. Kinds of lead with at least three results are compared with that.
                </p>
                <div className="table-scroll">
                  <table className="data-table data-table--still">
                    <thead>
                      <tr>
                        <th>Kind of lead</th>
                        <th className="num">Replied or won</th>
                        <th>In your Daily Top 10</th>
                      </tr>
                    </thead>
                    {GROUPS.map(({ kind, title }) => {
                      const rows = results.kinds!.filter((k) => k.kind === kind);
                      return rows.length ? (
                        <tbody key={kind}>
                          <tr>
                            <th colSpan={3} scope="colgroup">{title}</th>
                          </tr>
                          {rows.map((k) => (
                            <tr key={k.label}>
                              <td>{k.label}</td>
                              <td className="num mono">{k.good} of {k.n}</td>
                              <td>{effect(k)}</td>
                            </tr>
                          ))}
                        </tbody>
                      ) : null;
                    })}
                  </table>
                </div>
              </>
            ) : (
              <p className="muted">You have enough results, but no single trade, reason, region or age has three yet, so nothing has changed.</p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
