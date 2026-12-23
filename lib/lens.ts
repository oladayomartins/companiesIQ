// ============================================================
// Lens intelligence — the same company, scored for the question the USER is
// actually asking. A bank, a solicitor, an accountant and an agency all look
// at one Companies House record and need different verdicts from it.
//
// Six models re-weight one shared pool of evidence:
//
//   digital     · agencies, SaaS, IT      → growth + reachability, absence of
//                                           digital presence reads as opportunity
//   banking     · banking, lending, cards → absence of adverse records
//   legal       · legal, KYC              → filing timeliness + governance
//   insurance   · broking, fleet          → classifiable, sizeable exposure
//   accountancy · accountants, bookkeepers→ filing need + no agent on record
//   general     · everyone else           → balanced commercial fit
//
// Key property: the SAME absent datum flips meaning by lens. No website is an
// opportunity to an agency; no filed accounts is a thin file to a bank; no
// agent on record is a warm lead to an accountant.
//
// Every row carries its own weight, state and reason, and rows we cannot
// measure are marked `measured: false` and EXCLUDED from the score rather than
// guessed — the missing weight shows up as lower confidence instead. Pure and
// client-safe (no server-only imports) so the profile UI can call it directly.
//
// This is the ONLY score in the product. The report, Enrich and anything saved
// to a list all call scoreLens(), so one company has one score per lens. What a
// Google lookup finds (website, phone, reviews) is shown but carries no weight:
// only paid reports run that lookup, and a score that moved with the reader's
// plan would be a second answer to the same question.
// ============================================================
import type { Company, Filing, Charge, PSC, Officer } from "@/lib/types";
import type { IntelligenceReport } from "@/lib/analytics";
import type { CompanyEnrichment } from "@/lib/enrichment/types";
import { fmtDate } from "@/lib/format";

export type LensKey = "digital" | "banking" | "legal" | "insurance" | "accountancy" | "general";
export type Tone = "good" | "watch" | "risk" | "muted";
export type Band = "low" | "moderate" | "strong";

/** One weighted line of the score. `pct` drives the bar; `invert` marks a drag. */
export interface LedgerRow {
  label: string;
  weight: number; // % of the model; 0 = shown for information, never scored
  pct: number; // 0..100 — what the bar shows
  state: string; // "Strong", "None yet", "Not checked"
  tone: Tone;
  invert?: boolean; // higher pct = worse (competitive intensity, sector risk)
  measured: boolean; // false → excluded from the score, shown as "not checked"
  reason: string; // the audit line behind the number
}

export interface LensScore {
  lens: LensKey;
  score: number;
  band: Band;
  verdict: string;
  sub: string;
  ledger: LedgerRow[];
  why: string;
  /** Set when the company looks inactive, which caps the score. */
  warning: string | null;
  coverage: number; // % of model weight actually measured
  confidence: "low" | "medium" | "high";
}

// ---- Lens + profile catalogue ----------------------------------------------

export interface LensMeta {
  key: LensKey;
  label: string; // "Digital & marketing"
  short: string; // "Digital" — column headers, fingerprint cell
  tab: string; // the use-case tab label
  tabTitle: string; // "Digital footprint · evidence"
  question: string; // what the tab answers
  desc: string; // one line, shown in the picker
  audience: string; // who this lens is for — "In short · for insurers & brokers"
}

export const LENSES: Record<LensKey, LensMeta> = {
  digital: {
    key: "digital",
    label: "Digital & marketing",
    short: "Digital",
    tab: "Digital",
    tabTitle: "Digital footprint · evidence",
    question: "What does this company's digital presence look like, and what is actually evidenced?",
    desc: "Weights market growth and reachability. For agencies, SaaS and IT sellers.",
    audience: "digital & marketing sellers",
  },
  banking: {
    key: "banking",
    label: "Banking & finance",
    short: "Credit",
    tab: "Credit & exposure",
    tabTitle: "Credit & exposure · evidence",
    question: "What does the public register show about creditworthiness and security — and what is missing?",
    desc: "Weights absence of adverse records, trading history and filed accounts.",
    audience: "banks & lenders",
  },
  legal: {
    key: "legal",
    label: "Legal & compliance",
    short: "Legal",
    tab: "Compliance & legal",
    tabTitle: "Compliance & legal · evidence",
    question: "Is this company filing on time, and is its ownership properly disclosed?",
    desc: "Weights filing timeliness, register standing and governance disclosure.",
    audience: "legal & compliance firms",
  },
  insurance: {
    key: "insurance",
    label: "Insurance",
    short: "Risk",
    tab: "Risk & exposure",
    tabTitle: "Risk & exposure · evidence",
    question: "Can this company's exposure be classified and sized from public data?",
    desc: "Weights trade classification, premises and asset disclosure.",
    audience: "insurers & brokers",
  },
  accountancy: {
    key: "accountancy",
    label: "Accountancy",
    short: "Filing",
    tab: "Filing & service need",
    tabTitle: "Filing & service need · evidence",
    question: "What does this company have to file, when — and is anyone already doing it?",
    desc: "Weights immediate filing need, deadlines and whether an agent is on record.",
    audience: "accountants",
  },
  general: {
    key: "general",
    label: "General opportunity",
    short: "Overall",
    tab: "Commercial fit",
    tabTitle: "Commercial fit · evidence",
    question: "Is this a live, reachable business in a market worth being in?",
    desc: "A balanced model. Nothing weighted toward a specific service.",
    audience: "any seller",
  },
};

const LENS_ORDER: LensKey[] = ["general", "digital", "banking", "legal", "insurance", "accountancy"];

/** What the user sells → which model answers their question. */
export interface Profile {
  key: string;
  label: string;
  lens: LensKey;
  group: string;
}

export const PROFILES: Profile[] = [
  { key: "banking_current", label: "Business banking", lens: "banking", group: "Financial services" },
  { key: "lending", label: "Commercial lending & asset finance", lens: "banking", group: "Financial services" },
  { key: "payments", label: "Payments & merchant services", lens: "banking", group: "Financial services" },
  { key: "insurance_broking", label: "Insurance & broking", lens: "insurance", group: "Financial services" },
  { key: "accountancy", label: "Accountancy & bookkeeping", lens: "accountancy", group: "Professional services" },
  { key: "legal", label: "Legal & corporate services", lens: "legal", group: "Professional services" },
  { key: "kyc", label: "KYC, onboarding & due diligence", lens: "legal", group: "Professional services" },
  { key: "recruitment", label: "Recruitment & staffing", lens: "general", group: "Professional services" },
  { key: "consulting", label: "Consulting & advisory", lens: "general", group: "Professional services" },
  { key: "web_agency", label: "Web & digital marketing agency", lens: "digital", group: "Digital & technology" },
  { key: "saas", label: "SaaS & software sales", lens: "digital", group: "Digital & technology" },
  { key: "it_telecoms", label: "IT support & telecoms", lens: "digital", group: "Digital & technology" },
  { key: "property", label: "Commercial property & leasing", lens: "general", group: "Physical & trade" },
  { key: "fleet", label: "Logistics, fleet & vehicles", lens: "insurance", group: "Physical & trade" },
  { key: "energy", label: "Energy & utilities brokerage", lens: "general", group: "Physical & trade" },
  { key: "supplies", label: "Equipment, stock & office supplies", lens: "general", group: "Physical & trade" },
  { key: "other", label: "Other — not listed", lens: "general", group: "Other" },
];

export const PROFILE_BY_KEY: Record<string, Profile> = Object.fromEntries(PROFILES.map((p) => [p.key, p]));
export const DEFAULT_PROFILE = "other";

export function lensForProfile(profileKey: string | null | undefined): LensKey {
  return PROFILE_BY_KEY[profileKey ?? ""]?.lens ?? "general";
}

// ---- Shared evidence pool ---------------------------------------------------

const DAY = 86_400_000;

export interface LensInput {
  company: Company;
  officers: Officer[];
  filings: Filing[];
  charges: Charge[];
  pscs: PSC[];
  report: IntelligenceReport;
  enrichment: CompanyEnrichment | null;
}

function ageDays(c: Company): number | null {
  if (!c.incorporated) return null;
  const t = Date.parse(c.incorporated);
  return Number.isFinite(t) ? Math.floor((Date.now() - t) / DAY) : null;
}

function daysUntil(iso?: string): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.round((t - Date.now()) / DAY) : null;
}

/** The next statutory deadline, which may already have passed (days < 0). */
export interface Deadline {
  what: "Accounts" | "Confirmation statement";
  days: number;
}

export function soonestDeadline(c: Company): Deadline | null {
  const all: Deadline[] = [];
  const a = daysUntil(c.accounts?.nextDue);
  const cs = daysUntil(c.confirmationStatement?.nextDue);
  if (a != null) all.push({ what: "Accounts", days: a });
  if (cs != null) all.push({ what: "Confirmation statement", days: cs });
  return all.sort((x, y) => x.days - y.days)[0] ?? null;
}

/**
 * A deadline as words. Never prints a negative day count: a date in the past
 * reads "overdue by N days", because "due in −1609 days" is a bug, not a fact.
 */
export function deadlinePhrase(d: Deadline): string {
  const n = Math.abs(d.days).toLocaleString("en-GB");
  if (d.days < 0) return `${d.what} overdue by ${n} day${Math.abs(d.days) === 1 ? "" : "s"}`;
  if (d.days === 0) return `${d.what} due today`;
  return `${d.what} due in ${n} day${d.days === 1 ? "" : "s"}`;
}

// ---- Companies that look abandoned ------------------------------------------

/** Accounts older than this are history, not a picture of the business. A
 *  company filing on time is never more than about 21 months behind. */
export const OLD_ACCOUNTS_DAYS = 730;

export interface Stale {
  what: Deadline["what"];
  days: number; // past due
  level: "late" | "abandoned";
}

/**
 * A live company whose statutory filing is over a year late. Companies House
 * starts striking companies off well before that, so a file this far behind
 * usually means nobody is running the company. Null for anything less.
 */
export function staleFilings(c: Company): Stale | null {
  const next = soonestDeadline(c);
  if (!next || next.days >= -365 || isClosed(c.status)) return null;
  return { what: next.what, days: -next.days, level: next.days < -1095 ? "abandoned" : "late" };
}

/** Days since the period the latest accounts cover, or null when unknown. */
export function accountsAgeDays(c: Company): number | null {
  const d = daysUntil(c.accounts?.lastMadeUpTo);
  return d == null ? null : -d;
}

const isClosed = (s?: string) => ["dissolved", "converted-closed", "closed", "removed"].includes((s ?? "").toLowerCase());

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const isActive = (s?: string) => (s ?? "").toLowerCase() === "active";
const isDistressed = (s?: string) => ["liquidation", "administration", "receivership", "insolvency-proceedings"].includes((s ?? "").toLowerCase());

/** Human age: "3 months", "4 yrs". */
export function shortAge(days: number | null): string {
  if (days == null) return "unknown";
  if (days < 31) return `${Math.max(days, 0)} days`;
  const m = Math.floor(days / 30.44);
  if (m < 12) return `${m} month${m === 1 ? "" : "s"}`;
  const y = Math.floor(days / 365.25);
  return `${y} yr${y === 1 ? "" : "s"}`;
}

const notChecked = (label: string, weight: number, reason: string): LedgerRow => ({
  label,
  weight,
  pct: 0,
  state: "Not checked",
  tone: "muted",
  measured: false,
  reason,
});

// Each signal is computed once and reused across every lens that wants it.
interface Signals {
  marketGrowth: LedgerRow;
  registerStanding: LedgerRow;
  competitiveIntensity: LedgerRow;
  companyMaturity: LedgerRow;
  tradingHistory: LedgerRow;
  digitalPresence: LedgerRow;
  reachability: LedgerRow;
  companyActivity: LedgerRow;
  charges: LedgerRow;
  insolvency: LedgerRow;
  filedAccounts: LedgerRow;
  filingTimeliness: LedgerRow;
  litigation: LedgerRow;
  governance: LedgerRow;
  tradeClass: LedgerRow;
  claims: LedgerRow;
  sectorRisk: LedgerRow;
  premises: LedgerRow;
  assetDisclosure: LedgerRow;
  filingNeed: LedgerRow;
  agentOnRecord: LedgerRow;
  deadline: LedgerRow;
  vat: LedgerRow;
  ledgerComplexity: LedgerRow;
}

// SIC prefixes whose sector carries materially higher physical/liability
// exposure. Coarse and clearly modelled — surfaced as "modelled from SIC".
const HIGH_RISK_SIC = /^(41|42|43|45|46|47|49|50|51|52|53|55|56|10|11|13|14|15|16|17|18|20|21|22|23|24|25|28|33|38|81|86|87|88)/;
// Generic / unclassified SIC codes — the register's "we don't really know".
const VAGUE_SIC = new Set(["74990", "82990", "70229", "99999", "96090", "64209"]);

function buildSignals(input: LensInput): Signals {
  const { company: c, officers, filings, charges, pscs, report, enrichment } = input;
  const days = ageDays(c);
  const years = days == null ? null : days / 365.25;
  const activeDirectors = officers.filter((o) => o.status !== "resigned").length;
  const activePscs = pscs.filter((p) => p.active).length;
  const csDue = daysUntil(c.confirmationStatement?.nextDue);
  const overdue = !!c.accounts?.overdue || !!c.confirmationStatement?.overdue;
  const stale = staleFilings(c);
  const accountsAge = accountsAgeDays(c);
  const oldAccounts = accountsAge != null && accountsAge > OLD_ACCOUNTS_DAYS;
  const hasFiledAccounts = !!c.accounts?.lastMadeUpTo || filings.some((f) => f.type === "AA");
  const recentFilings = filings.filter((f) => (daysUntil(f.date) ?? -9999) > -365).length;

  // --- market ---------------------------------------------------------------
  const growth = report.industry.annualGrowth;
  const marketGrowth: LedgerRow = {
    label: "Market growth",
    weight: 0,
    pct: clamp(50 + growth * 8),
    state: growth >= 3 ? "Strong" : growth >= 1 ? "Steady" : growth >= 0 ? "Flat" : "Declining",
    tone: growth >= 1 ? "good" : growth >= 0 ? "watch" : "risk",
    measured: true,
    reason: `The number of UK ${report.industry.sector.toLowerCase()} businesses is estimated to ${growth >= 0 ? "grow" : "shrink"} ${Math.abs(growth).toFixed(1)}% a year. This counts existing businesses, not new registrations.`,
  };

  const density = report.local.density;
  const densityPct = density === "Very high" ? 92 : density === "High" ? 76 : density === "Moderate" ? 52 : 28;
  const competitiveIntensity: LedgerRow = {
    label: "Competitive intensity",
    weight: 0,
    pct: densityPct,
    state: density,
    tone: densityPct >= 76 ? "risk" : densityPct >= 52 ? "watch" : "good",
    invert: true,
    measured: true,
    reason: `${report.local.inSameIndustry.toLocaleString("en-GB")} comparable companies in ${report.local.region}.`,
  };

  // --- register standing ----------------------------------------------------
  let standingPct = 0;
  const standingBits: string[] = [];
  if (isActive(c.status)) {
    standingPct += 45;
    standingBits.push("active on the register");
  } else if (isDistressed(c.status)) {
    standingBits.push(`status is ${c.status}`);
  }
  if (!overdue) {
    standingPct += 30;
    standingBits.push("nothing overdue");
  } else {
    standingBits.push("a filing is overdue");
  }
  if (activeDirectors > 0) {
    standingPct += 25;
    standingBits.push(`${activeDirectors} director${activeDirectors === 1 ? "" : "s"} appointed`);
  } else {
    standingBits.push("no directors on record");
  }
  const registerStanding: LedgerRow = {
    label: "Register standing",
    weight: 0,
    pct: standingPct,
    state: standingPct >= 90 ? "Clean" : standingPct >= 60 ? "Fair" : "Impaired",
    tone: standingPct >= 90 ? "good" : standingPct >= 60 ? "watch" : "risk",
    measured: true,
    reason: standingBits.join(", ") + ".",
  };

  // --- age / trading --------------------------------------------------------
  const maturityPct = years == null ? 0 : clamp((years / 8) * 100);
  const companyMaturity: LedgerRow = {
    label: "Company maturity",
    weight: 0,
    pct: maturityPct,
    state: shortAge(days),
    tone: maturityPct >= 60 ? "good" : maturityPct >= 25 ? "watch" : "watch",
    measured: days != null,
    reason: days == null ? "No incorporation date on the record." : `Incorporated ${shortAge(days)} ago; scored against an 8-year maturity curve.`,
  };
  const tradingHistory: LedgerRow = {
    ...companyMaturity,
    label: "Trading history",
    state: days != null && days < 400 ? shortAge(days) : shortAge(days),
    tone: maturityPct >= 40 ? "good" : maturityPct >= 15 ? "watch" : "risk",
    reason:
      days == null
        ? "No incorporation date on the record."
        : `${shortAge(days)} of registered history — a lender reads anything under two years as thin.`,
  };

  // --- digital (only credited when a Places lookup actually ran) -------------
  const measuredDigital = !!enrichment && enrichment.gbpPresent !== null;
  const dHits = measuredDigital
    ? [!!enrichment?.websiteUrl, !!enrichment?.gbpPresent, !!enrichment?.reviewCount, !!enrichment?.phone].filter(Boolean).length
    : 0;
  const digitalPresence: LedgerRow = measuredDigital
    ? {
        label: "Digital presence",
        weight: 0,
        pct: clamp((dHits / 4) * 100),
        state: dHits === 0 ? "None found" : dHits >= 3 ? "Established" : "Limited",
        tone: dHits >= 3 ? "good" : dHits === 0 ? "risk" : "watch",
        measured: true,
        reason: `${dHits} of 4 digital signals found (website, Google Business Profile, reviews, phone).`,
      }
    : notChecked("Digital presence", 0, "Website, Google Business Profile, reviews and phone are checked on Pro.");
  const reachability: LedgerRow = measuredDigital
    ? {
        label: "Reachability",
        weight: 0,
        pct: clamp((([!!enrichment?.phone, !!enrichment?.websiteUrl, !!enrichment?.gbpPresent].filter(Boolean).length) / 3) * 100),
        state: enrichment?.phone ? "Phone & web" : enrichment?.websiteUrl ? "Web only" : "Address only",
        tone: enrichment?.phone ? "good" : enrichment?.websiteUrl ? "watch" : "risk",
        measured: true,
        reason: "Contactability from the registered profile and Google Places.",
      }
    : {
        ...notChecked("Reachability", 0, "A registered office is on file; phone and web are checked on Pro."),
        state: "Address only",
      };

  // --- activity -------------------------------------------------------------
  const activityPct = clamp((isActive(c.status) ? 55 : 0) + Math.min(recentFilings, 3) * 15);
  const companyActivity: LedgerRow = {
    label: "Company activity",
    weight: 0,
    pct: activityPct,
    state: activityPct >= 70 ? "Active" : activityPct >= 40 ? "Quiet" : "Dormant-looking",
    tone: activityPct >= 70 ? "good" : activityPct >= 40 ? "watch" : "risk",
    measured: true,
    reason: `${recentFilings} filing${recentFilings === 1 ? "" : "s"} in the last 12 months; status ${c.status}.`,
  };

  // --- adverse records ------------------------------------------------------
  const outstandingCharges = charges.filter((ch) => (ch.status ?? "").toLowerCase().includes("outstanding")).length;
  const chargesRow: LedgerRow = {
    label: "Charges & security",
    weight: 0,
    pct: charges.length === 0 ? 100 : clamp(100 - outstandingCharges * 25),
    state: charges.length === 0 ? "None" : `${outstandingCharges} outstanding`,
    tone: charges.length === 0 ? "good" : outstandingCharges > 1 ? "risk" : "watch",
    measured: true,
    reason:
      charges.length === 0
        ? "No mortgages or charges registered against the company."
        : `${charges.length} charge${charges.length === 1 ? "" : "s"} registered, ${outstandingCharges} outstanding.`,
  };
  const insolvency: LedgerRow = {
    label: "Insolvency flags",
    weight: 0,
    pct: isDistressed(c.status) ? 0 : 100,
    state: isDistressed(c.status) ? c.status : "Clear",
    tone: isDistressed(c.status) ? "risk" : "good",
    measured: true,
    reason: isDistressed(c.status)
      ? `Company status is ${c.status}.`
      : "No insolvency status on the Companies House record.",
  };
  const filedAccounts: LedgerRow = {
    label: "Filed accounts",
    weight: 0,
    pct: !hasFiledAccounts ? 5 : oldAccounts ? 25 : 85,
    state: !hasFiledAccounts ? "None yet" : oldAccounts ? "Out of date" : "On file",
    tone: !hasFiledAccounts || oldAccounts ? "watch" : "good",
    measured: true,
    reason: hasFiledAccounts
      ? c.accounts?.lastMadeUpTo
        ? `The latest accounts cover the period to ${fmtDate(c.accounts.lastMadeUpTo)}${oldAccounts ? `, ${shortAge(accountsAge)} ago, so they say little about the business today` : ""}.`
        : "Accounts are on the register."

      : "No accounts filed yet — normal for a company under 21 months old.",
  };

  // --- compliance -----------------------------------------------------------
  const timelinessPct = overdue ? 20 : hasFiledAccounts || (csDue ?? 999) < 365 ? 92 : 70;
  const filingTimeliness: LedgerRow = {
    label: "Filing timeliness",
    weight: 0,
    pct: timelinessPct,
    state: overdue ? "Overdue" : timelinessPct >= 90 ? "On time" : "Nothing due yet",
    tone: overdue ? "risk" : timelinessPct >= 90 ? "good" : "watch",
    measured: true,
    reason: overdue
      ? "At least one statutory filing is past its due date."
      : "No filing is past its due date on the register.",
  };
  const litigation = notChecked(
    "Litigation found",
    0,
    "Court and Gazette notices are not yet connected to this profile."
  );
  const govPct = clamp((activePscs > 0 ? 60 : 0) + (activeDirectors > 0 ? 40 : 0));
  const governance: LedgerRow = {
    label: "Governance disclosure",
    weight: 0,
    pct: govPct,
    state: activePscs > 0 ? "Complete" : activeDirectors > 0 ? "Minimal" : "Absent",
    tone: govPct >= 90 ? "good" : govPct >= 40 ? "watch" : "risk",
    measured: true,
    reason:
      activePscs > 0
        ? `${activePscs} person${activePscs === 1 ? "" : "s"} with significant control on record.`
        : "No PSC statement filed — normal within the first 14 weeks.",
  };

  // --- exposure -------------------------------------------------------------
  const primary = c.sicCodes[0] ?? "";
  const vague = VAGUE_SIC.has(primary) || !primary;
  const tradeClass: LedgerRow = {
    label: "Trade class clarity",
    weight: 0,
    pct: vague ? 30 : c.sicCodes.length > 1 ? 70 : 84,
    state: vague ? "Generic" : "Defined",
    tone: vague ? "watch" : "good",
    measured: true,
    reason: vague
      ? `SIC ${primary || "not stated"} is a catch-all code — the actual trade cannot be read from the register.`
      : `SIC ${primary} — ${c.primaryClassification?.category ?? "classified"}.`,
  };
  const claims = notChecked("Claims history", 0, "No claims register is connected to this profile.");
  const riskyTrade = HIGH_RISK_SIC.test(primary);
  const sectorRisk: LedgerRow = {
    label: "Sector risk",
    weight: 0,
    pct: riskyTrade ? 70 : 35,
    state: riskyTrade ? "Elevated" : "Standard",
    tone: riskyTrade ? "watch" : "good",
    invert: true,
    measured: true,
    reason: `Modelled from SIC ${primary || "—"}: ${riskyTrade ? "a trade with physical or liability exposure" : "no elevated physical exposure indicated"}.`,
  };
  const premises: LedgerRow = {
    label: "Premises identified",
    weight: 0,
    pct: c.address?.postcode ? 40 : 10,
    state: c.address?.postcode ? "Registered office only" : "None on file",
    tone: c.address?.postcode ? "watch" : "risk",
    measured: true,
    reason: "Companies House holds a registered office, which is not necessarily a trading address.",
  };
  const assetDisclosure: LedgerRow = {
    label: "Asset disclosure",
    weight: 0,
    pct: hasFiledAccounts ? (oldAccounts ? 25 : 60) : charges.length ? 35 : 10,
    state: hasFiledAccounts ? (oldAccounts ? "Out of date" : "In accounts") : charges.length ? "Charges only" : "None",
    tone: hasFiledAccounts ? (oldAccounts ? "watch" : "good") : "risk",
    measured: true,
    reason: hasFiledAccounts
      ? oldAccounts
        ? `The latest balance sheet is ${shortAge(accountsAge)} old, too old to size exposure against.`
        : "Filed accounts disclose a balance sheet to size exposure against."
      : "Nothing public discloses assets — exposure cannot be sized from the register.",
  };

  // --- service need ---------------------------------------------------------
  const next = soonestDeadline(c);
  const soonest = next?.days ?? null;
  const passed = soonest != null && soonest < 0;
  // Late work is a lead; years of it is an empty company.
  const needPct = stale ? (stale.level === "abandoned" ? 5 : 35) : overdue ? 95 : soonest == null ? 40 : soonest <= 60 ? 88 : soonest <= 180 ? 62 : 45;
  const filingNeed: LedgerRow = {
    label: "Filing need",
    weight: 0,
    pct: needPct,
    state: overdue || passed ? "Overdue" : soonest != null && soonest <= 60 ? "Immediate" : soonest != null ? "Scheduled" : "Unknown",
    tone: needPct >= 80 ? "good" : "watch",
    measured: true,
    reason: stale
      ? `${deadlinePhrase(next!)}. A company this far behind has usually stopped trading.`
      : overdue
      ? "A statutory filing is already overdue, so there is work to do now."
      : next
        ? `${deadlinePhrase(next)}.`
        : "No filing dates published yet.",
  };
  const agentOnRecord = notChecked(
    "Agent on record",
    0,
    "Whether an accountant already files for this company is not published by Companies House."
  );
  const deadline: LedgerRow = {
    label: "Deadline proximity",
    weight: 0,
    pct: soonest == null ? 30 : stale ? needPct : clamp(100 - Math.min(soonest, 365) / 3.65),
    state: soonest == null ? "Unknown" : passed ? "Overdue" : `${soonest.toLocaleString("en-GB")} days`,
    tone: soonest != null && soonest <= 60 ? "good" : "watch",
    measured: soonest != null,
    reason: next ? `${deadlinePhrase(next)}.` : "No due dates on the register yet.",
  };
  const vat = notChecked("VAT registration", 0, "HMRC VAT status is not connected to this profile.");
  const complexity = activeDirectors + activePscs + charges.length;
  const ledgerComplexity: LedgerRow = {
    label: "Ledger complexity",
    weight: 0,
    pct: clamp(20 + complexity * 12),
    state: complexity <= 2 ? "Simple" : complexity <= 5 ? "Moderate" : "Complex",
    tone: "watch",
    measured: true,
    reason: `${activeDirectors} director${activeDirectors === 1 ? "" : "s"}, ${activePscs} PSC${activePscs === 1 ? "" : "s"}, ${charges.length} charge${charges.length === 1 ? "" : "s"}.`,
  };

  return {
    marketGrowth,
    registerStanding,
    competitiveIntensity,
    companyMaturity,
    tradingHistory,
    digitalPresence,
    reachability,
    companyActivity,
    charges: chargesRow,
    insolvency,
    filedAccounts,
    filingTimeliness,
    litigation,
    governance,
    tradeClass,
    claims,
    sectorRisk,
    premises,
    assetDisclosure,
    filingNeed,
    agentOnRecord,
    deadline,
    vat,
    ledgerComplexity,
  };
}

// ---- The six models ---------------------------------------------------------

type Weighted = [keyof Signals, number];

const MODELS: Record<LensKey, { rows: Weighted[]; why: string }> = {
  digital: {
    rows: [
      ["marketGrowth", 33],
      ["registerStanding", 28],
      ["competitiveIntensity", 22],
      ["companyMaturity", 17],
      ["digitalPresence", 0],
    ],
    why: "Market growth (33%), register standing (28%) and maturity (17%) lift the score; competitive intensity (22%) holds it down. Digital presence is shown beside the score but not counted in it.",
  },
  banking: {
    rows: [
      ["registerStanding", 20],
      ["charges", 20],
      ["insolvency", 15],
      ["tradingHistory", 25],
      ["filedAccounts", 20],
    ],
    why: "Absence of adverse records — register standing, charges and insolvency flags — carries 55% of the weight. Trading history (25%) and filed accounts (20%) are unscoreable on a young company, which caps the score in the middle band.",
  },
  legal: {
    rows: [
      ["filingTimeliness", 30],
      ["litigation", 25],
      ["registerStanding", 20],
      ["charges", 5],
      ["governance", 20],
    ],
    why: "Filing timeliness (30%), absence of litigation (25%) and clean register standing (20%) dominate. Governance disclosure (20%) reads the PSC register; charges (5%) are a minor signal here.",
  },
  insurance: {
    rows: [
      ["tradeClass", 35],
      ["claims", 20],
      ["sectorRisk", 10],
      ["premises", 15],
      ["assetDisclosure", 20],
    ],
    why: "Trade classification (35%) decides whether exposure can be categorised at all. Claims history (20%), asset disclosure (20%) and premises (15%) size it; sector risk (10%) suppresses. Empty rows mean exposure cannot be sized from public data.",
  },
  accountancy: {
    rows: [
      ["filingNeed", 35],
      ["agentOnRecord", 25],
      ["deadline", 20],
      ["vat", 5],
      ["ledgerComplexity", 15],
    ],
    why: "Immediate filing need (35%) and no agent on record (25%) are the demand signals that drive this model. Deadline proximity (20%) and ledger complexity (15%) moderate it.",
  },
  general: {
    rows: [
      ["marketGrowth", 31],
      ["companyActivity", 31],
      ["competitiveIntensity", 19],
      ["companyMaturity", 19],
      ["reachability", 0],
    ],
    why: "A balanced model: market growth (31%), company activity (31%), competition (19%) and maturity (19%). Nothing is weighted toward a specific service. How easy the company is to reach is shown beside the score but not counted in it.",
  },
};

/** What each scored signal means, in words a visitor who has never seen a report
 *  can follow. Signals missing from this map are the ones no source feeds yet
 *  (agent on record, VAT, litigation, claims) or that carry no weight: they are left out of every score,
 *  so they are left out of anything that explains the score too. */
const PLAIN_SIGNAL: Partial<Record<keyof Signals, string>> = {
  marketGrowth: "How fast its market is growing",
  registerStanding: "Active, with nothing overdue",
  competitiveIntensity: "How few rivals are nearby",
  companyMaturity: "How long it has existed",
  tradingHistory: "Years of trading history",
  companyActivity: "Recent filings",
  charges: "Loans secured against it",
  insolvency: "No insolvency on record",
  filedAccounts: "Accounts on file",
  filingTimeliness: "Files on time",
  governance: "Owners properly disclosed",
  tradeClass: "How clearly its trade is stated",
  sectorRisk: "How low-risk its trade is",
  premises: "An address on file",
  assetDisclosure: "Assets shown in its accounts",
  filingNeed: "A filing due soon, or overdue",
  deadline: "Days to the next deadline",
  ledgerComplexity: "Directors, owners and charges",
};

/** The model for a lens as shares of the score that is actually computed:
 *  scoreLens divides by measured weight only, so these are rescaled the same way. */
export function lensWeights(lens: LensKey): { label: string; share: number }[] {
  const rows = MODELS[lens].rows.filter(([key, w]) => w > 0 && PLAIN_SIGNAL[key]);
  const total = rows.reduce((n, [, w]) => n + w, 0);
  return rows
    .map(([key, w]) => ({ label: PLAIN_SIGNAL[key]!, share: Math.round((w / total) * 100) }))
    .sort((a, b) => b.share - a.share);
}

// Verdict language differs per lens — a solicitor is not shopping for
// "opportunity", and a broker is not shopping for a "lead".
const VERDICTS: Record<LensKey, Record<Band, [string, string]>> = {
  digital: {
    low: ["Low opportunity", "Little to work with on current evidence"],
    moderate: ["Moderate opportunity", "Worth monitoring, not yet worth pursuing"],
    strong: ["Strong opportunity", "A live prospect on current evidence"],
  },
  banking: {
    low: ["Adverse records present", "The register shows something to price in"],
    moderate: ["Thin file, low exposure", "Nothing adverse, but little history to lend against"],
    strong: ["Established, clean file", "Trading history and a clean register"],
  },
  legal: {
    low: ["Compliance concerns", "Filings or disclosure are behind"],
    moderate: ["Partial disclosure", "Filing on time, but ownership is not fully disclosed"],
    strong: ["Clean compliance record", "Filed on time with ownership disclosed"],
  },
  insurance: {
    low: ["Unquantified exposure", "Public data cannot size this risk"],
    moderate: ["Partly classifiable", "The trade is clear; the assets are not"],
    strong: ["Classifiable exposure", "Trade, premises and assets are all readable"],
  },
  accountancy: {
    low: ["Low service need", "Nothing due and nothing outstanding"],
    moderate: ["Service need building", "Deadlines approaching but not imminent"],
    strong: ["High service need", "Statutory work is due and no agent is evident"],
  },
  general: {
    low: ["Limited commercial fit", "Quiet on the register or in a weak market"],
    moderate: ["Early but active", "A live business, still light on evidence"],
    strong: ["Strong commercial fit", "Active, established and in a growing market"],
  },
};

function bandOf(score: number): Band {
  return score >= 67 ? "strong" : score >= 34 ? "moderate" : "low";
}

// The most a company can score, whatever it sells to, once it looks inactive.
const CAPS = { late: 33, abandoned: 15, closed: 5 };

function inactive(c: Company): { cap: number; verdict: [string, string]; warning: string } | null {
  if (isClosed(c.status)) {
    return {
      cap: CAPS.closed,
      verdict: ["No longer on the register", "This company has been closed"],
      warning: `This company has been closed, so its score is held at ${CAPS.closed} or below.`,
    };
  }
  const stale = staleFilings(c);
  if (!stale) return null;
  const cap = CAPS[stale.level];
  const late = deadlinePhrase({ what: stale.what, days: -stale.days });
  return {
    cap,
    verdict: [stale.level === "abandoned" ? "Probably not trading" : "May not be trading", late],
    warning: `${late}. A company this far behind has usually stopped trading, so its score is held at ${cap} or below.`,
  };
}

/** Score one company through one lens. */
export function scoreLens(input: LensInput, lens: LensKey): LensScore {
  const signals = buildSignals(input);
  const model = MODELS[lens];

  const ledger: LedgerRow[] = model.rows.map(([key, weight]) => ({ ...signals[key], weight }));

  let weighted = 0;
  let measuredWeight = 0;
  for (const row of ledger) {
    if (!row.measured) continue;
    measuredWeight += row.weight;
    weighted += (row.invert ? 100 - row.pct : row.pct) * row.weight;
  }
  const quiet = inactive(input.company);
  const score = Math.min(measuredWeight === 0 ? 0 : clamp(weighted / measuredWeight), quiet?.cap ?? 100);
  const coverage = Math.round(measuredWeight);
  const band = bandOf(score);
  const [verdict, sub] = quiet?.verdict ?? VERDICTS[lens][band];

  return {
    lens,
    score,
    band,
    verdict,
    sub,
    ledger,
    why: model.why,
    warning: quiet?.warning ?? null,
    coverage,
    confidence: coverage >= 85 ? "high" : coverage >= 60 ? "medium" : "low",
  };
}
