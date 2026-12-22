import Link from "next/link";
import type { CSSProperties } from "react";
import { Icon, Button, type IconName } from "@/components/ds";
import { SiteFooter } from "@/components/marketing/Footer";
import { RegisterField } from "@/components/marketing/RegisterField";
import { HeroSearch } from "@/components/marketing/HeroSearch";
import { fieldRecords, HomeStats, MonthChart, NewestRows, ReportCard, StackCard } from "@/components/marketing/Home";
import { FitDemo } from "@/components/marketing/FitDemo";
import { FIT_MODELS } from "@/lib/fit-models";
import { getRegisterSnapshot } from "@/lib/register-snapshot";
import { latestMarketEditions } from "@/lib/research/editions";
import { editionFigure } from "@/lib/research/edition-figure";
import { MARKETS } from "@/lib/research/markets";
import { planById, type PlanId } from "@/lib/subscription";
import { USE_CASES } from "@/lib/use-cases";

export const metadata = {
  description:
    "See every new UK company within a day of it joining the register. Filter by trade and town, score them for what you sell, and get new ones by email.",
  alternates: { canonical: "/" },
};

export const revalidate = 3600;

const EXAMPLES: [string, string][] = [
  ["Care companies in Manchester", "/search?q=New+care+companies+in+Manchester"],
  ["AI startups in London", "/search?q=AI+startups+in+London"],
  ["Builders registered this week", "/search?q=Construction+companies+registered+this+week"],
];

const COMPARE: [string, string][] = [
  ["Put together once, then ages", "Updated daily from the register"],
  ["The same names for every buyer", "Scored for what you sell"],
  ["Often no source for each record", "Facts dated and sourced"],
  ["Runs out once you have called it", "New matches sent to you by email"],
  ["Paid for up front, in bulk", "Free to search, monthly if you need more"],
];

const USE_ICONS: Record<string, IconName> = {
  accountants: "file",
  recruiters: "users",
  "marketing-agencies": "globe",
  "sales-teams": "briefcase",
  investors: "trendUp",
  "insurance-brokers": "shield",
};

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
  const widest = Math.max(...markets.map((m) => Math.abs(m.change)), 1);
  const periods = [...new Set(markets.map((m) => m.period))];

  return (
    <main className="site hp" id="main-content" tabIndex={-1}>
      <section className="hp-hero">
        <RegisterField tall records={fieldRecords(snap.newest)} />
        <div className="hp-hero__inner">
          <p className="hp-pill">Updated daily from Companies House</p>
          <h1 className="hp-hero__t">Every new UK company, the day it appears</h1>
          <p className="hp-hero__b">See which new businesses fit what you sell, and get the next ones by email.</p>
          <div className="hp-actions hp-actions--mid">
            <Button href="/sign-in" variant="primary" size="lg">
              Start free
            </Button>
            <Button href="/pricing" variant="secondary" size="lg">
              See pricing
            </Button>
          </div>
          <div className="hp-find">
            <p className="hp-find__l">Search the whole UK register. No account needed.</p>
            <HeroSearch />
            <ul className="hp-find__eg" aria-label="Example searches">
              {EXAMPLES.map(([label, href]) => (
                <li key={href}>
                  <Link href={href}>{label}</Link>
                </li>
              ))}
            </ul>
            <NewestRows newest={snap.newest} />
          </div>
        </div>
      </section>

      <section className="hp-strip" aria-label="The register today">
        <HomeStats data={snap} />
        <div className="hp-src">
          <span>Built on public records</span>
          <Link href="/sources">Companies House</Link>
          <Link href="/sources">Office for National Statistics</Link>
          <Link href="/sources">Nomis labour market data</Link>
        </div>
      </section>

      <section className="hp-sec">
        <div className="hp-head">
          <h2 className="hp-h2">From a new name on the register to a call worth making</h2>
        </div>
        <div className="hp-stack">
          <StackCard
            title="New companies"
            body="Every company formed in the UK, searchable within a day. Describe what you want in plain English, or filter by trade, place and age."
            points={[
              ["calendar", "New registrations every day"],
              ["pin", "By town, city or region"],
              ["filter", "By trade, age and status"],
            ]}
            action={
              <Button href="/search" variant="secondary">
                Search companies
              </Button>
            }
          >
            <MonthChart data={snap} />
          </StackCard>
          <StackCard
            title="A score for what you sell"
            body="A lender and a web agency should not see the same list. Pick a trade to see what its score looks at."
            points={[
              ["check", "Each check shows how much it counts"],
              ["shield", "What can’t be checked is left out, not guessed"],
            ]}
            action={
              <Button href="/product" variant="secondary">
                How scoring works
              </Button>
            }
          >
            <FitDemo models={FIT_MODELS} />
          </StackCard>
          <StackCard
            title="Company reports"
            body="One page instead of a dozen filings. Everything the register knows about a company, dated and sourced."
            points={[
              ["users", "Who runs it and who controls it"],
              ["file", "What it has filed and what is due"],
              ["globe", "Published contact details, on paid plans"],
            ]}
            action={
              <Button href="/search" variant="secondary">
                Look up a company
              </Button>
            }
          >
            <ReportCard company={snap.newest[0]} />
          </StackCard>
        </div>
      </section>

      <section className="hp-sec hp-sec--line">
        <div className="hp-head">
          <h2 className="hp-h2">Search once. The next ones come to you</h2>
          <p className="hp-lede">Save a search as a market and we keep watching it.</p>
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
            <h3 className="flow__t">1. Search</h3>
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
            <h3 className="flow__t">2. Save</h3>
            <p className="flow__b">Keep the search as a market, and we check the register for new matches.</p>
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
            <h3 className="flow__t">3. Get the email</h3>
            <p className="flow__b">New matches arrive each morning on paid plans, and weekly on Free. Open one, check it, make the call.</p>
          </li>
        </ol>
      </section>

      {markets.length >= 3 ? (
        <section className="hp-sec hp-sec--line">
          <div className="hp-head">
            <h2 className="hp-h2">Know which markets are growing, and which are not</h2>
            <p className="hp-lede">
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
                  <td className="mtable__bar" />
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
                    <td className="mtable__bar" aria-hidden="true">
                      <span className={m.change >= 0 ? "is-up" : "is-down"} style={{ "--w": `${(Math.abs(m.change) / widest) * 50}%` } as CSSProperties} />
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

      <section className="hp-sec hp-sec--line">
        <div className="hp-head">
          <h2 className="hp-h2">Reach them before the bought list does</h2>
          <p className="hp-lede">
            A new company chooses its accountant, insurer, bank and web agency in its first few months.
          </p>
        </div>
        <div className="hp-vs">
          <div className="hp-vs__c">
            <h3>A typical bought list</h3>
            <ul>{COMPARE.map(([a]) => <li key={a}><Icon name="x" size={16} />{a}</li>)}</ul>
          </div>
          <div className="hp-vs__c hp-vs__c--us">
            <h3>CompaniesIQ</h3>
            <ul>{COMPARE.map(([, b]) => <li key={b}><Icon name="check" size={16} />{b}</li>)}</ul>
          </div>
        </div>
      </section>

      <section className="hp-sec hp-sec--line">
        <div className="hp-head">
          <h2 className="hp-h2">Built for people who sell to businesses</h2>
        </div>
        <ul className="hp-uses">
          {USE_CASES.map((u) => (
            <li key={u.slug}>
              <Link className="hp-use" href={`/use-cases/${u.slug}`}>
                <span className="hp-ic hp-ic--lg"><Icon name={USE_ICONS[u.slug] ?? "building"} size={22} /></span>
                <h3>{u.cardTitle}</h3>
                <p>{u.cardBody}</p>
                <span className="hp-more">Learn more <Icon name="arrowRight" size={16} /></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="hp-sec hp-sec--line">
        <div className="hp-head">
          <h2 className="hp-h2">Start free. Pay when it brings you work</h2>
        </div>
        <div className="plans">
          {PLANS.map(({ id, line, points }) => {
            const p = planById(id);
            return (
              <div className={"plans__i" + (id === "analyst" ? " plans__i--mid" : "")} key={id}>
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
                <Button href={p.monthly ? "/pricing" : "/sign-in"} variant={id === "analyst" ? "primary" : "secondary"} block>
                  {p.monthly ? `Choose ${p.name}` : "Start free"}
                </Button>
              </div>
            );
          })}
        </div>
        <div className="hp-all">
          <Link href="/pricing">Compare every feature, and Enterprise <Icon name="arrowRight" size={16} /></Link>
        </div>
      </section>

      <section className="cta">
        <div className="cta__inner">
          <h2 className="cta__title">Be the first call they get</h2>
          <p className="cta__sub">Search every UK company free. Upgrade when you want the new ones sent to you each day.</p>
          <div className="cta__actions">
            <Button href="/sign-in" variant="primary" size="lg">
              Start free
            </Button>
            <Button href="/sources" variant="ghost" size="lg">
              Check our sources
            </Button>
          </div>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
