import Link from "next/link";
import { Badge, Button, Card, CardBody, Select } from "@/components/ds";
import { ErrorState } from "@/components/app/ErrorState";
import { ProGate } from "@/components/app/ProGate";
import { hasProAccess } from "@/lib/access";
import { dateText, valueText } from "@/lib/contracts/display";
import { PAGE_SIZE, PERIODS, VALUES, pageHref, readFilters } from "@/lib/contracts/filters";
import { listContractWins } from "@/lib/contracts/read";
import { SOURCE_NAME } from "@/lib/contracts/types";
import { fmtDate, fmtNumber } from "@/lib/format";
import { ALL_REGIONS } from "@/lib/geography";
import { ALL_SECTORS } from "@/lib/sic";
import { getCurrentUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contract wins · CompaniesIQ" };

const PERIOD_LABEL: Record<number, string> = { 30: "Last 30 days", 90: "Last 90 days", 180: "Last 6 months", 365: "Last 12 months" };
const VALUE_LABEL: Record<number, string> = { 25_000: "£25,000 or more", 100_000: "£100,000 or more", 1_000_000: "£1 million or more" };

export default async function ContractWinsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await hasProAccess(await getCurrentUser()))) {
    return (
      <ProGate
        shape="table"
        icon="briefcase"
        title="Contract wins"
        features={[
          "UK companies that recently won public contracts",
          "Filter by sector, region, value and award date",
          "Buyer, value and a link to the official notice",
        ]}
      />
    );
  }

  const f = readFilters(await searchParams);
  const list = await listContractWins(f);
  const pages = list ? Math.ceil(list.total / PAGE_SIZE) : 0;

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Public contracts · UK</div>
          <h1 className="screen-title">Recently won a public contract</h1>
        </div>
        {list?.covers ? (
          <Badge tone="neutral">
            Notices from {fmtDate(list.covers.from)} to {fmtDate(list.covers.to)}
          </Badge>
        ) : null}
      </div>

      {/* A plain GET form: works without JavaScript, and the address can be shared. */}
      <form className="contract-filters" action="/app/contracts" method="get" key={pageHref(f, 1)}>
        <label>
          Won in
          <Select name="days" defaultValue={String(f.days)} options={PERIODS.map((d) => ({ value: String(d), label: PERIOD_LABEL[d] }))} />
        </label>
        <label>
          Sector
          <Select name="sector" defaultValue={f.sector ?? ""} options={[{ value: "", label: "All sectors" }, ...ALL_SECTORS]} />
        </label>
        <label>
          Region
          <Select name="region" defaultValue={f.region ?? ""} options={[{ value: "", label: "All regions" }, ...ALL_REGIONS]} />
        </label>
        <label>
          Contract value
          <Select name="min" defaultValue={f.min ? String(f.min) : ""} options={[{ value: "", label: "Any value" }, ...VALUES.map((v) => ({ value: String(v), label: VALUE_LABEL[v] }))]} />
        </label>
        <label className="contract-filters__check">
          <input type="checkbox" name="smaller" value="1" defaultChecked={f.smaller} />
          Small and medium firms only
        </label>
        <Button type="submit" variant="primary">
          Apply
        </Button>
      </form>

      {!list ? (
        <ErrorState
          inline
          title="Contract wins didn't load"
          body="Something went wrong on our side. Please try again in a few minutes."
          actions={
            <Button href={pageHref(f, f.page)} variant="primary" iconRight="arrowRight">
              Try again
            </Button>
          }
        />
      ) : (
        <>
          <p className="contract-count" role="status">
            {fmtNumber(list.total)} contract {list.total === 1 ? "win" : "wins"}
            {f.min ? ". Contracts with more than one winner are left out when you filter by value." : ""}
          </p>
          <Card variant="flat">
            <CardBody flush>
              <div className="table-scroll" tabIndex={0} role="region" aria-label="Contract wins">
                <table className="data-table data-table--full contract-table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Contract</th>
                      <th className="num">Value</th>
                      <th>Awarded</th>
                      <th>Notice</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.wins.length ? (
                      list.wins.map((w) => {
                        const [value, date] = [valueText(w), dateText(w)];
                        return (
                          <tr key={w.id}>
                            <td>
                              <Link href={`/company/${w.company_number}`} className="cell-co__name" prefetch={false}>
                                {w.company_name}
                              </Link>
                              <div className="contract-sub">{[w.category, w.region].filter(Boolean).join(" · ") || w.company_number}</div>
                            </td>
                            <td>
                              {w.title}
                              <div className="contract-sub">{w.buyer}</div>
                            </td>
                            <td className="num">
                              <span className="mono">{value.main}</span>
                              {value.note ? <div className="contract-sub">{value.note}</div> : null}
                            </td>
                            <td>
                              {date.main}
                              <div className="contract-sub">{date.note}</div>
                            </td>
                            <td>
                              <a href={w.notice_url} target="_blank" rel="noopener noreferrer" aria-label={`Official notice for ${w.company_name} on ${SOURCE_NAME[w.source]}`}>
                                {SOURCE_NAME[w.source]}
                              </a>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr className="empty-row">
                        <td colSpan={5}>No contract wins match. Try a longer period or fewer filters.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>
          {pages > 1 ? (
            <nav className="contract-pages" aria-label="Pages">
              {f.page > 1 ? (
                <Button href={pageHref(f, f.page - 1)} variant="secondary" size="sm">
                  Previous
                </Button>
              ) : null}
              <span>
                Page {fmtNumber(f.page)} of {fmtNumber(pages)}
              </span>
              {f.page < pages ? (
                <Button href={pageHref(f, f.page + 1)} variant="secondary" size="sm">
                  Next
                </Button>
              ) : null}
            </nav>
          ) : null}
        </>
      )}

      <p className="report__disclaimer">
        Source · Find a Tender and Contracts Finder, Open Government Licence v3.0. Companies are matched by company number,
        or by the same name and postcode at Companies House; winners we can&rsquo;t match safely are left out. Firm size is as
        stated by the buyer. We are adding older notices a few days at a time, so longer periods may be incomplete. Many awards are published weeks after they are made.
      </p>
    </div>
  );
}
