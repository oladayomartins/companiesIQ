// PUBLIC SIC code index — /sic. Explains SIC codes and lists the curated codes
// we cover, grouped by sector, each linking to its /sic/[code] page. Targets
// "SIC code search" / "SIC code database" / "companies by SIC code".
import Link from "next/link";
import type { Metadata } from "next";
import { Card, CardHeader, CardBody } from "@/components/ds";
import { classifySic, sicCategory, CURATED_SIC_CODES } from "@/lib/sic";
import { slugify } from "@/lib/slug";
import { PublicShell, PublicCta } from "@/components/public/PublicShell";
import { RelatedGuides } from "@/components/RelatedGuides";
import { guidesForSic } from "@/lib/guides";
import { JsonLd } from "@/components/JsonLd";
import { SITE_URL } from "@/lib/site";

export const revalidate = 3600;

const PATH = "/sic";

export const metadata: Metadata = {
  title: "SIC Code Search: UK Codes and Companies",
  description:
    "Search UK SIC 2007 codes: what each code means, the sector it belongs to, and the companies registered under it. Browse common SIC codes and find companies by SIC code with live Companies House data.",
  alternates: { canonical: PATH },
  openGraph: {
    title: "SIC Code Search — UK SIC codes & companies",
    description: "What each UK SIC code means and the companies registered under it — live from Companies House.",
    url: `${SITE_URL}${PATH}`,
    type: "website",
  },
};

const ONS_SIC_2026 =
  "https://www.ons.gov.uk/methodology/classificationsandstandards/ukstandardindustrialclassificationofeconomicactivities/uksic2026";
const CH_SIC_POST =
  "https://companieshouse.blog.gov.uk/2026/05/28/keeping-your-standard-industrial-classification-sic-code-accurate/";

// People search "sic code 2026" and reach this page, which said nothing about it.
const SIC_2026: [string, string][] = [
  [
    "What is SIC 2026?",
    "SIC 2026 is the new version of the UK's industry codes. The Office for National Statistics (ONS) published it in April 2026 to replace SIC 2007.",
  ],
  [
    "Do companies use SIC 2026 codes yet?",
    "Not on the Companies House register, as far as we can find. In June 2026 Companies House said a future set of codes was still being discussed with ONS and would need a change in the law. The codes on this page are SIC 2007.",
  ],
  [
    "How do I convert a SIC 2007 code to SIC 2026?",
    "ONS publishes free tables that match the codes in both directions. They are linked from its SIC 2026 page.",
  ],
];

// Group the curated codes by sector for a scannable index.
function grouped(): { sector: string; codes: { code: string; category: string }[] }[] {
  const bySector = new Map<string, { code: string; category: string }[]>();
  for (const code of CURATED_SIC_CODES) {
    const category = sicCategory(code) ?? code;
    const sector = classifySic(code).sector;
    if (!bySector.has(sector)) bySector.set(sector, []);
    bySector.get(sector)!.push({ code, category });
  }
  return [...bySector.entries()]
    .map(([sector, codes]) => ({ sector, codes: codes.sort((a, b) => a.code.localeCompare(b.code)) }))
    .sort((a, b) => b.codes.length - a.codes.length);
}

export default function SicIndexPage() {
  const groups = grouped();
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ "@type": "ListItem", position: 1, name: "SIC codes", item: `${SITE_URL}${PATH}` }],
  };

  return (
    <PublicShell>
      <JsonLd data={breadcrumb} />
      <div className="screen profile">
        <div className="screen-head">
          <div>
            <div className="app-eyebrow">UK SIC 2007</div>
            <h1 className="screen-title">SIC code search</h1>
          </div>
        </div>

        <p className="public-lede">
          A SIC (Standard Industrial Classification) code describes what a UK company does. Every company picks one or
          more when it incorporates. Browse common codes below to see what each means and the companies registered under
          it — or read <Link href="/blog/sic-codes-explained">SIC codes explained</Link>.
        </p>

        {groups.map((g) => (
          <div style={{ marginTop: 18 }} key={g.sector}>
            <Card>
              <CardHeader
                subtitle={`${g.codes.length} codes`}
                title={g.sector}
                titleAs="h2"
                action={
                  <Link href={`/industry/${slugify(g.sector)}`} className="rep-head__link">
                    {g.sector} companies →
                  </Link>
                }
              />
              <CardBody>
                <div className="signal-chips">
                  {g.codes.map((c) => (
                    <Link key={c.code} href={`/sic/${c.code}`} className="signal-chip">
                      <span className="mono">{c.code}</span> · {c.category}
                    </Link>
                  ))}
                </div>
              </CardBody>
            </Card>
          </div>
        ))}

        <section className="faq" id="sic-2026" style={{ marginTop: 32 }}>
          <h2 className="section__title">SIC 2007 and SIC 2026</h2>
          <div className="faq-grid">
            {SIC_2026.map(([q, a]) => (
              <div className="faq-item" key={q}>
                <h3 className="faq-item__q">{q}</h3>
                <p className="faq-item__a">{a}</p>
              </div>
            ))}
          </div>
          <p className="mkt__note">
            Checked 22 December 2026 against the <a href={ONS_SIC_2026}>ONS SIC 2026 page</a> and the{" "}
            <a href={CH_SIC_POST}>Companies House blog</a>.
          </p>
        </section>

        <RelatedGuides guides={guidesForSic()} title="Understand the register" />

        <PublicCta
          title="Find companies by SIC code"
          sub="Type a SIC code and a town to see the companies registered under it. Free to search, no account needed."
          ctaLabel="Search by SIC code"
          ctaHref="/search"
        />
      </div>
    </PublicShell>
  );
}
