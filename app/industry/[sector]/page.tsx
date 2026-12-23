// PUBLIC industry intelligence — an indexable SEO landing page per sector.
// Same ONS/Nomis/Companies House engine as the gated app, presented for cold
// search traffic, linking out to individual /company reports and /market pages.
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Card, CardHeader, CardBody, Stat, Badge, CompanyAvatar } from "@/components/ds";
import { FactualTags } from "@/components/app/Tags";
import { SECTOR_STATS } from "@/lib/ons";
import { regionBreakdown } from "@/lib/analytics";
import { explore } from "@/lib/data";
import { isoDaysAgo } from "@/lib/companies-house";
import { fmtNumber, fmtDelta, fmtDate } from "@/lib/format";
import { slugify } from "@/lib/slug";
import { isPrioritySector, priorityCitiesFor } from "@/lib/sector-city";
import { PublicShell, PublicCta } from "@/components/public/PublicShell";
import { QuarterBars } from "@/components/public/QuarterBars";
import { getSectorFormationTrend, newRegistrations, coverageText } from "@/lib/sector-trend";
import { RelatedGuides } from "@/components/RelatedGuides";
import { guidesForSector } from "@/lib/guides";
import { Breadcrumbs, DatasetLd } from "@/components/public/Breadcrumbs";
import { NOT_LOADED, readOrRetry } from "@/lib/page-retry";
import { SITE_URL } from "@/lib/site";
import { marketsForSector } from "@/lib/research/markets";
import { latestMarketEditions } from "@/lib/research/editions";
import { MarketReports } from "@/components/public/MarketReports";

export const revalidate = 3600;

export function generateStaticParams() {
  return Object.values(SECTOR_STATS).map((s) => ({ sector: slugify(s.sector) }));
}

function statForSlug(slug: string) {
  return Object.values(SECTOR_STATS).find((s) => slugify(s.sector) === slug) ?? null;
}

export async function generateMetadata({ params }: { params: Promise<{ sector: string }> }): Promise<Metadata> {
  const { sector } = await params;
  const stat = statForSlug(sector);
  if (!stat) return { title: "Industry" };
  // Same cached trend the page renders from — no extra Companies House calls.
  const nr = newRegistrations(await getSectorFormationTrend(stat.sector), stat.newLastYear);
  const desc = `${stat.sector} in the UK: ${fmtNumber(stat.businesses)} active companies, ${
    nr.live ? `${nr.display} incorporated in the last four quarters` : `an estimated ${fmtNumber(stat.newLastYear)} new in the last year`
  }, with ${stat.survival.fiveYear.toFixed(1)}% five-year survival. Live company data from Companies House, ONS & Nomis.`;
  return {
    title: `${stat.sector} — UK industry data`,
    description: desc,
    alternates: { canonical: `/industry/${sector}` },
    openGraph: { title: `${stat.sector} — UK industry data`, description: desc, url: `${SITE_URL}/industry/${sector}`, type: "website" },
  };
}

export default async function IndustryPage({ params }: { params: Promise<{ sector: string }> }) {
  const { sector: slug } = await params;
  const stat = statForSlug(slug);
  if (!stat) notFound();

  const trend = await getSectorFormationTrend(stat.sector).catch(() => null);
  const regions = regionBreakdown().slice(0, 6);
  // Sibling links: a handful of genuinely comparable sectors (nearest in size),
  // not every sector on every page — the crawl budget matters more than the
  // link count.
  const siblings = Object.values(SECTOR_STATS)
    .filter((x) => x.sector !== stat.sector)
    .sort((a, b) => Math.abs(a.businesses - stat.businesses) - Math.abs(b.businesses - stat.businesses))
    .slice(0, 5);

  const read = await readOrRetry(explore({ sector: stat.sector, sectorBySic: true, newest: true, incorporatedFrom: isoDaysAgo(120), incorporatedTo: isoDaysAgo(0), status: ["active"], size: 8 }));
  const recent = read?.results ?? [];

  return (
    <PublicShell>
      <DatasetLd
        name={`${stat.sector} — UK company data`}
        description={`Active companies, new registrations, growth in the number of businesses and five-year survival for ${stat.sector} in the UK, from the Companies House register with ONS context.`}
        path={`/industry/${slug}`}
        dateModified={new Date().toISOString().slice(0, 10)}
      />
      <div className="screen profile">
        <Breadcrumbs crumbs={[{ href: "/", label: "Home" }, { href: "/industry", label: "Industries" }, { label: stat.sector }]} />

        <div className="screen-head">
          <div>
            <div className="app-eyebrow">UK industry intelligence</div>
            <h1 className="screen-title">{stat.sector}</h1>
          </div>
          <div className="dx-head__actions">
            <Badge tone={stat.annualGrowth >= 5 ? "pos" : "neutral"} dot>
              {fmtDelta(stat.annualGrowth)} businesses a year · est.
            </Badge>
            <Link className="dx-action" href={`/search?q=${encodeURIComponent(stat.sector)}`}>
              Search {stat.sector} companies <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>

        <div className="profile-kpis">
          <Stat label="Active companies" value={fmtNumber(stat.businesses)} sub="UK total" />
          {/* Live sector total (every SIC code in the sector) from the chart
              below; the labelled ONS estimate only if Companies House didn't answer. */}
          {(() => {
            const nr = newRegistrations(trend, stat.newLastYear);
            return (
              <Stat
                label={nr.label}
                value={nr.display}
                delta={nr.live ? (nr.change != null ? `${fmtDelta(nr.change)} vs prior 4` : undefined) : undefined}
                sub={nr.note}
              />
            );
          })()}
          <Stat label="1-yr survival" value={`${stat.survival.oneYear.toFixed(1)}%`} />
          <Stat label="5-yr survival" value={`${stat.survival.fiveYear.toFixed(1)}%`} />
        </div>

        {trend ? (
          <div style={{ marginTop: 18 }}>
            <Card>
              <CardHeader
                subtitle="Companies House · last 12 quarters"
                title="New incorporations"
                action={<Badge tone="neutral">All {trend.codeCount} SIC codes</Badge>}
              />
              <CardBody>
                <QuarterBars
                  points={trend.points}
                  label={`Quarterly incorporations across all ${trend.codeCount} SIC codes in ${stat.sector}`}
                />
                <div className="source">
                  <span className="source__dot">●</span> Every incorporation on the register with a SIC code in this sector — {coverageText(trend)}.
                </div>
              </CardBody>
            </Card>
          </div>
        ) : null}

        <div className="profile-grid" style={{ marginTop: 18 }}>
          <Card>
            <CardHeader subtitle="ONS Business Demography" title="Survival benchmarks" />
            <CardBody>
              <div className="bench">
                {[
                  ["1-year", stat.survival.oneYear],
                  ["3-year", stat.survival.threeYear],
                  ["5-year", stat.survival.fiveYear],
                ].map(([label, val]) => (
                  <div className="bench__row" key={label as string}>
                    <span className="bench__label">{label}</span>
                    <div className="bench__track">
                      <div className="bench__fill" style={{ width: `${val as number}%` }} />
                    </div>
                    <span className="bench__val">{(val as number).toFixed(1)}%</span>
                  </div>
                ))}
              </div>
              <div className="source">
                <span className="source__dot">●</span> Source · ONS Business Demography
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader subtitle="Nomis" title="Where this sector grows" />
            <CardBody>
              <div className="sector-list">
                {regions.map((r) => (
                  <Link className="sector" key={r.region} href={`/market/${slugify(r.region)}`} style={{ textDecoration: "none" }}>
                    <div className="sector__top">
                      <span className="sector__name">{r.region}</span>
                      <span className="sector__count mono">{r.growthIndex.toFixed(2)}×</span>
                    </div>
                    <div className="sector__track">
                      <div className="sector__fill" style={{ width: r.share * 100 + "%" }} />
                    </div>
                  </Link>
                ))}
              </div>
              <div className="source">
                <span className="source__dot">●</span> Source · Nomis regional indicators
              </div>
            </CardBody>
          </Card>
        </div>

        <div style={{ marginTop: 18 }}>
          <Card>
            <CardHeader subtitle="Live · last 120 days" title="Recently registered in this sector" action={<Badge tone="pos" dot>Companies House</Badge>} />
            <CardBody flush>
              <div className="table-scroll"><table className="data-table data-table--full">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Region</th>
                    <th className="num">Incorporated</th>
                    <th>Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.length ? (
                    recent.map((c) => (
                      <tr key={c.number}>
                        <td>
                          <Link href={`/company/${c.number}`} className="cell-co" style={{ textDecoration: "none" }}>
                            <CompanyAvatar name={c.name} size="sm" />
                            <div>
                              <div className="cell-co__name">{c.name}</div>
                              <div className="cell-co__no">
                                {c.number}
                                {c.sicCodes[0] ? ` · ${c.sicCodes[0]}` : ""}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="muted">{c.region ?? "—"}</td>
                        <td className="num mono">{c.incorporated ? fmtDate(c.incorporated) : "—"}</td>
                        <td>
                          <FactualTags incorporated={c.incorporated} sector={c.classification?.sector} sicCodes={c.sicCodes} status={c.status} />
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr className="empty-row">
                      <td colSpan={4}>{read ? "No recent companies classified into this sector in the sample window." : NOT_LOADED}</td>
                    </tr>
                  )}
                </tbody>
              </table></div>
            </CardBody>
          </Card>
        </div>

        {isPrioritySector(slug) ? (
          <div style={{ marginTop: 18 }}>
            <Card>
              <CardHeader subtitle="By city" title={`New ${stat.sector} companies by city`} />
              <CardBody>
                <div className="signal-chips">
                  {priorityCitiesFor(slug).map((c) => (
                    <Link key={c.name} href={`/industry/${slug}/${slugify(c.name)}`} className="signal-chip">
                      {c.name}
                    </Link>
                  ))}
                </div>
              </CardBody>
            </Card>
          </div>
        ) : null}

        <MarketReports
          editions={await latestMarketEditions(
            marketsForSector(stat.sector).map((m) => m.id),
            `industry:${slug}`
          ).catch(() => [])}
          sector={stat.sector}
        />

        <div style={{ marginTop: 18 }}>
          <Card>
            <CardHeader subtitle="Related sectors" title="Compare with a neighbouring sector" />
            <CardBody>
              <div className="signal-chips">
                {siblings.map((sib) => (
                  <Link key={sib.sector} href={`/industry/${slugify(sib.sector)}`} className="signal-chip">
                    {sib.sector}
                    <span className="signal-chip__n mono">{fmtNumber(sib.businesses)}</span>
                  </Link>
                ))}
              </div>
            </CardBody>
          </Card>
        </div>

        <RelatedGuides guides={guidesForSector(stat.sector)} />

        <p className="dx-source mono">
          Source · Companies House register, reused under the Open Government Licence v3.0 · sector totals, growth and
          survival from ONS business demography · regional context from Nomis
        </p>

        <PublicCta
          title={`Track the ${stat.sector} sector`}
          sub="Create a free account to read a full intelligence report, or upgrade for watchlists, contact details and exports across every UK company."
          ctaLabel={`Find ${stat.sector} companies`}
        />
      </div>
    </PublicShell>
  );
}
