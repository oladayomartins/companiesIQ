// ============================================================
// Subscription model — freemium. Free users can browse, search and
// view basic reports; paid tiers unlock history, alerts, watchlists,
// exports and the API. Indicative pricing per the product blueprint.
// ============================================================

export type PlanId = "free" | "analyst" | "team" | "enterprise";

export interface Plan {
  id: PlanId;
  name: string;
  tagline: string;
  monthly: number | null; // £/user/mo, null = custom
  annual: number | null;  // £/user/mo when billed annually
  // What the card is actually charged on an annual plan, per user, per year.
  // Stripe bills this as a single yearly amount, so showing only the /mo
  // equivalent means the checkout total is a surprise.
  annualTotal?: number;
  popular?: boolean;
  ctaVariant: "primary" | "secondary" | "inverse";
  cta: string;
  features: string[];
  // capability gates
  caps: {
    fullReport: boolean;
    historicalData: boolean;
    watchlists: number; // -1 = unlimited
    alerts: boolean;
    savedSearches: boolean;
    /** Saved markets whose new companies are emailed every morning. */
    dailyMarkets: number;
    csvExport: boolean;
    api: boolean;
    /** More people can be added to the subscription, one paid seat each. */
    teammates: boolean;
    /** Verified contact discovery — distinct companies looked up per calendar
     *  month. 0 = not included, -1 = unlimited. Each lookup crawls the
     *  company's own website, so it is metered rather than unbounded. */
    contactLookups: number;
    /** Director contact reveals (email / direct dial) — distinct directors per
     *  calendar month via the third-party provider behind CONTACT_ENRICH_URL.
     *  Metered separately from contactLookups because each miss is a paid
     *  provider call, not a free crawl. 0 = not included, -1 = unlimited. */
    directorLookups: number;
  };
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    tagline: "Read the register, for free.",
    monthly: 0,
    annual: 0,
    ctaVariant: "secondary",
    cta: "Start free",
    features: [
      "Search the UK register",
      "Company profiles with opportunity score",
      "Signals, market & competitor context",
      "Sector, market and city data",
      "Weekly new-company email alerts",
    ],
    caps: { fullReport: false, historicalData: false, watchlists: 0, alerts: false, savedSearches: false, dailyMarkets: 0, csvExport: false, api: false, teammates: false, contactLookups: 0, directorLookups: 0 },
  },
  {
    id: "analyst",
    name: "Analyst",
    tagline: "For individuals doing the digging.",
    monthly: 39,
    annual: 31,
    annualTotal: 372,
    ctaVariant: "secondary",
    cta: "Get Analyst",
    features: [
      "Everything in Free",
      "The full workspace, with market & sector analytics",
      "Full intelligence reports",
      "Daily Top 10 · ten new leads each morning, chosen for what you sell",
      "Find companies by trading check, buying trigger or verified contact details",
      "Companies similar to your clients, and a town-by-town territory view",
      "Complete filing history",
      "Daily emails of new companies · 10 saved markets",
      "1 watchlist · 50 companies",
      "Verified contact discovery · 250 companies/mo",
      "CSV export",
      "Email support",
    ],
    caps: { fullReport: true, historicalData: true, watchlists: 1, alerts: false, savedSearches: true, dailyMarkets: 10, csvExport: true, api: false, teammates: false, contactLookups: 250, directorLookups: 0 },
  },
  {
    id: "team",
    name: "Team",
    tagline: "For bigger lists, alerts and your own tools.",
    monthly: 129,
    annual: 103,
    annualTotal: 1236,
    popular: true,
    ctaVariant: "primary",
    cta: "Get Team",
    features: [
      "Everything in Analyst",
      "Add teammates · each with their own sign-in and allowances",
      "Daily emails of new companies · 50 saved markets",
      "Watchlist with no company limit",
      "Daily new-company alerts by email, Slack or webhook",
      "Verified contact discovery · 2,500 companies/mo",
      "API access · 10k calls/mo",
      "Priority support",
    ],
    caps: { fullReport: true, historicalData: true, watchlists: -1, alerts: true, savedSearches: true, dailyMarkets: 50, csvExport: true, api: true, teammates: true, contactLookups: 2500, directorLookups: -1 },
  },
  {
    id: "enterprise",
    name: "Enterprise",
    tagline: "For the whole organisation.",
    monthly: null,
    annual: null,
    ctaVariant: "secondary",
    cta: "Talk to sales",
    features: [
      "Everything in Team",
      "Unlimited contact discovery",
      "API access · 250k calls/mo",
      "Account audit log",
    ],
    caps: { fullReport: true, historicalData: true, watchlists: -1, alerts: true, savedSearches: true, dailyMarkets: 50, csvExport: true, api: true, teammates: true, contactLookups: -1, directorLookups: -1 },
  },
];

export function planById(id: PlanId): Plan {
  return PLANS.find((p) => p.id === id) || PLANS[0];
}

/** The public pricing page shows every plan — Free is the plan most first-time
 *  visitors arrive looking for, and the paid tiers describe themselves in terms
 *  of it ("Everything in Free"). */
export const PRICING_TIERS = PLANS;

/** The in-app upgrade screen omits Free: the reader is already on it. */
export const MARKETING_TIERS = PLANS.filter((p) => p.id !== "free");

/** The entry paid plan, by name. Referenced wherever the UI needs to name the
 *  thing a reader is being asked to buy, so one rename updates every surface.
 *  Must match the Stripe product name ("CompaniesIQ Analyst"). */
export const ENTRY_PAID_PLAN = planById("analyst");
