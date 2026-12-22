"use client";
import Link from "next/link";

// Every entry resolves to a real, live route — no placeholder/dead links.
const COLS: [string, [string, string][]][] = [
  [
    "Explore",
    [
      ["Industries", "/industry"],
      ["Markets", "/market"],
      ["Cities", "/city"],
      ["Signals", "/signals"],
      ["Pricing", "/pricing"],
    ],
  ],
  [
    "Solutions",
    [
      ["Newly registered companies", "/new-companies"],
      ["UK company database", "/company-database"],
      ["UK business leads", "/business-leads"],
      ["Company monitoring", "/company-monitoring"],
      ["Companies House alternative", "/companies-house-alternative"],
      ["Compare alternatives", "/alternatives"],
    ],
  ],
  [
    "Use cases",
    [
      ["Accountants", "/use-cases/accountants"],
      ["Recruiters", "/use-cases/recruiters"],
      ["Agencies", "/use-cases/marketing-agencies"],
      ["Sales teams", "/use-cases/sales-teams"],
      ["Investors", "/use-cases/investors"],
      ["All use cases", "/use-cases"],
    ],
  ],
  [
    "Data",
    [
      ["SIC code search", "/sic"],
      ["Data & coverage", "/data"],
      ["Sources & methodology", "/sources"],
      ["Blog", "/blog"],
      ["AI instructions", "/ai-instructions"],
    ],
  ],
  [
    "Company",
    [
      ["About", "/about"],
      ["Contact", "/contact"],
      ["Sign in", "/sign-in"],
    ],
  ],
  [
    "Legal",
    [
      ["Privacy", "/privacy"],
      ["Terms", "/terms"],
    ],
  ],
];

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="site-foot__inner">
        <div className="site-foot__brand">
          <div className="site-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo/ciq-mark.svg" width={28} height={28} alt="" />
            <span className="site-logo__word">
              Companies<span className="site-logo__iq">IQ</span>
            </span>
          </div>
          <p className="site-foot__tag">New UK companies, scored for what you sell and sent to your inbox.</p>
          <p className="site-foot__src">Data © Crown copyright, Companies House. Reused under the Open Government Licence.</p>
        </div>
        <div className="site-foot__cols">
          {COLS.map(([h, items]) => (
            <div className="foot-col" key={h}>
              <div className="foot-col__h">{h}</div>
              {items.map(([label, href]) => (
                <Link className="foot-col__link" key={label} href={href}>
                  {label}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="site-foot__bar">
        <span>© 2026 CompaniesIQ Ltd · Company no. 14820317</span>
        <span>London, United Kingdom</span>
      </div>
    </footer>
  );
}
