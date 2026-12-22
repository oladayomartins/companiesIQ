import Link from "next/link";
import type { Metadata } from "next";
import { SiteFooter } from "@/components/marketing/Footer";
import { RegisterField } from "@/components/marketing/RegisterField";

export const metadata: Metadata = {
  title: "Contact",
  description: "Get in touch with CompaniesIQ — sales, support, data and partnership enquiries.",
  alternates: { canonical: "/contact" },
};

const CONTACTS: [string, string, string][] = [
  ["Sales and plans", "Choosing a plan, or buying for a larger team.", "sales@companiesiq.co.uk"],
  ["Support", "Help with your account, billing or a company record.", "support@companiesiq.co.uk"],
  ["Investors, partners and press", "Funding, data partnerships and anything else about the business.", "hello@companiesiq.co.uk"],
];

export default function ContactPage() {
  return (
    <main className="site" id="main-content" tabIndex={-1}>
      <section className="pricing-hero">
        <RegisterField />
        <span className="eyebrow">Contact</span>
        <h1 className="pricing-hero__title">Get in touch.</h1>
        <p className="pricing-hero__sub">Questions about the data, a plan, or a partnership? We&apos;d love to hear from you.</p>
      </section>

      <section className="story">
        {CONTACTS.map(([who, what, email]) => (
          <div className="story__i" key={who}>
            <h2 className="story__h">{who}</h2>
            <div className="story__b">
              <p>{what}</p>
              <p>
                <a href={`mailto:${email}`}>{email}</a>
              </p>
            </div>
          </div>
        ))}
        <div className="story__i">
          <h2 className="story__h">Just looking?</h2>
          <div className="story__b">
            <p>
              Browse <Link href="/industry">industries</Link>, <Link href="/market">markets</Link> and{" "}
              <Link href="/city">cities</Link> free, or <Link href="/sign-in">create a free account</Link>.
            </p>
            <p>CompaniesIQ Ltd · Company no. 14820317 · London, United Kingdom.</p>
          </div>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
