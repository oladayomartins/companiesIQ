import Link from "next/link";
import type { Metadata } from "next";
import { Button } from "@/components/ds";
import { SiteFooter } from "@/components/marketing/Footer";
import { RegisterField } from "@/components/marketing/RegisterField";
import { RegisterFigures } from "@/components/marketing/Register";
import { getRegisterSnapshot } from "@/lib/register-snapshot";
import { JsonLd } from "@/components/JsonLd";
import { SITE_URL, SITE_NAME, BRAND_VARIANTS } from "@/lib/site";

export const metadata: Metadata = {
  title: "About CompaniesIQ — UK company intelligence",
  description:
    "CompaniesIQ turns the UK public business register into market intelligence you can search, track and trust — built on Companies House, ONS and Nomis open data. Learn who we are and how we work.",
  alternates: { canonical: "/about" },
  openGraph: {
    title: "About CompaniesIQ",
    description:
      "CompaniesIQ turns the UK's public business register into market intelligence anyone can search, track and trust.",
    url: `${SITE_URL}/about`,
    type: "website",
  },
};

const FAQS: [string, string][] = [
  [
    "What is CompaniesIQ?",
    "CompaniesIQ is a UK company intelligence platform. It takes the public Companies House register — around 5.5 million companies plus their officers, filings and charges — and makes it searchable, comparable and trackable, adding new-formation alerts and sector and regional market trends on top.",
  ],
  [
    "Who is CompaniesIQ for?",
    "Sales and agency teams finding newly registered businesses, investors and analysts tracking emerging sectors, recruiters spotting fast-growing employers, and accountants reaching newly incorporated companies — anyone who needs to understand a UK company, sector or region quickly.",
  ],
  [
    "Is CompaniesIQ the same as Companies IQ or CompanyIQ?",
    "CompaniesIQ and Companies IQ are the same service — the one at companiesiq.co.uk. CompanyIQ (company-iq.co.uk) is a different, unaffiliated business.",
  ],
  [
    "Who runs CompaniesIQ?",
    "CompaniesIQ Ltd is registered in England & Wales (company number 14820317) and based in London.",
  ],
  [
    "Where does CompaniesIQ get its data?",
    "Live from Companies House, the ONS and Nomis. Everything is real and sourced, figures that come from a reference baseline are labelled as such, and we never fabricate numbers. The full detail is on our sources & methodology page.",
  ],
];

const BREADCRUMB = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
    { "@type": "ListItem", position: 2, name: "About", item: `${SITE_URL}/about` },
  ],
};

const ABOUT_PAGE = {
  "@context": "https://schema.org",
  "@type": "AboutPage",
  name: "About CompaniesIQ",
  url: `${SITE_URL}/about`,
  description:
    "CompaniesIQ turns the UK public business register into market intelligence you can search, track and trust — built on Companies House, ONS and Nomis open data.",
  mainEntity: {
    "@type": "Organization",
    name: SITE_NAME,
    alternateName: BRAND_VARIANTS,
    url: SITE_URL,
    logo: `${SITE_URL}/logo/ciq-mark.svg`,
    foundingLocation: { "@type": "Place", name: "London, United Kingdom" },
    identifier: "14820317",
    areaServed: { "@type": "Country", name: "United Kingdom" },
  },
};

const FAQ_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map(([q, a]) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
};

export const revalidate = 3600;

export default async function AboutPage() {
  const snap = await getRegisterSnapshot();
  return (
    <main className="site" id="main-content" tabIndex={-1}>
      <JsonLd data={[ABOUT_PAGE, BREADCRUMB, FAQ_SCHEMA]} />

      <section className="pricing-hero">
        <RegisterField />
        <span className="eyebrow">About</span>
        <h1 className="pricing-hero__title">Know every UK company.</h1>
        <p className="pricing-hero__sub">
          CompaniesIQ turns the UK&apos;s public business register into a working list of customers: who has just started
          up, what they do, and whether they fit what you sell.
        </p>
      </section>

      <div className="strip strip--ruled">
        <RegisterFigures data={snap} />
      </div>

      <section className="section">
        <p className="say">
          The UK publishes every company it has, for free.{" "}
          <span>Almost nobody who sells to those companies can use it, because the register only answers one name at a time.</span>
        </p>
      </section>

      <section className="story">
        <div className="story__i">
          <h2 className="story__h">What we do</h2>
          <div className="story__b">
            <p>
              Every company in the UK files with Companies House. We classify those records, connect them with official
              economic statistics and score each company for the trade you are in, so you can understand a{" "}
              <Link href="/product">company, a sector or a region</Link> in seconds.
            </p>
            <p>
              See what the <Link href="/product">product</Link> does and the <Link href="/data">data</Link> it is built on.
            </p>
          </div>
        </div>
        <div className="story__i">
          <h2 className="story__h">Where the data comes from</h2>
          <div className="story__b">
            <p>
              We pull live from Companies House, the ONS and Nomis, and label any figure that comes from a published
              reference baseline. We never fabricate numbers. Our{" "}
              <Link href="/sources">sources &amp; methodology</Link> page says what powers each figure.
            </p>
          </div>
        </div>
        <div className="story__i">
          <h2 className="story__h">What we believe</h2>
          <div className="story__b">
            <p>
              Public data should be usable by the public. So we show our working: figures are dated and traceable, and
              anything we can&apos;t measure is marked &ldquo;Not Assessed&rdquo; rather than guessed.
            </p>
            <p>Our scores help you decide where to look. They are not verdicts on any company or person.</p>
          </div>
        </div>
        <div className="story__i">
          <h2 className="story__h">Who we are</h2>
          <div className="story__b">
            <p>
              CompaniesIQ Ltd is registered in England &amp; Wales (company no. 14820317) and based in London. Investors,
              partners and press can reach us on the <Link href="/contact">contact page</Link>.
            </p>
          </div>
        </div>
        <div className="story__i">
          <h2 className="story__h">Our name</h2>
          <div className="story__b">
            <p>
              We are <strong>CompaniesIQ</strong>. You may also see it written <strong>Companies IQ</strong> or found at
              companiesiq.co.uk. We are not affiliated with CompanyIQ (company-iq.co.uk), which is a separate business.
            </p>
          </div>
        </div>
        <div className="story__i">
          <h2 className="story__h">Look around</h2>
          <div className="story__b">
            <p>
              Start with an <Link href="/industry">industry</Link>, a <Link href="/market">regional market</Link>, a{" "}
              <Link href="/city">city</Link> or an emerging <Link href="/signals">signal</Link>, read the{" "}
              <Link href="/blog">blog</Link>, or compare <Link href="/pricing">plans</Link>.
            </p>
          </div>
        </div>
      </section>

      <section className="faq">
        <div className="section__head">
          <span className="eyebrow">FAQ</span>
          <h2 className="section__title">About CompaniesIQ.</h2>
        </div>
        <div className="faq-grid">
          {FAQS.map(([q, a]) => (
            <div className="faq-item" key={q}>
              <h3 className="faq-item__q">{q}</h3>
              <p className="faq-item__a">{a}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Both archetypes end identically: the shared dark band, then the
          footer. /about was the one editorial page that skipped it. */}
      <section className="cta">
        <div className="cta__inner">
          <h2 className="cta__title">See new UK businesses before everyone else.</h2>
          <p className="cta__sub">
            Free to search. No card required. Upgrade when you&apos;re ready to track, alert and export.
          </p>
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
