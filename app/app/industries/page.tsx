import Link from "next/link";
import { Card, CardBody, Badge, Icon } from "@/components/ds";
import { SECTOR_STATS } from "@/lib/ons";
import { getSectorFormationTrends, newRegistrations } from "@/lib/sector-trend";
import { fmtNumber, fmtDelta } from "@/lib/format";
import { slugify } from "@/lib/slug";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { ProGate } from "@/components/app/ProGate";

export const metadata = { title: "Industries · CompaniesIQ" };
export const dynamic = "force-dynamic";

export default async function IndustriesPage() {
  if (!(await hasProAccess(await getCurrentUser()))) {
    return (
      <ProGate
        shape="grid"
        icon="building"
        title="Industry intelligence"
        features={["Every UK sector ranked by activity", "Growth & 5-yr survival benchmarks", "Drill into any sector's companies"]}
      />
    );
  }
  const sectors = Object.values(SECTOR_STATS).sort((a, b) => b.businesses - a.businesses);
  // Live sector totals from the shared 6h trend cache (same data as /industry).
  const trends = await getSectorFormationTrends(sectors.map((s) => s.sector));
  const nr = new Map(sectors.map((s) => [s.sector, newRegistrations(trends.get(s.sector) ?? null, s.newLastYear)]));
  return (
    <div className="screen">
      <div className="screen-head">
        <div>
          <div className="app-eyebrow">Industry intelligence</div>
          <h1 className="screen-title">Markets, by sector</h1>
        </div>
      </div>

      <Card variant="flat">
        <CardBody flush>
          <div className="table-scroll"><table className="data-table data-table--full">
            <thead>
              <tr>
                <th>Sector</th>
                <th className="num">Active companies</th>
                <th className="num">New · last 4 quarters</th>
                <th className="num">Businesses, change a year (est.)</th>
                <th className="num">5-yr survival</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sectors.map((s) => (
                <tr key={s.sector}>
                  <td>
                    <Link href={`/app/industries/${slugify(s.sector)}`} className="cell-co__name" style={{ textDecoration: "none" }}>
                      {s.sector}
                    </Link>
                  </td>
                  <td className="num mono">{fmtNumber(s.businesses)}</td>
                  <td className="num mono">{nr.get(s.sector)!.live ? nr.get(s.sector)!.display : `${nr.get(s.sector)!.display} est.`}</td>
                  <td className="num">
                    <span className={"mv " + (s.annualGrowth >= 0 ? "mv--up" : "mv--down")}>
                      <Icon name={s.annualGrowth >= 0 ? "trendUp" : "trendDown"} size={13} />
                      {fmtDelta(s.annualGrowth)}
                    </span>
                  </td>
                  <td className="num mono">{s.survival.fiveYear.toFixed(1)}%</td>
                  <td className="num">
                    <Link href={`/app/industries/${slugify(s.sector)}`}>
                      <Icon name="chevronRight" size={16} color="var(--text-faint)" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </CardBody>
      </Card>
      <div className="report__disclaimer">
        Source · Companies House (active counts) + ONS Business Demography (survival) + ONS Business Population Estimates (growth). New registrations: live Companies House incorporations over the last four completed quarters across every SIC code in the sector (“est.” = ONS estimate where the register didn’t answer).
      </div>
    </div>
  );
}
