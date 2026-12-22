// The page that does what an article describes. A reader who searched "newly
// registered companies" wants the list, so the article links straight to it
// instead of to a sign-up form.
export interface NextStep {
  title: string;
  label: string;
  href: string;
}

const NEW: NextStep = { title: "See the newest UK companies", label: "Open the list", href: "/new-companies" };
const LEADS: NextStep = { title: "Build a lead list from the register", label: "Pick a trade and town", href: "/business-leads" };
const SIC: NextStep = { title: "Find companies by SIC code", label: "Browse SIC codes", href: "/sic" };
const DATABASE: NextStep = { title: "Search every UK company", label: "Search the database", href: "/company-database" };
const COMPARE: NextStep = { title: "See what CompaniesIQ adds to Companies House", label: "Compare the two", href: "/companies-house-alternative" };
const LOOKUP: NextStep = { title: "Check a company now", label: "Look up a company", href: "/search" };

const NEXT: Record<string, NextStep> = {
  "newly-registered-companies-uk": NEW,
  "companies-formed-today-uk": NEW,
  "what-company-formation-data-tells-us-about-the-uk-economy": NEW,
  "new-business-leads-companies-house": LEADS,
  "uk-business-leads": LEADS,
  "find-businesses-without-websites": LEADS,
  "top-sic-codes-uk-company-registrations-h1-2026": SIC,
  "sic-codes-explained": SIC,
  "uk-company-database": DATABASE,
  "companies-house-search-alternatives": COMPARE,
  "company-status-meanings": LOOKUP,
  "how-to-research-a-uk-company": LOOKUP,
  "who-owns-a-company-uk": LOOKUP,
  "company-filings-history-explained": LOOKUP,
  "company-monitoring-alerts-uk": { title: "Get told when a company changes", label: "See company monitoring", href: "/company-monitoring" },
  "accounting-leads-new-companies": { title: "Find new companies that need an accountant", label: "See leads for accountants", href: "/use-cases/accountants" },
  "marketing-agency-leads-uk": { title: "Find new businesses to pitch", label: "See leads for agencies", href: "/use-cases/marketing-agencies" },
  "recruitment-agency-leads-uk": { title: "Find companies about to hire", label: "See leads for recruiters", href: "/use-cases/recruiters" },
};

export const nextStepFor = (slug: string): NextStep | null => NEXT[slug] ?? null;
