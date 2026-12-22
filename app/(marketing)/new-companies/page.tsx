// "List of newly registered companies" — the search closest to what the product
// does. Until this page, only a how-to article answered it. The article explains;
// this page is the list. Every figure is already read for the homepage and
// /business-leads, so it adds no Companies House requests of its own.
import Link from "next/link";
import type { Metadata } from "next";
import { Badge, Button } from "@/components/ds";
import { FreeAlertForm } from "@/components/FreeAlertForm";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/marketing/Footer";
import { LeadListBuilder } from "@/components/marketing/LeadListBuilder";
import { RegisterField } from "@/components/marketing/RegisterField";
import { SectorCounts } from "@/components/marketing/SectorCounts";
import { fmtDate, fmtNumber } from "@/lib/format";
import { marketSearchHref } from "@/lib/market-link";
import { getRegisterSnapshot, getSectorTotals } from "@/lib/register-snapshot";
import { breadcrumbLd, faqLd, webPageLd } from "@/lib/seo-schema";
import { SITE_URL } from "@/lib/site";
import { LEAD_SECTORS } from "@/lib/use-cases";

export const revalidate = 3600;

const PATH = "/new-companies";
const TITLE = "List of Newly Registered Companies in the UK";
const DESCRIPTION =
  "See the newest companies on the UK register, usually within a day of forming. Filter by trade and town, or get new ones by email each week. Free to search.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: PATH },
  openGraph: { title: TITLE, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: "website" },
};

const FAQS: [string, string][] = [
  [
    "Where can I find a list of newly registered companies in the UK?",
    "Companies House records every new UK company. CompaniesIQ reads that register daily and lists new companies by trade, town and date, so you can open the list here without an account.",
  ],
  [
    "How soon does a new company appear?",
    "Usually within 24 hours of appearing on the Companies House register.",
  ],
  [
    "Can I see new companies in one town or trade?",
    "Yes. Pick a trade and a town above to open that list. You can also search by SIC code or by when the company was registered.",
  ],
  [
    "What does each listing show?",
    "The company name and number, the date it was registered, its registered office, its SIC codes and its directors. The registered office is not always where a company trades.",
  ],
  [
    "Can I download the list?",
    "Searching is free. Saving and exporting lists to CSV is part of the paid plans.",
  ],
  [
    "Can I contact the companies on the list?",
    "The register is public, but UK marketing rules (PECR and UK GDPR) still apply to how you contact people. Check them before you send emails or make calls.",
  ],
];

export default async function NewCompaniesPage() {
  const [snap, sectors] = await Promise.all([
    getRegisterSnapshot(),
    Promise.all(LEAD_SECTORS.map(async (sector) => ({ sector, m: await getSectorTotals(sector) }))),
  ]);
  const newest = snap.newest;
  const lastDay = snap.daily[snap.daily.length - 1]?.label;
  // Counts by trade and region only add up when every day was read.
  const full = snap.daily.length > 0 && snap.daily.every((d) => d.value != null);

  return (
    <main className="site" id="main-content" tabIndex={-1}>
      <JsonLd
        data={[
          webPageLd({ name: TITLE, path: PATH, description: DESCRIPTION }),
          breadcrumbLd([
            ["Home", "/"],
            ["New companies", PATH],
          ]),
          faqLd(FAQS),
          ...(newest.length
            ? [
                {
                  "@context": "https://schema.org",
                  "@type": "ItemList",
                  name: "Newest companies on the UK register",
                  numberOfItems: newest.length,
                  itemListElement: newest.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, url: `${SITE_URL}/company/${c.number}` })),
                },
              ]
            : []),
        ]}
      />

      <section className="pricing-hero">
        <RegisterField />
        <span className="eyebrow">New UK companies</span>
        <h1 className="pricing-hero__title">Newly registered companies in the UK</h1>
        <p className="pricing-hero__sub">
          See who has just started up, by trade and town, usually within a day of joining the register.
        </p>
        <div className="hero-facts">
          {snap.registered != null ? (
            <Badge tone="pos" dot>
              {fmtNumber(snap.registered)} registered in the last 30 days
            </Badge>
          ) : null}
          <Badge tone="neutral">Updated daily from Companies House</Badge>
          <Badge tone="neutral">Free to search</Badge>
        </div>
      </section>

      {snap.registered != null ? (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">How many companies are registered each month?</h2>
          </div>
          <p className="section__lede">
            <strong>{fmtNumber(snap.registered)} companies</strong> were registered in the UK in the last 30 days
            {lastDay ? `, with records up to ${lastDay}` : ""}.
            {full && snap.industry ? ` The busiest industry was ${snap.industry.name.toLowerCase()}, with ${fmtNumber(snap.industry.count)}.` : ""}
            {full && snap.region ? ` The busiest region was ${snap.region.name}, with ${fmtNumber(snap.region.count)}.` : ""}
          </p>
          <p className="fineprint">
            Source: <a href="https://www.gov.uk/government/organisations/companies-house">Companies House</a>, counted by
            CompaniesIQ. See <Link href="/sources">how we count</Link>.
          </p>
        </section>
      ) : null}

      <section className="section" id="build">
        <div className="section__head">
          <h2 className="section__title">Pick a trade and a town</h2>
        </div>
        <LeadListBuilder submitLabel="Show new companies" />
      </section>

      {newest.length ? (
        <section className="section">
          <div className="section__head">
            <h2 className="section__title">The newest companies on the register</h2>
          </div>
          <div className="table-scroll">
            <table className="data-table data-table--full">
              <thead>
                <tr>
                  <th scope="col">Company</th>
                  <th scope="col">Trade</th>
                  <th scope="col">Place</th>
                  <th scope="col">Registered</th>
                </tr>
              </thead>
              <tbody>
                {newest.map((c) => (
                  <tr key={c.number}>
                    <td>
                      <Link href={`/company/${c.number}`}>{c.name}</Link>
                    </td>
                    <td>{c.trade ?? "Not given"}</td>
                    <td>{c.locality || c.region || "Not given"}</td>
                    <td>{c.incorporated ? fmtDate(c.incorporated) : "Not given"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ marginTop: 20 }}>
            <Button href="/search?q=new+companies" variant="secondary" iconRight="arrowRight">
              See more new companies
            </Button>
          </p>
        </section>
      ) : null}

      <section className="section">
        <div className="section__head">
          <h2 className="section__title">New companies by industry</h2>
        </div>
        <div className="lead-sectors">
          {sectors.map(({ sector, m }) => (
            <div className="lead-sector" key={sector}>
              <h3 className="lead-sector__name">{sector}</h3>
              <SectorCounts sector={sector} initial={m} />
              <Link className="lead-sector__cta" href={marketSearchHref({ sector, incorporated: "30d", from: "new-companies" })}>
                New {sector.toLowerCase()} companies →
              </Link>
            </div>
          ))}
        </div>
        <p className="lead-builder__note mono">
          Or browse by <Link href="/city">city</Link>, <Link href="/market">region</Link> or <Link href="/sic">SIC code</Link>.
        </p>
      </section>

      <section className="section" id="weekly">
        <div className="section__head">
          <h2 className="section__title">Get new companies by email each week</h2>
        </div>
        <div className="fa-card" style={{ maxWidth: 560 }}>
          <FreeAlertForm source="new-companies" />
        </div>
      </section>

      <section className="faq">
        <div className="section__head">
          <h2 className="section__title">Questions about new companies</h2>
        </div>
        <div className="faq-grid">
          {FAQS.map(([q, a]) => (
            <div className="faq-item" key={q}>
              <h3 className="faq-item__q">{q}</h3>
              <p className="faq-item__a">{a}</p>
            </div>
          ))}
        </div>
        <p style={{ marginTop: 24 }}>
          Want the method? Read <Link href="/blog/newly-registered-companies-uk">how to find newly registered companies</Link>.
        </p>
      </section>

      <SiteFooter />
    </main>
  );
}
