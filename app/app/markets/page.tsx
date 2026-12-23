import { Card, CardHeader, CardBody, Stat, Tabs, Badge, Button } from "@/components/ds";
import { sectorBreakdown, fastestGrowingSectors, regionBreakdown, UK_SURVIVAL_5YR } from "@/lib/analytics";
import { getRegisterKpis, getIncorporationTrend, getActivityBreakdown } from "@/lib/live-stats";
import { getRegionIndicators } from "@/lib/nomis";
import { REGION_STATS } from "@/lib/ons";
import { fmtNumber, fmtDelta } from "@/lib/format";
import { IncorporationTrend, SectorBars } from "@/components/app/Charts";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { ProGate } from "@/components/app/ProGate";
import { ErrorState } from "@/components/app/ErrorState";

export const metadata = { title: "Markets · CompaniesIQ" };
export const dynamic = "force-dynamic";

function RankList({ items, suffix }: { items: { key: string; label: string; count: number }[]; suffix?: string }) {
  return (
    <CardBody flush>
      {items.length ? (
        items.map((it, i) => (
          <div className="alert-row" key={it.key}>
            <span className="hotspot__rank">{i + 1}</span>
            <div className="alert-row__main">
              <div className="alert-row__name">{it.label}</div>
              {suffix === "sic" ? <div className="alert-row__rule">SIC {it.key}</div> : null}
            </div>
            <span className="hotspot__val">{fmtNumber(it.count)}</span>
          </div>
        ))
      ) : (
        <div className="alert-row">
          <span className="muted">The register is busy. Refresh in a few minutes.</span>
        </div>
      )}
    </CardBody>
  );
}

export default async function MarketsPage() {
  if (!(await hasProAccess(await getCurrentUser()))) {
    return (
      <ProGate
        shape="grid"
        icon="barChart"
        title="Market intelligence"
        features={["Regional & sector market analytics", "Live formation trends", "Survival & growth benchmarks"]}
      />
    );
  }
  const sectors = sectorBreakdown();
  const sectorData = sectors.map((s) => ({ name: s.name, count: s.count }));
  const fastest = fastestGrowingSectors(6);

  let kpis = null as Awaited<ReturnType<typeof getRegisterKpis>> | null;
  let trendData: { month: string; value: number }[] = [];
  let activity = null as Awaited<ReturnType<typeof getActivityBreakdown>> | null;
  let nomis = null as Awaited<ReturnType<typeof getRegionIndicators>> | null;
  let error: string | null = null;
  try {
    [kpis, trendData, activity, nomis] = await Promise.all([
      getRegisterKpis(30),
      getIncorporationTrend(),
      getActivityBreakdown(30).catch(() => null),
      getRegionIndicators().catch(() => null),
    ]);
  } catch (e) {
    console.error("[app/markets] region data failed", e);
    error = "unavailable";
  }

  // Growth hotspots: regions ranked by their Nomis growth index, with live pay.
  const hotspots = regionBreakdown()
    .slice(0, 6)
    .map((r) => ({
      region: r.region,
      growthIndex: r.growthIndex,
      pay: nomis?.[r.region]?.medianWeeklyPay ?? REGION_STATS[r.region]?.medianWeeklyPay ?? 0,
    }));

  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Markets · UK register</div>
          <h1 className="screen-title">Regional &amp; industry intelligence</h1>
        </div>
        <Tabs variant="pill" tabs={["12 months"]} />
      </div>

      {error ? (
        <ErrorState
          inline
          title="Regional figures didn't load"
          body="We couldn't reach Companies House for this window. It's logged on our side — try again shortly."
          actions={
            <Button href="/app/markets" variant="primary" iconRight="arrowRight">
              Try again
            </Button>
          }
        />
      ) : null}

      <div className="kpi-grid">
        <Card>
          <CardBody>
            <Stat label="Active companies" value={kpis ? fmtNumber(kpis.active) : "—"} sub="live" />
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <Stat label="New (30 days)" value={kpis ? fmtNumber(kpis.incorporations) : "—"} sub="incorporations" />
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <Stat label="Dissolved (30 days)" value={kpis ? fmtNumber(kpis.dissolutions) : "—"} />
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <Stat label="5-yr survival" value={UK_SURVIVAL_5YR} sub="ONS reference" />
          </CardBody>
        </Card>
      </div>

      <div className="dash-cols">
        <Card>
          <CardHeader subtitle="Monthly · live" title="New incorporations" action={<Badge tone="pos" dot>Companies House</Badge>} />
          <CardBody>
            {trendData.length ? <IncorporationTrend data={trendData} /> : <div className="app-loading">Loading trend…</div>}
            <div className="report__disclaimer" style={{ paddingTop: 10 }}>
              Source · Companies House advanced search (monthly incorporation counts, trailing 12 months).
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader subtitle="By sector" title="Active companies by sector" action={<span className="app-eyebrow">ONS BPE</span>} />
          <CardBody>
            <SectorBars data={sectorData} />
            <div className="report__disclaimer" style={{ paddingTop: 10 }}>
              Source · ONS Business Population Estimates (reference baseline).
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="dash-cols" style={{ marginTop: 18 }}>
        <Card>
          <CardHeader subtitle="Live · last 30 days" title="Most active regions" />
          <RankList items={activity?.regions ?? []} />
        </Card>
        <Card>
          <CardHeader subtitle="Live · last 30 days" title="Most active cities" />
          <RankList items={activity?.cities ?? []} />
        </Card>
      </div>

      <div className="dash-cols" style={{ marginTop: 18 }}>
        <Card>
          <CardHeader subtitle="Nomis regional index" title="Growth hotspots" action={<span className="app-eyebrow">Nomis</span>} />
          <CardBody flush>
            {hotspots.map((h, i) => (
              <div className="alert-row" key={h.region}>
                <span className="hotspot__rank">{i + 1}</span>
                <div className="alert-row__main">
                  <div className="alert-row__name">{h.region}</div>
                  <div className="alert-row__rule">Median weekly pay £{fmtNumber(h.pay)}</div>
                </div>
                <span className="hotspot__val">{h.growthIndex.toFixed(2)}×</span>
              </div>
            ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader subtitle="Live · last 30 days" title="Most-registered SIC codes" />
          <RankList items={activity?.sics ?? []} suffix="sic" />
        </Card>
      </div>

      <div style={{ marginTop: 18 }}>
        <Card>
          <CardHeader subtitle="Change in the number of businesses, not in new registrations" title="Fastest-growing sectors" action={<span className="app-eyebrow">Source · ONS</span>} />
          <CardBody flush>
            <div className="table-scroll"><table className="data-table data-table--full">
              <thead>
                <tr>
                  <th>Sector</th>
                  <th className="num">Businesses, change a year (est.)</th>
                </tr>
              </thead>
              <tbody>
                {fastest.map((f) => (
                  <tr key={f.sector}>
                    <td>{f.sector}</td>
                    <td className="num">
                      <span className="mv mv--up">{fmtDelta(f.growth)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
