import { Card, CardBody, CardHeader } from "@/components/ds";
import { dateText, valueText } from "@/lib/contracts/display";
import { SOURCE_NAME, type ContractWin } from "@/lib/contracts/types";

/** The company's latest public contract wins. Rendered only when there are some:
 *  most companies have none, and saying so would tell the reader nothing. */
export function ContractWinsCard({ wins }: { wins: ContractWin[] }) {
  return (
    <Card className="fin-card">
      <CardHeader subtitle="Official award notices" title="Public contracts won" />
      <CardBody>
        <ul className="contract-list">
          {wins.map((w) => {
            const [value, date] = [valueText(w), dateText(w)];
            return (
              <li key={w.id}>
                <a href={w.notice_url} target="_blank" rel="noopener noreferrer">
                  {w.title}
                </a>
                <div className="contract-sub">
                  {w.buyer} · {w.value_gbp == null ? "value not given" : value.main}
                  {value.note ? ` (${value.note})` : ""}
                </div>
                <div className="contract-sub">
                  {w.award_date ? `Awarded ${date.main}, ${date.note}` : `Published ${date.main}, award date not given`}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="fin-src mono">
          From {[...new Set(wins.map((w) => SOURCE_NAME[w.source]))].join(" and ")}, Open Government Licence v3.0. Matched to this
          company by number, or by name and postcode. Older wins may be missing.
        </p>
      </CardBody>
    </Card>
  );
}
