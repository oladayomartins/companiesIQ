import Link from "next/link";
import type { Metadata } from "next";
import { Button, Icon } from "@/components/ds";
import { SiteFooter } from "@/components/marketing/Footer";
import { RegisterField } from "@/components/marketing/RegisterField";
import { JsonLd } from "@/components/JsonLd";
import { breadcrumbLd, webPageLd } from "@/lib/seo-schema";
import { COMPETITORS } from "@/lib/competitors";
import { SITE_URL } from "@/lib/site";

export const revalidate = 3600;

const PATH = "/alternatives";

export const metadata: Metadata = {
  // Not "CompaniesIQ alternatives": that reads as tools to use instead of us.
  title: { absolute: "Companies House Alternatives: UK Company Data Tools Compared" },
  description:
    "Compare UK company data tools side by side: Companies House, CompaniesIQ, Endole, DataGardener and Global Database. What each is for and what is free.",
  alternates: { canonical: PATH },
  openGraph: {
    title: "Companies House alternatives: UK company data tools compared",
    description: "Honest, sourced comparisons vs other UK company-data and lead tools.",
    url: `${SITE_URL}${PATH}`,
    type: "website",
  },
};

// Companies House alternative lives at its own top-level path; surface it here too.
const EXTRA = { slug: "../companies-house-alternative", name: "Companies House", href: "/companies-house-alternative" };

export default function AlternativesIndexPage() {
  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "CompaniesIQ comparisons",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Companies House alternative", url: `${SITE_URL}/companies-house-alternative` },
      ...COMPETITORS.map((c, i) => ({
        "@type": "ListItem",
        position: i + 2,
        name: `${c.name} alternative`,
        url: `${SITE_URL}${PATH}/${c.slug}`,
      })),
    ],
  };

  return (
    <main className="site" id="main-content" tabIndex={-1}>
      <JsonLd
        data={[
          webPageLd({
            name: "Alternatives & comparisons — CompaniesIQ",
            path: PATH,
            description: "Honest, sourced comparisons of CompaniesIQ vs other UK company-data and lead tools.",
          }),
          itemList,
          breadcrumbLd([
            ["Home", "/"],
            ["Alternatives", PATH],
          ]),
        ]}
      />

      <section className="pricing-hero">
        <RegisterField />
        <span className="eyebrow">Comparisons</span>
        <h1 className="pricing-hero__title">UK company data tools compared</h1>
        <p className="pricing-hero__sub">
          What each tool is for, what you can use for free, and where another one suits you better than ours.
        </p>
        <div className="hero__actions">
          <Button href="/sign-in" variant="primary" size="lg" iconRight="arrowRight">
            Start free
          </Button>
          <Button href="/pricing" variant="secondary" size="lg">
            See pricing
          </Button>
        </div>
      </section>

      <section className="section">
        <div className="section__head">
          <h2 className="section__title">At a glance</h2>
        </div>
        <div className="table-scroll">
          <table className="vs-table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">What it is for</th>
                <th scope="col">Free use</th>
                <th scope="col">Choose it if</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="vs-feature">Companies House</td>
                <td>The official register: checking and filing one company at a time</td>
                <td>Free</td>
                <td>You need the official record of a company you already know.</td>
              </tr>
              <tr>
                <td className="vs-feature">CompaniesIQ</td>
                <td>Finding new UK companies by trade and town, and following changes</td>
                <td>Free to search, no card</td>
                <td>You sell to businesses and want to reach new ones early.</td>
              </tr>
              {COMPETITORS.map((c) => (
                <tr key={c.slug}>
                  <td className="vs-feature">{c.name}</td>
                  <td>{c.rows.find((r) => r.dimension === "Primary focus")?.them}</td>
                  <td>{c.rows.find((r) => r.dimension.startsWith("Free to search"))?.them}</td>
                  <td>{c.chooseThem.replace(/^Choose .+? if /, "").replace(/^./, (l) => l.toUpperCase())}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="lead-builder__note mono">Taken from each provider&apos;s public website, {COMPETITORS[0].asOf}.</p>
      </section>

      <section className="section">
        <div className="section__head">
          <span className="eyebrow">Comparisons</span>
          <h2 className="section__title">Pick a comparison.</h2>
        </div>
        <div className="feat-grid">
          <Link href={EXTRA.href} className="feat" style={{ textDecoration: "none" }}>
            <span className="feat__icon">
              <Icon name="building" size={20} />
            </span>
            <h3 className="feat__title">CompaniesIQ vs {EXTRA.name}</h3>
            <p className="feat__body">The free register is one company at a time — see how CompaniesIQ adds bulk search, alerts and export.</p>
            <span className="feat__link">
              Compare <Icon name="arrowRight" size={14} />
            </span>
          </Link>
          {COMPETITORS.map((c) => (
            <Link key={c.slug} href={`${PATH}/${c.slug}`} className="feat" style={{ textDecoration: "none" }}>
              <span className="feat__icon">
                <Icon name="barChart" size={20} />
              </span>
              <h3 className="feat__title">CompaniesIQ vs {c.name}</h3>
              <p className="feat__body">{c.ogSub}</p>
              <span className="feat__link">
                Compare <Icon name="arrowRight" size={14} />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="cta">
        <div className="cta__inner">
          <h2 className="cta__title">Try it yourself, free.</h2>
          <p className="cta__sub">Search 5.5M UK companies free. Upgrade to track, alert and export.</p>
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
