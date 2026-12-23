// ============================================================
// Lens narrative — what the scored evidence MEANS for the lens the user picked.
//
// Everything here is derived from the same evidence pool as the score, so the
// prose can never disagree with the ledger. Deterministic by design: this is a
// crawlable page, so there is no per-render model call and nothing that could
// hallucinate a fact the register doesn't hold. The shape matches what an LLM
// brief would return, so swapping in a cached Haiku brief later is a drop-in.
// ============================================================
import type { LensInput, LensKey, LensScore, LedgerRow, Tone } from "@/lib/lens";
import { LENSES, shortAge, soonestDeadline, deadlinePhrase, staleFilings } from "@/lib/lens";
import { fmtDate } from "@/lib/format";
import { slugify } from "@/lib/slug";

export interface BriefPoint {
  n: string;
  title: string;
  text: string;
  tone: Tone;
}
export interface Brief {
  prose: string;
  points: BriefPoint[];
}

export interface EvidenceRow {
  title: string;
  sub: string;
  state: string;
  tone: Tone;
}

export interface NextAction {
  n: string;
  label: string;
  cta: string;
  href: string;
  /** One line on why this step is worth doing. */
  why?: string;
}

export interface LensCard {
  label: string;
  flag: string;
  flagTone: Tone;
  headline: string;
  rows: { k: string; v: string }[];
  note: string;
  cta: { label: string; href: string };
  source: string;
}

const DAY = 86_400_000;
const ageDays = (iso?: string): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor((Date.now() - t) / DAY) : null;
};
const num = (n: number) => n.toLocaleString("en-GB");
const pc = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;

/** Pull a row out of a scored ledger by label. */
function row(score: LensScore, label: string) {
  return score.ledger.find((r) => r.label === label);
}

// ---- The brief --------------------------------------------------------------

export function buildBrief(input: LensInput, score: LensScore): Brief {
  const { company: c, report } = input;
  const lens = LENSES[score.lens];
  const age = ageDays(c.incorporated);
  const sector = report.industry.sector.toLowerCase();
  const region = report.local.region;
  const growth = report.industry.annualGrowth;
  const regionalAhead = report.regional.regionalGrowth > report.regional.nationalGrowth;

  const stage = age == null ? "a company" : age < 400 ? "An early-stage" : age < 1825 ? "An established" : "A long-standing";
  // The one thing to know first, when there is one: it may not be trading.
  const prose =
    (score.warning ? `${score.warning} ` : "") +
    `${stage} ${sector} business in ${region}, ` +
    `in a market where the number of businesses is estimated to ${growth >= 0 ? "grow" : "shrink"} ${Math.abs(growth).toFixed(1)}% a year nationally` +
    `${regionalAhead ? ", and faster in this region" : ""}. ` +
    briefTail(input, score);

  return { prose: prose.trim(), points: buildPoints(input, score) };
}

function briefTail(input: LensInput, score: LensScore): string {
  if (score.warning) return "";
  const unmeasured = score.ledger.filter((r) => !r.measured).length;
  switch (score.lens) {
    case "digital": {
      const d = row(score, "Digital presence");
      if (d && !d.measured) return "Digital signals have not been checked on this profile, and they are not part of the score.";
      return d && d.pct < 50
        ? "Most digital signals are absent — for an agency that reads as unclaimed territory rather than a warning."
        : "The digital footprint is already established, so the opening is service quality rather than presence.";
    }
    case "banking":
      return (row(score, "Filed accounts")?.pct ?? 0) > 50
        ? "There is a filed balance sheet to underwrite against and nothing adverse on the register."
        : "Nothing adverse is on the register, but there are no filed accounts to underwrite against yet.";
    case "legal": {
      const disclosed = row(score, "Governance disclosure")?.state === "Complete";
      if (row(score, "Filing timeliness")?.state === "Overdue")
        return disclosed
          ? "Ownership is disclosed, but at least one statutory filing is overdue."
          : "At least one statutory filing is overdue, and ownership is not yet fully disclosed on the PSC register.";
      return disclosed
        ? "Ownership is disclosed and filings are current."
        : "Filings are current, but ownership is not yet fully disclosed on the PSC register.";
    }
    case "insurance":
      return row(score, "Trade class clarity")?.state === "Defined"
        ? "The trade is classifiable, but nothing public discloses assets, so exposure cannot be sized from the register alone."
        : "The registered trade is a catch-all code, so exposure cannot be categorised from public data.";
    case "accountancy":
      return (row(score, "Filing need")?.pct ?? 0) >= 80
        ? "Statutory work is due and nothing indicates an agent is already on record."
        : "Deadlines are still some way out, so this is a pipeline entry rather than an immediate approach.";
    default:
      return unmeasured
        ? "Some signals are unchecked on this profile, so treat the score as indicative."
        : "Every signal in the model was measurable for this company.";
  }
}

function buildPoints(input: LensInput, score: LensScore): BriefPoint[] {
  const { report } = input;
  const out: BriefPoint[] = [];
  const growth = report.industry.annualGrowth;
  const regionalAhead = report.regional.regionalGrowth > report.regional.nationalGrowth;

  out.push({
    n: "01",
    title: growth >= 0 ? "Market opportunity" : "Market headwind",
    text: `Number of businesses in the sector: ${pc(growth)} a year nationally, ${pc(report.regional.regionalGrowth)} in ${report.local.region} (estimates). New registrations are counted separately, on the industry page.`,
    tone: growth >= 1 ? "good" : growth >= 0 ? "watch" : "risk",
  });

  // The second point is the lens's own headline weakness.
  const digital = score.lens === "digital" ? row(score, "Digital presence") : undefined;
  const weakest = digital?.measured && digital.pct < 50 ? digital : weakestRow(score);
  if (score.warning) {
    out.push({ n: "02", title: score.verdict, text: score.warning, tone: "risk" });
  } else if (weakest) {
    out.push({
      n: "02",
      title: gapTitle(score.lens, weakest.label),
      text: weakest.reason,
      tone: weakest.tone === "good" ? "good" : "watch",
    });
  }

  out.push({
    n: "03",
    title: "Competitive risk",
    text: `${num(report.local.inSameIndustry)} comparable companies in ${report.local.region}; five-year survival across the sector is ${report.survival.fiveYear.toFixed(1)}%.`,
    tone: report.local.density === "Very high" || report.local.density === "High" ? "risk" : "watch",
  });

  return out;
}

/**
 * The measured row dragging the score down most — the brief's point 02 and the
 * score card's "Weakest point" read this one function so they can never
 * disagree. Never the competition row: point 03 is always about competition,
 * and two paraphrases of one fact read as padding. Unmeasured rows are not
 * weaknesses; they are excluded from the score.
 */
export function weakestRow(score: LensScore): LedgerRow | null {
  const measured = score.ledger.filter((r) => r.measured && r.weight > 0 && !/competit/i.test(r.label));
  return [...measured].sort((a, b) => (a.invert ? 100 - a.pct : a.pct) - (b.invert ? 100 - b.pct : b.pct))[0] ?? null;
}

// Only the lens's signature dimension earns a headline of its own — renaming
// whatever happens to score lowest produces non-sequiturs like
// "Service trigger: 1 director, 1 PSC, 0 charges".
const GAP_TITLES: Partial<Record<LensKey, Record<string, string>>> = {
  digital: { "Digital presence": "Digital gap" },
  banking: { "Filed accounts": "Underwriting gap", "Trading history": "Thin file" },
  legal: { "Governance disclosure": "Disclosure gap" },
  insurance: { "Asset disclosure": "Exposure gap", "Trade class clarity": "Classification gap" },
  accountancy: { "Filing need": "Service trigger", "Deadline proximity": "Deadline" },
};

function gapTitle(lens: LensKey, label: string): string {
  return GAP_TITLES[lens]?.[label] ?? label;
}

// ---- The lens tab: what is actually evidenced -------------------------------

export function buildEvidence(input: LensInput, score: LensScore): EvidenceRow[] {
  return score.ledger.map((r) => ({
    title: r.label,
    sub: r.reason,
    state: r.measured ? r.state : "Not checked",
    tone: r.measured ? r.tone : "muted",
  }));
}

/** Which providers this company's evidence is commonly relevant to, from THIS lens. */
export function relevantTo(input: LensInput, lens: LensKey): string[] {
  const { company: c, charges, pscs } = input;
  const age = ageDays(c.incorporated);
  const young = age != null && age < 550;
  const out: string[] = [];
  switch (lens) {
    case "digital":
      out.push("Web & brand", "Local SEO", "Paid acquisition", "CRM & automation");
      break;
    case "banking":
      out.push("Business current account", young ? "Startup lending" : "Working capital", "Merchant acquiring");
      if (charges.length) out.push("Refinancing");
      break;
    case "legal":
      out.push("Company secretarial", "PSC & register maintenance", "Contract templates");
      if (!pscs.filter((p) => p.active).length) out.push("Beneficial-ownership review");
      break;
    case "insurance":
      out.push("Employers' liability", "Public liability", "Professional indemnity");
      if (/^(49|50|51|52)/.test(c.sicCodes[0] ?? "")) out.push("Fleet & goods in transit");
      break;
    case "accountancy":
      out.push("Statutory accounts", "Confirmation statement", "Bookkeeping", young ? "First-year setup" : "Tax planning");
      break;
    default:
      out.push("Business banking", "Insurance", "Accountancy", "IT & telecoms");
  }
  return out;
}

// ---- Recommended next steps -------------------------------------------------

export function buildActions(input: LensInput, score: LensScore, opts: { unlocked: boolean }): NextAction[] {
  const { company: c, report } = input;
  const sectorHref = c.primaryClassification?.sector ? `/industry/${slugify(c.primaryClassification.sector)}` : "/app/industries";
  const regionHref = c.geo?.region && c.geo.region !== "Unknown" ? `/market/${slugify(c.geo.region)}` : "/app/markets";
  const out: NextAction[] = [];
  const push = (label: string, cta: string, href: string, why?: string) =>
    out.push({ n: String(out.length + 1).padStart(2, "0"), label, cta, href, why });

  const next = soonestDeadline(c);
  if (score.warning) push("Check it is still trading before you spend time on it", "Open the register record", "#records", score.warning);

  switch (score.lens) {
    case "digital":
      push("No confirmed website or Google Business Profile on this record", "Run a digital check", opts.unlocked ? "/app/enrich" : "/pricing", "Confirms the gap before you spend time pitching.");
      push(`Track new ${report.industry.sector.toLowerCase()} registrations in ${report.local.region}`, "Set a sector alert", "/app/alerts", "New businesses need a website in their first months.");
      break;
    case "banking":
      push(c.accounts?.lastMadeUpTo ? "Filed accounts date quickly" : "No filed accounts to underwrite against yet", c.accounts?.lastMadeUpTo ? "Watch for the next accounts" : "Watch for first accounts", "/app/alerts", "You'll be told the day they file.");
      push("Nothing adverse on the register today", "Monitor for charges", "/app/alerts", "Catch any new security registered by another lender.");
      break;
    case "legal":
      push("Confirm the PSC position before onboarding", "Open the register record", "#records", "Check the declared owners match who you speak to.");
      push("Filing dates are the cheapest compliance tripwire", "Set a filing alert", "/app/alerts", "You'll know before the next notice lands.");
      break;
    case "insurance":
      push("Exposure cannot be sized from public data alone", "Review the evidence", "#lens", "Premises and assets aren't public — you'll need them to quote.");
      push("Trade class is the strongest public signal here", "Compare sector peers", "#competitors", "Start from the standard policy for this trade.");
      break;
    case "accountancy":
      push(
        next ? (next.days < 0 ? deadlinePhrase(next) : `Next statutory deadline: ${deadlinePhrase(next).toLowerCase()}`) : "No published deadlines yet",
        "Set a filing alert",
        "/app/alerts",
        next && next.days < 0 ? (staleFilings(c) ? "You'll hear if it files again or is struck off." : "Every week of delay raises the risk of a strike-off.") : "You'll hear before the deadline, not after it."
      );
      push("No evidence of an agent already on record", "Add to prospect list", opts.unlocked ? "/app/prospects" : "/pricing", "Companies House can't confirm it either way — ask on the call.");
      break;
    default:
      push("Keep this company on the radar", "Add to a watchlist", opts.unlocked ? "/app/watchlists" : "/pricing", "You'll hear when it files or its status changes.");
      push(`See how ${report.local.region} compares`, "Open the market", regionHref, "Regional growth and density put this company in context.");
  }
  push(`Build a list from ${num(report.local.inSameIndustry)} comparable companies`, "Open the sector", sectorHref, "Same industry, same region.");
  return out;
}

// ---- The lens-specific intelligence card ------------------------------------

export function buildLensCard(input: LensInput, score: LensScore): LensCard {
  const { company: c, charges, pscs, officers, report } = input;
  const lens = LENSES[score.lens];
  const age = ageDays(c.incorporated);
  const accountsDue = c.accounts?.nextDue;
  const csDue = c.confirmationStatement?.nextDue;
  const activePscs = pscs.filter((p) => p.active).length;
  const activeDirectors = officers.filter((o) => o.status !== "resigned").length;

  const base = {
    label: lens.label,
    cta: { label: `Open ${lens.tab.toLowerCase()}`, href: "#lens" },
  };

  switch (score.lens) {
    case "digital": {
      const d = row(score, "Digital presence");
      return {
        ...base,
        label: "Digital opportunity",
        flag: d?.measured ? (d.pct < 50 ? "Unclaimed" : "Established") : "Not checked",
        flagTone: d?.measured ? (d.pct < 50 ? "good" : "watch") : "muted",
        headline: d?.measured ? `${Math.round((d.pct / 100) * 4)} of 4 signals` : "Not checked",
        rows: [
          { k: "Website", v: input.enrichment?.websiteUrl ? "Found" : d?.measured ? "None found" : "Not checked" },
          { k: "Google Business Profile", v: input.enrichment?.gbpPresent ? "Found" : d?.measured ? "None found" : "Not checked" },
          { k: "Reviews", v: input.enrichment?.reviewCount ? `${input.enrichment.reviewCount}` : d?.measured ? "None found" : "Not checked" },
          { k: "Public phone", v: input.enrichment?.phone ? "Found" : d?.measured ? "None found" : "Not checked" },
        ],
        note: d?.measured
          ? "Absence of evidence is not confirmed absence — it means nothing was found at the registered identity."
          : "Digital presence is measured with a Google Places lookup on Pro, so public crawls never burn the quota.",
        source: "Google Places",
      };
    }
    case "banking":
      return {
        ...base,
        label: "Credit & exposure",
        flag: charges.length ? "Security registered" : "No security",
        flagTone: charges.length ? "watch" : "good",
        headline: charges.length ? `${charges.length} charge${charges.length === 1 ? "" : "s"}` : "Clean register",
        rows: [
          { k: "Charges registered", v: charges.length ? String(charges.length) : "None" },
          { k: "Filed accounts", v: c.accounts?.lastMadeUpTo ? fmtDate(c.accounts.lastMadeUpTo) : "None yet" },
          { k: "Trading history", v: shortAge(age) },
          { k: "Insolvency status", v: row(score, "Insolvency flags")?.state ?? "—" },
        ],
        note: "Nothing here is a credit decision — it is what the public register does and does not disclose.",
        source: "Companies House",
      };
    case "legal":
      return {
        ...base,
        label: "Compliance & legal",
        flag: c.accounts?.overdue || c.confirmationStatement?.overdue ? "Overdue" : "Current",
        flagTone: c.accounts?.overdue || c.confirmationStatement?.overdue ? "risk" : "good",
        headline: activePscs ? "Ownership disclosed" : "PSC not filed",
        rows: [
          { k: "Accounts next due", v: accountsDue ? fmtDate(accountsDue) : "—" },
          { k: "Confirmation statement", v: csDue ? fmtDate(csDue) : "—" },
          { k: "PSCs on record", v: activePscs ? String(activePscs) : "None" },
          { k: "Directors", v: String(activeDirectors) },
        ],
        note: "A missing PSC statement is normal within 14 weeks of incorporation — after that it is a disclosure gap.",
        source: "Companies House",
      };
    case "insurance":
      return {
        ...base,
        label: "Risk & exposure",
        flag: row(score, "Sector risk")?.state ?? "Standard",
        flagTone: row(score, "Sector risk")?.state === "Elevated" ? "watch" : "good",
        headline: row(score, "Trade class clarity")?.state === "Defined" ? "Trade classifiable" : "Trade generic",
        rows: [
          { k: "SIC code", v: c.sicCodes[0] ?? "—" },
          { k: "Trade", v: c.primaryClassification?.category ?? "—" },
          { k: "Premises", v: c.address?.postcode ? "Registered office" : "None on file" },
          { k: "Asset disclosure", v: row(score, "Asset disclosure")?.state ?? "—" },
        ],
        note: "A registered office is not a trading address. Sizing exposure needs evidence the register does not hold.",
        source: "Companies House · SIC",
      };
    case "accountancy": {
      const next = soonestDeadline(c);
      const late = !!c.accounts?.overdue || (next != null && next.days < 0);
      return {
        ...base,
        label: "Filing & service need",
        flag: late ? "Overdue" : next != null && next.days <= 60 ? "Immediate" : "Scheduled",
        flagTone: late ? "risk" : next != null && next.days <= 60 ? "good" : "watch",
        headline: next ? (next.days < 0 ? `${Math.abs(next.days).toLocaleString("en-GB")} days overdue` : `${next.days.toLocaleString("en-GB")} days`) : "No dates yet",
        rows: [
          { k: "Accounts next due", v: accountsDue ? fmtDate(accountsDue) : "—" },
          { k: "Confirmation statement", v: csDue ? fmtDate(csDue) : "—" },
          { k: "Ledger complexity", v: row(score, "Ledger complexity")?.state ?? "—" },
          { k: "Agent on record", v: "Not published" },
        ],
        note: "Companies House does not publish who files on a company's behalf, so an agent can never be ruled out from the register.",
        source: "Companies House",
      };
    }
    default:
      return {
        ...base,
        label: "Commercial fit",
        flag: score.band === "strong" ? "Strong" : score.band === "moderate" ? "Moderate" : "Limited",
        flagTone: score.band === "strong" ? "good" : score.band === "moderate" ? "watch" : "risk",
        headline: `${score.score}/100`,
        rows: [
          { k: "Status", v: c.status.charAt(0).toUpperCase() + c.status.slice(1) },
          { k: "Age", v: shortAge(age) },
          { k: "Businesses in sector", v: `${pc(report.industry.annualGrowth)} a year (est.)` },
          { k: "Regional density", v: report.local.density },
        ],
        note: "A balanced read. Pick the lens that matches what you sell and every number on this page re-weights.",
        source: "Companies House · ONS",
      };
  }
}

// ---- Copy pass: what to ask, what it means ----------------------------------
//
// Static strings keyed by lens + ledger label (the labels in lib/lens.ts —
// never rename those; look-ups depend on them). Each "ask" is something the
// reader can confirm on a first call, phrased so it is true whatever this
// particular company's record says. No model calls; nothing company-specific
// is asserted here.

export const ASKS: Record<LensKey, Record<string, string>> = {
  general: {
    "Market growth": "Ask: is trade up for them this year?",
    "Company activity": "Ask: are they still actively trading from this address?",
    Reachability: "Check: search the name and town before you call.",
    "Competitive intensity": "Ask: what makes customers choose them over rivals nearby?",
    "Company maturity": "Ask: how long has the current owner run it?",
  },
  digital: {
    "Market growth": "Pitch growth: more local competitors are going online.",
    "Register standing": "Ask: are they up to date with Companies House?",
    "Competitive intensity": "Show them the rivals who appear above them in search.",
    "Company maturity": "Ask: where do most customers come from today?",
    "Digital presence": "Check: search the name and postcode before you pitch.",
  },
  banking: {
    "Register standing": "Ask: why were any filings missed?",
    "Charges & security": "Ask: any existing finance that isn't on the register?",
    "Insolvency flags": "Confirm: no CCJs against the company or its directors.",
    "Trading history": "Ask: how many of those years were actively trading?",
    "Filed accounts": "Ask for 12 months of bank statements or management accounts.",
  },
  legal: {
    "Filing timeliness": "Lead with: “we can bring your filings up to date.”",
    "Litigation found": "Ask: any disputes or claims open?",
    "Register standing": "Ask: who handles their Companies House filings?",
    "Charges & security": "Ask: any security they've given that you should review?",
    "Governance disclosure": "Confirm the PSC details are still accurate.",
  },
  insurance: {
    "Trade class clarity": "Confirm on the call: what exactly do they do day to day?",
    "Claims history": "Ask: any claims in the last five years?",
    "Sector risk": "Ask: do they hold customer goods or vehicles on site?",
    "Premises identified": "Ask: where do they trade from, and is it owned or rented?",
    "Asset disclosure": "Ask: roughly what are their stock, tools and vehicles worth?",
  },
  accountancy: {
    "Filing need": "Lead with the next filing they have to make, and the date.",
    "Agent on record": "Ask: who looks after your books today?",
    "Deadline proximity": "Offer a fixed-fee package to meet the next deadline.",
    "VAT registration": "Ask: are they VAT registered?",
    "Ledger complexity": "Price it from the directors, owners and charges on record.",
  },
};

/** "What this means for you" — one line per lens, under the filing status. */
export function soWhat(lens: LensKey, f: { late: boolean; filed: boolean; warning?: string | null }): string {
  if (f.warning) return `${f.warning} Check it is still trading first.`;
  switch (lens) {
    case "digital":
      return f.late
        ? "Not a blocker for a website sale, but it hints at stretched admin — agree a deposit up front."
        : "Filings are in order, so the conversation can stay on growth rather than housekeeping.";
    case "banking":
      return f.filed
        ? "There are filed accounts to read; check the date they were made up to before relying on them."
        : "You can't assess affordability from the register. Ask for bank statements or management accounts.";
    case "legal":
      return f.late
        ? "Getting them back in good standing is the opening — a strike-off notice is the real risk."
        : "Filings are current, so lead with ongoing compliance rather than a rescue.";
    case "insurance":
      return f.filed
        ? "Filed accounts give you a balance sheet to size cover against — read them before you quote."
        : "Without accounts you can't see their assets. Ask for a stock, tools and vehicle list before you quote.";
    case "accountancy":
      return f.late
        ? "This is your opening. Offer to clear the backlog before a strike-off notice arrives."
        : "Nothing is overdue, so this is a pipeline entry — be the name they know when the deadline nears.";
    default:
      return f.late
        ? "Overdue filings are the first thing a new supplier will notice — raise it gently, it shows you did your homework."
        : "Filings are up to date, which makes this an easier first conversation.";
  }
}

/** The implication line under each key fact, chosen by state. */
export function keyFactNotes(input: LensInput): { growth: string; filing: string; age: string; competition: string } {
  const { company: c, report } = input;
  const g = report.industry.annualGrowth;
  const age = ageDays(c.incorporated);
  const d = report.local.density;
  return {
    growth: g >= 1 ? "More businesses each year (estimate)" : g >= 0 ? "About the same number each year" : "Fewer businesses each year (estimate)",
    filing: c.confirmationStatement?.overdue ? "Risk of a strike-off notice" : "Up to date with Companies House",
    age:
      age == null
        ? "No incorporation date"
        : age < 730
          ? "Still in the riskier early years"
          : age < 1826
            ? "Building a track record"
            : "Past the riskiest first five years",
    competition: d === "Very high" || d === "High" ? "Many rivals nearby" : d === "Moderate" ? "Some rivals nearby" : "Few rivals nearby",
  };
}
