import Link from "next/link";
import { Icon, Button } from "@/components/ds";
import { SiteFooter } from "@/components/marketing/Footer";
import { HeroSearch } from "@/components/marketing/HeroSearch";
import { RegisterFigures, RegisterPanel } from "@/components/marketing/Register";
import { FitDemo } from "@/components/marketing/FitDemo";
import { FIT_MODELS } from "@/lib/fit-models";
import { getRegisterSnapshot } from "@/lib/register-snapshot";
import { latestMarketEditions } from "@/lib/research/editions";
import { editionFigure } from "@/lib/research/edition-figure";
import { MARKETS } from "@/lib/research/markets";
import { SITE_DESCRIPTION } from "@/lib/site";
import { planById, type PlanId } from "@/lib/subscription";
import { USE_CASES } from "@/lib/use-cases";

export const metadata = {
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
};

export const revalidate = 3600;

const REPORT: [string, string][] = [
  ["Directors and owners", "Who runs it, who controls it, and since when."],
  ["Accounts", "What it has filed, and when the next set is due."],
  ["Charges", "Loans secured against the company, and who holds them."],
  ["Filing history", "Every document on the register. The complete history is on paid plans."],
  ["Contact details", "The email and phone a company publishes on its own website, with the page they came from. On paid plans."],
];

const PLANS: { id: PlanId; line: string; points: string[] }[] = [
  { id: "free", line: "Search and read", points: ["Search every UK company", "Company profiles with a score", "Weekly email of new companies"] },
  { id: "analyst", line: "Win work from new companies", points: ["Daily emails for 10 saved markets", "Contact details for 250 companies a month", "CSV export and full filing history"] },
  { id: "team", line: "Run it at volume", points: ["Daily emails for 50 saved markets", "Contact details for 2,500 companies a month", "API, Slack and webhook alerts"] },
];

export default async function LandingPage() {
  const [snap, editions] = await Promise.all([
    getRegisterSnapshot(),
    latestMarketEditions(MARKETS.map((m) => m.id), "home").catch(() => []),
  ]);
  const markets = editions
    .flatMap((e) => {
      const r = editionFigure(e.excerpt);
      return r ? [{ ...e, ...r }] : [];
    })
    .sort((a, b) => b.change - a.change);
  const periods = [...new Set(markets.map((m) => m.period))];

  return (
    <main className="site" id="main-content" tabIndex={-1}>
      <section className="lead">
        <div className="lead__top">
          <h1 className="lead__title">Every new UK company, the day it appears.</h1>
          <div className="lead__do">
            <p className="lead__sub">
              CompaniesIQ turns the Companies House register into a live list of businesses worth calling. See which ones
              fit what you sell, and get new matches by email.
            </p>
            <HeroSearch />
            <p className="lead__note">Free to search. No card needed.</p>
          </div>
        </div>
        <RegisterPanel data={snap} />
      </section>

      <section className="strip" aria-label="The register today">
        <RegisterFigures data={snap} />
      </section>

      <section className="section">
        <p className="say">
          A new company chooses its accountant, insurer, bank and web agency in its first few months.{" "}
          <span>By the time it turns up on a bought list, those choices are made. CompaniesIQ shows you the company on day one.</span>
        </p>
      </section>

      <section className="section section--alt">
        <div className="section__head">
          <h2 className="section__title">Tell it what you sell. It scores every company for you.</h2>
          <p className="section__lede">A lender and a web agency should not see the same list. Pick a trade to see what its score looks at.</p>
        </div>
        <FitDemo models={FIT_MODELS} />
      </section>

      <section className="section">
        <div className="section__head">
          <h2 className="section__title">Search once. The next ones come to you.</h2>
        </div>
        <ol className="flow">
          <li className="flow__i">
            <div className="flow__ui" aria-hidden="true">
              <div className="mini mini--search">
                <Icon name="search" size={16} />
                care companies in Manchester
              </div>
              <div className="mini-tags">
                <span>Care providers</span>
                <span>Manchester</span>
                <span>Last 30 days</span>
              </div>
            </div>
            <h3 className="flow__t">Search</h3>
            <p className="flow__b">Describe the companies you want in plain English, or filter by trade, place, age and status.</p>
          </li>
          <li className="flow__i">
            <div className="flow__ui" aria-hidden="true">
              <div className="mini mini--row">
                Care providers, Manchester <span className="mini__on">Daily</span>
              </div>
              <div className="mini mini--row">
                Building trades, Leeds <span className="mini__on">Daily</span>
              </div>
              <div className="mini mini--row">
                Restaurants, Bristol <span className="mini__on">Daily</span>
              </div>
            </div>
            <h3 className="flow__t">Save</h3>
            <p className="flow__b">Keep the search as a market. Analyst holds 10 of them, Team holds 50.</p>
          </li>
          <li className="flow__i">
            <div className="flow__ui" aria-hidden="true">
              <div className="mini mini--mail">
                <span className="mini__from">CompaniesIQ · example</span>
                <strong>New in your markets</strong>
                <span>Care providers, Manchester: 4 new</span>
                <span>Building trades, Leeds: 7 new</span>
                <span>Restaurants, Bristol: 2 new</span>
              </div>
            </div>
            <h3 className="flow__t">Get the email</h3>
            <p className="flow__b">New matches arrive each morning on paid plans, and weekly on Free. Open one, check it, make the call.</p>
          </li>
        </ol>
      </section>

      {markets.length >= 3 ? (
        <section className="section section--alt">
          <div className="section__head">
            <h2 className="section__title">See which markets are filling up.</h2>
            <p className="section__lede">
              New companies registered{periods.length === 1 ? ` in ${periods[0]}` : ""}, and how that compares with a year
              earlier. From our own published counts of the register.
            </p>
          </div>
          <div className="mtable-wrap" tabIndex={0} role="region" aria-label="New companies by market">
            <table className="mtable">
              <thead>
                <tr>
                  <th scope="col">Market</th>
                  <th scope="col" className="mtable__num">New companies</th>
                  <th scope="col" className="mtable__num">On last year</th>
                  <th scope="col"><span className="sr-only">Links</span></th>
                </tr>
              </thead>
              <tbody>
                {markets.map((m) => (
                  <tr key={m.slug}>
                    <th scope="row">
                      <Link href={`/blog/${m.slug}`}>{m.market.name}</Link>
                    </th>
                    <td className="mtable__num">{m.count}</td>
                    <td className={"mtable__num " + (m.change >= 0 ? "is-up" : "is-down")}>
                      {m.change >= 0 ? "+" : "\u2212"}
                      {Math.abs(m.change).toFixed(1)}%
                    </td>
                    <td className="mtable__go">
                      <Link href={m.buildHref} aria-label={`See new ${m.market.noun}`}>
                        See companies <Icon name="arrowRight" size={14} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="section split">
        <div className="section__head">
          <h2 className="section__title">One page, instead of a dozen filings.</h2>
          <p className="section__lede">Open any company and everything the register knows about it is already put together, dated and sourced.</p>
          <div className="hero__actions">
            <Button href="/search" variant="secondary" size="lg">
              Look up a company
            </Button>
          </div>
        </div>
        <dl className="rows">
          {REPORT.map(([t, b]) => (
            <div className="rows__i" key={t}>
              <dt>{t}</dt>
              <dd>{b}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="section split">
        <div className="section__head">
          <h2 className="section__title">Built for people who sell to businesses.</h2>
        </div>
        <ul className="rows rows--links">
          {USE_CASES.map((u) => (
            <li key={u.slug}>
              <Link className="rows__i" href={`/use-cases/${u.slug}`}>
                <h3 className="rows__t">{u.cardTitle}</h3>
                <span className="rows__b">{u.cardBody}</span>
                <span className="rows__go"><Icon name="arrowRight" size={18} /></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="section section--alt">
        <div className="section__head">
          <h2 className="section__title">Start free. Pay when it brings you work.</h2>
        </div>
        <div className="plans">
          {PLANS.map(({ id, line, points }) => {
            const p = planById(id);
            return (
              <div className="plans__i" key={id}>
                <h3 className="plans__n">{p.name}</h3>
                <p className="plans__line">{line}</p>
                <p className="plans__p">
                  £{p.monthly}
                  {p.monthly ? <span>a month per user</span> : null}
                </p>
                <p className="plans__alt">{p.monthly ? `or £${p.annual} a month, billed once a year` : "No card needed"}</p>
                <ul className="plans__l">
                  {points.map((x) => (
                    <li key={x}>
                      <Icon name="check" size={16} color="var(--accent)" />
                      {x}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        <div className="hero__actions">
          <Button href="/pricing" variant="secondary" size="lg" iconRight="arrowRight">
            Compare all plans
          </Button>
        </div>
      </section>

      <section className="cta ciq-dark">
        <div className="cta__inner">
          <h2 className="cta__title">Be the first call they get.</h2>
          <p className="cta__sub">Search every UK company free. Upgrade when you want the new ones sent to you.</p>
          <div className="cta__actions">
            <Button href="/sign-in" variant="primary" size="lg" iconRight="arrowRight">
              Start free
            </Button>
            <Button href="/pricing" variant="ghost" size="lg">
              See pricing
            </Button>
          </div>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
