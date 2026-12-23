// ============================================================
// The sales report: what changed at one company, who to speak to, whether it is
// really trading, and what could not be checked.
//
// It leads with reasons, never an instruction: no "contact now / wait / skip"
// (owner's decision, Oct 2026 and again Dec 2026). Every line is worked out from
// a dated record or says it could not be checked. Pure and client-safe: the PDF
// and the on-screen "Why now" card both read it, so they cannot disagree.
// ============================================================
import type { Company, Filing, Officer, PSC } from "@/lib/types";
import type { SimilarCompany } from "@/lib/analytics";
import type { CompanyContacts, ContactPoint } from "@/lib/enrichment/contact-types";
import { financialGrowth, type AccountsYear, type CompanyFinancials } from "@/lib/enrichment/financials-types";
import { accountsLabel } from "@/lib/enrichment/accounts-filing";
import { toTimeline } from "@/lib/changes";
import { fmtDate, titleCaseName } from "@/lib/format";
import { LENSES, PROFILE_BY_KEY, OLD_ACCOUNTS_DAYS, accountsAgeDays, lensForProfile, scoreLens, shortAge, staleFilings, type LensInput, type LensKey } from "@/lib/lens";

const DAY = 86_400_000;
/** An event older than this is history, not a reason to act now. */
const RECENT_DAYS = 365;
/** Accounts come once a year, so what they show stays news for longer. */
const ACCOUNTS_RECENT_DAYS = 550;

const ago = (iso?: string | null): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.floor((Date.now() - t) / DAY) : null;
};
const within = (iso: string | null | undefined, days: number) => {
  const d = ago(iso);
  return d != null && d >= 0 && d <= days;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
export const gbp = (n: number | null | undefined) => (n == null ? "—" : `${n < 0 ? "-" : ""}£${Math.abs(n).toLocaleString("en-GB")}`);
export const joinAnd = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
export const isClosed = (c: Company) => /dissolved|closed|removed/i.test(c.status);
export const isInsolvent = (c: Company) => /liquidation|administration|receiver|insolvency|voluntary-arrangement/i.test(c.status);
const accountsWords = (type: string | null | undefined) => (accountsLabel(type ?? null, null, []) ?? "Accounts").toLowerCase();

// ---- People -----------------------------------------------------------------

const TITLES = /^(mr|mrs|ms|miss|mx|dr|sir|dame|lord|lady|prof|professor|rev)\.?\s+/i;

/** The register writes officers "Smith, John" and owners "Mr John Smith". */
export function personName(name: string): { full: string; first: string; last: string } {
  const [a, b] = name.split(",").map((s) => s.trim());
  const tidy = (b ? `${b.replace(TITLES, "")} ${a}` : a).replace(TITLES, "").trim();
  // The register shouts surnames: "Usman SHAUKAT".
  const full = tidy.split(/\s+/).map((w) => titleCaseName(w)).join(" ");
  const words = full.split(/\s+/);
  return { full, first: words[0] ?? "", last: b ? a.toLowerCase() : (words[words.length - 1] ?? "").toLowerCase() };
}
function samePerson(a: string, b: string): boolean {
  const x = personName(a);
  const y = personName(b);
  // A two-word surname has only its last word in the owner's name.
  const last = x.last === y.last || x.full.toLowerCase().endsWith(` ${y.last}`) && y.full.toLowerCase().endsWith(` ${x.last}`);
  return last && x.first.toLowerCase() === y.first.toLowerCase();
}

export interface Contactable {
  name: string;
  first: string;
  role: string;
  since: string | null;
  why: string;
}

// "Company director" says nothing; "Chief executive" says who runs it.
const JOB = /chief executive|managing director|\bceo\b|founder|proprietor|finance director|chief financial/i;
const runsIt = (o: Officer) => /chief executive|managing director|\bceo\b|founder|proprietor/i.test(o.occupation ?? "");
const isDirector = (o: Officer) => /director|member/i.test(o.role) && !/secretary/i.test(o.role);

/** Serving directors, owners first: the people able to say yes. */
export function decisionMakers(officers: Officer[], pscs: PSC[]): Contactable[] {
  const active = officers.filter((o) => o.status !== "resigned" && isDirector(o) && o.kind !== "company");
  const owners = pscs.filter((p) => p.active && p.kind === "individual");
  return active
    .map((o) => ({ o, owner: owners.find((p) => samePerson(o.name, p.name)) }))
    .sort((a, b) => Number(!!b.owner) - Number(!!a.owner) || Number(runsIt(b.o)) - Number(runsIt(a.o)) || (a.o.appointed ?? "9").localeCompare(b.o.appointed ?? "9"))
    .map(({ o, owner }) => {
      const p = personName(o.name);
      const share = owner?.naturesOfControl.find((n) => /shares/i.test(n));
      return {
        name: p.full,
        first: p.first,
        role: owner ? "Director and owner" : active.length === 1 ? "The only director" : "Director",
        since: o.appointed ?? null,
        why: owner
          ? `${share ?? "Registered as an owner"}${active.length === 1 ? ", and the only director" : ""}`
          : active.length === 1
            ? "The only serving director, so decisions go through them"
            : JOB.test(o.occupation ?? "")
              ? `Occupation on the register: ${o.occupation}`
              : "Serving director; not registered as an owner",
      };
    });
}

// ---- Why now ----------------------------------------------------------------

export type ReasonId =
  | "closed" | "insolvent" | "strike-off" | "restored" | "woke" | "new-owner" | "director-owner" | "owner-change" | "first-charge" | "new-charge"
  | "stepped-up" | "group" | "no-website" | "worth-up" | "worth-down" | "overdue" | "due" | "new-company" | "new-director" | "director-left" | "new-name" | "new-office";

export interface Reason {
  id: ReasonId;
  date: string | null;
  title: string;
  detail: string;
  /** The same detail with nobody named, for readers without a paid plan. */
  unnamed?: string;
  /** Follows the company's name: "has a new owner". */
  clause: string;
  /** Something a seller should know, not a reason to pitch. */
  caution?: boolean;
  source: string;
  rank: number;
}

const BASE: Record<ReasonId, number> = {
  closed: 200, insolvent: 190, "strike-off": 150, restored: 66, woke: 80, "new-owner": 78, "director-owner": 66, "owner-change": 52, "first-charge": 74, "new-charge": 56,
  "stepped-up": 70, group: 68, "no-website": 45, "worth-up": 60, "worth-down": 50, overdue: 72, due: 48, "new-company": 64, "new-director": 50, "director-left": 42, "new-name": 46, "new-office": 44,
};
// What matters more to each kind of seller.
const BOOST: Record<LensKey, ReasonId[]> = {
  accountancy: ["woke", "overdue", "due", "stepped-up", "new-company", "new-owner"],
  banking: ["first-charge", "new-charge", "woke", "worth-up", "worth-down"],
  legal: ["new-owner", "director-owner", "owner-change", "overdue", "director-left", "new-charge", "first-charge"],
  insurance: ["new-office", "stepped-up", "new-owner", "first-charge"],
  digital: ["no-website", "new-name", "new-company", "woke", "new-owner", "group"],
  general: ["new-owner", "group", "worth-up", "new-office"],
};

const REGISTER = "Companies House";

/** The filing list is current; stored figures can be months behind it. */
function latestAccountsType(filings: Filing[], fin: CompanyFinancials | null): string | null {
  const filed = filings.find((f) => f.accounts)?.accounts?.type;
  return filed && filed !== "accounts" ? filed : fin?.accountsType ?? null;
}

/** A strike-off notice from the last year that nothing filed since has stopped. */
export function strikeOff(filings: Filing[]) {
  const events = toTimeline(filings, null);
  const notice = events.find((e) => e.label === "Strike-off notice");
  const stopped = events.find((e) => e.label === "Strike-off action stopped");
  return notice && within(notice.date, RECENT_DAYS) && !(stopped && stopped.date >= notice.date) ? notice : null;
}

/** Is this one of the reasons that matter most to this kind of seller? */
export const mattersTo = (id: ReasonId, lens: LensKey) => BOOST[lens].includes(id);
const rankOf = (id: ReasonId, lens: LensKey) => BASE[id] + (mattersTo(id, lens) ? 25 : 0);
const byRank = (a: Reason, b: Reason) => b.rank - a.rank || (b.date ?? "").localeCompare(a.date ?? "");

/** Reasons kept from an earlier check, put in the order that suits another seller. */
export const rankReasons = (reasons: Reason[], lens: LensKey): Reason[] => reasons.map((r) => ({ ...r, rank: rankOf(r.id, lens) })).sort(byRank);

/** A company in the same trade that one of the directors opened in the last year. */
export interface Sibling {
  number: string;
  name: string;
  incorporated: string;
  director: string;
}

export interface ReasonInput extends Pick<LensInput, "company" | "officers" | "filings" | "charges" | "pscs"> {
  sibling?: Sibling | null;
  /** When our own search last failed to find a website. Null: found, or never looked. */
  noWebsiteOn?: string | null;
}

/** Everything recent on the record worth knowing, most useful first. */
export function buildReasons(input: ReasonInput, fin: CompanyFinancials | null, lens: LensKey): Reason[] {
  const { company: c, officers, filings, charges, pscs } = input;
  const out: Reason[] = [];
  const add = (id: ReasonId, date: string | null | undefined, title: string, detail: string, clause: string, more: Partial<Reason> = {}) =>
    out.push({ id, date: date ?? null, title, detail, clause, source: REGISTER, rank: rankOf(id, lens), ...more });

  if (isClosed(c)) {
    add("closed", c.dissolved, "The company is closed", `Status on the register: ${c.status}.`, "is closed", { caution: true });
    return out;
  }
  if (isInsolvent(c)) add("insolvent", null, "The company is in an insolvency process", `Status on the register: ${c.status}.`, "is in an insolvency process", { caution: true });

  const events = toTimeline(filings, null);
  const strike = strikeOff(filings);
  if (strike)
    add("strike-off", strike.date, "Strike-off notice published", "Companies House has started to remove it, and nothing filed since shows that has stopped.", "has a strike-off notice against it", { caution: true });
  const restored = events.find((e) => e.label === "Restored to the register");
  if (restored && within(restored.date, RECENT_DAYS)) add("restored", restored.date, "Put back on the register", "It had been removed, and has been restored.", "was restored to the register", { caution: true });

  // Incorporated: everyone and everything on day one is new, so those are not separate news.
  const age = ago(c.incorporated);
  const isNew = age != null && age <= RECENT_DAYS;
  const afterStart = (iso?: string) => {
    const start = c.incorporated ? Date.parse(c.incorporated) : NaN;
    return !Number.isFinite(start) || Date.parse(iso ?? "") - start > 30 * DAY;
  };
  if (isNew) add("new-company", c.incorporated, "New company", `Registered ${shortAge(age)} ago.`, "is newly registered");

  // Accounts: what kind, compared with the year before.
  const own = filings
    .filter((f): f is Filing & { accounts: { type: string; madeUpTo: string | null } } => !!f.accounts?.madeUpTo)
    .sort((a, b) => b.accounts.madeUpTo!.localeCompare(a.accounts.madeUpTo!));
  const latest = own[0];
  const before = latest && own.find((f) => f.accounts.madeUpTo! < latest.accounts.madeUpTo!);
  // The change may be a year or so back; take the most recent set that made it.
  const wokeAt = own.findIndex((f, i) => f.accounts.type !== "dormant" && own[i + 1]?.accounts.type === "dormant");
  if (wokeAt >= 0 && latest.accounts.type !== "dormant" && within(own[wokeAt].date, ACCOUNTS_RECENT_DAYS)) {
    const [now, then] = [own[wokeAt], own[wokeAt + 1]];
    add("woke", now.date, "Moved out of dormant accounts", `Dormant accounts to ${fmtDate(then.accounts.madeUpTo!)}, then ${accountsWords(now.accounts.type)} to ${fmtDate(now.accounts.madeUpTo!)}.`, "has moved out of dormant accounts");
  } else if (before && before.accounts.type === "micro-entity" && /^(total-exemption|partial-exemption|abridged|small|medium|full|group)$/.test(latest.accounts.type) && within(latest.date, ACCOUNTS_RECENT_DAYS)) {
    add("stepped-up", latest.date, "Moved up from micro-entity accounts", `Filed ${accountsWords(latest.accounts.type)} to ${fmtDate(latest.accounts.madeUpTo!)}, after micro-entity accounts the year before.`, "has moved up from micro-entity accounts");
  }

  const g = fin ? financialGrowth(fin) : null;
  if (fin && g && !g.old && fin.netAssets != null && fin.prevNetAssets != null && Math.abs(fin.netAssets - fin.prevNetAssets) >= 1000) {
    const [now, then] = [fin.netAssets, fin.prevNetAssets];
    const pct = then > 0 ? Math.round(((now - then) / then) * 100) : null;
    const detail = `${gbp(now)} at ${fmtDate(fin.periodEnd ?? undefined)}, from ${gbp(then)} the year before.`;
    const source = "Filed accounts";
    const at = latest?.accounts.madeUpTo === fin.periodEnd ? latest.date : fin.periodEnd; // the day it became known
    if (then <= 0 && now > 0) add("worth-up", at, "Net worth is now positive", detail, "now has a positive net worth", { source });
    else if (pct != null && pct >= 10 && now > 0) add("worth-up", at, `Net worth up ${pct.toLocaleString("en-GB")}%`, detail, `grew its net worth ${pct.toLocaleString("en-GB")}% in a year`, { source });
    else if (then > 0 && now < 0) add("worth-down", at, "Net worth is now negative", detail, "now owes more than it owns", { source, caution: true });
    else if (pct != null && pct <= -10) add("worth-down", at, `Net worth down ${Math.abs(pct)}%`, detail, `saw its net worth fall ${Math.abs(pct)}% in a year`, { source, caution: true });
  }

  // Owners. The same person notified again is a changed stake, not a new owner.
  const real = pscs.filter((p) => p.kind !== "statement");
  // Changes are often filed months after they happen, so a recent filing counts too.
  const filed = filings.filter((f) => (/^PSC0[123]$/.test(f.type) || /notification of .*significant control/i.test(f.label)) && within(f.date, RECENT_DAYS)).map((f) => f.date).sort().pop();
  const newest = real.filter((p) => p.active).map((p) => p.notifiedOn ?? "").sort().pop();
  const isRecent = (p: PSC) => within(p.notifiedOn, RECENT_DAYS) || (!!filed && p.notifiedOn === newest && within(p.notifiedOn, 3 * RECENT_DAYS));
  const joined = real.filter((p) => p.active && isRecent(p) && afterStart(p.notifiedOn)).sort((a, b) => b.notifiedOn!.localeCompare(a.notifiedOn!));
  const known = (p: PSC) => real.some((q) => q !== p && (q.notifiedOn ?? "") < (p.notifiedOn ?? "") && (p.kind === "individual" ? samePerson(p.name, q.name) : p.name === q.name));
  const fresh = joined.filter((p) => !known(p));
  // Someone who already ran the company is not a new face, however new their shares are.
  const wasDirector = (p: PSC) =>
    p.kind === "individual" &&
    officers.some((o) => isDirector(o) && o.kind !== "company" && samePerson(o.name, p.name) && (!o.appointed || Date.parse(p.notifiedOn!) - Date.parse(o.appointed) > 30 * DAY) && (!o.resigned || o.resigned >= p.notifiedOn!));
  const outsiders = fresh.filter((p) => !wasDirector(p));
  const insiders = fresh.filter(wasDirector);
  const nature = (p: PSC) => p.naturesOfControl[0] ?? "Registered as an owner";
  const ownerName = (p: PSC) => (p.kind === "individual" ? personName(p.name).full : p.name);
  const stake = (p: PSC) => `${ownerName(p)}${outsiders.length && insiders.includes(p) ? ", already a director" : ""}: ${nature(p).replace(/^./, (x) => x.toLowerCase())}.`;
  const stakeOnly = (p: PSC) => (p.kind === "individual" ? `${nature(p)}.` : stake(p));
  const filedLater = (p: PSC) => !!filed && filed > p.notifiedOn!;
  const dates = (p: PSC) => (filedLater(p) ? ` From ${fmtDate(p.notifiedOn)}, filed ${fmtDate(filed)}.` : "");
  const newsDate = (p: PSC) => (filedLater(p) ? filed : p.notifiedOn);
  const owners = (id: ReasonId, who: PSC[], title: string, clause: string) =>
    add(id, newsDate(who[0]), title, who.slice(0, 2).map(stake).join(" ") + dates(who[0]), clause, { unnamed: who.slice(0, 2).map(stakeOnly).join(" ") + dates(who[0]) });
  if (outsiders[0]) owners("new-owner", [...outsiders, ...insiders], outsiders.length > 1 ? `${outsiders.length} new owners` : "New owner on the register", outsiders.length > 1 ? "has new owners" : "has a new owner");
  else if (insiders.length > 1) owners("director-owner", insiders, "Existing directors became owners", "has had existing directors become owners");
  else if (insiders[0]) {
    // Only more than half is control; 25% to 50% makes them an owner.
    const control = insiders[0].naturesOfControl.some((n) => /\b(50|75)–\d+% of (shares|voting)/.test(n));
    owners("director-owner", insiders, control ? "Existing director took control" : "Existing director became an owner", control ? "has had an existing director take control" : "has had an existing director become an owner");
  } else if (joined[0]) owners("owner-change", joined.slice(0, 1), "Ownership shares changed", "has changed how its shares are held");
  else {
    const left = real.filter((p) => within(p.ceasedOn, RECENT_DAYS)).sort((a, b) => b.ceasedOn!.localeCompare(a.ceasedOn!))[0];
    if (left) add("owner-change", left.ceasedOn, "An owner has left", `${ownerName(left)} is no longer registered as an owner.`, "has had an owner leave", { unnamed: "One owner is no longer registered." });
  }

  // Borrowing.
  const recentCharges = charges.filter((x) => within(x.created, RECENT_DAYS)).sort((a, b) => b.created!.localeCompare(a.created!));
  if (recentCharges[0]) {
    const lender = recentCharges[0].personsEntitled?.[0];
    const first = charges.length === recentCharges.length;
    add(first ? "first-charge" : "new-charge", recentCharges[0].created, first ? "First secured borrowing" : "New secured borrowing", `${plural(recentCharges.length, "charge")} registered in the last 12 months${lender ? `, the latest to ${lender}` : ""}.`, first ? "has taken its first secured borrowing" : "has taken new secured borrowing");
  }

  if (input.sibling && within(input.sibling.incorporated, RECENT_DAYS))
    add("group", input.sibling.incorporated, "A director opened another company in the same trade", `${personName(input.sibling.director).full} is also a director of ${input.sibling.name}, registered ${fmtDate(input.sibling.incorporated)}.`, "is run by someone who has opened another company in the same trade", { unnamed: `One of its directors is also a director of ${input.sibling.name}, registered ${fmtDate(input.sibling.incorporated)}.` });

  // People running it.
  const newDirectors = officers.filter((o) => o.status !== "resigned" && isDirector(o) && within(o.appointed, RECENT_DAYS) && afterStart(o.appointed));
  if (newDirectors[0]) add("new-director", newDirectors.map((o) => o.appointed!).sort().pop(), newDirectors.length > 1 ? `${newDirectors.length} new directors` : "New director", `${joinAnd(newDirectors.slice(0, 3).map((o) => (o.kind === "company" ? o.name : personName(o.name).full)))} joined the board.`, newDirectors.length > 1 ? "has new directors" : "has a new director", { unnamed: `${plural(newDirectors.length, "director")} joined the board.` });
  const gone = officers.filter((o) => isDirector(o) && within(o.resigned, RECENT_DAYS));
  if (gone[0]) add("director-left", gone.map((o) => o.resigned!).sort().pop(), gone.length > 1 ? `${gone.length} directors have left` : "A director has left", `${joinAnd(gone.slice(0, 3).map((o) => (o.kind === "company" ? o.name : personName(o.name).full)))} resigned.`, gone.length > 1 ? "has lost directors" : "has lost a director", { unnamed: `${plural(gone.length, "director")} resigned.` });

  const renamed = events.find((e) => e.label === "Company name changed");
  if (renamed && within(renamed.date, RECENT_DAYS)) add("new-name", renamed.date, "Changed its name", `Now registered as ${c.name}.`, "has changed its name");
  const moved = events.find((e) => e.label === "Registered office changed");
  if (moved && within(moved.date, RECENT_DAYS)) add("new-office", moved.date, "New registered office", `Now ${addressLine(c) ?? "at a new address"}.`, "has moved its registered office");

  // Deadlines.
  const due = [
    { what: "Accounts", d: c.accounts },
    { what: "Confirmation statement", d: c.confirmationStatement },
  ].filter((x) => x.d?.nextDue).map((x) => ({ what: x.what, on: x.d!.nextDue!, days: -(ago(x.d!.nextDue!) ?? 0) })).sort((a, b) => a.days - b.days)[0];
  if (due && due.days < 0) {
    const n = plural(-due.days, "day");
    add("overdue", due.on, `${due.what} overdue`, `Due on ${fmtDate(due.on)}, ${n} ago.`, `has its ${due.what.toLowerCase()} ${n} overdue`, { caution: true });
  } else if (due && due.days <= 90) {
    add("due", due.on, `${due.what} due soon`, `Due by ${fmtDate(due.on)}, in ${plural(due.days, "day")}.`, `has its ${due.what.toLowerCase()} due in ${plural(due.days, "day")}`, { rank: BASE.due + (due.days <= 45 ? 10 : 0) + (BOOST[lens].includes("due") ? 25 : 0) });
  }

  // Only worth saying of a company that looks alive: an empty one has no website either.
  if (input.noWebsiteOn && isTrading(tradingCheck({ company: c, filings }, fin, null).label))
    add("no-website", null, "Trading without a website", `We looked on ${fmtDate(input.noWebsiteOn)} and could not confirm a website of its own.`, "appears to have no website of its own", { source: "Website search" });

  return out.sort(byRank);
}

// ---- Trading check ----------------------------------------------------------

export const TRADING_LABELS = ["Trading", "Probably trading", "Unclear", "Probably inactive", "Closed"] as const;
export type TradingLabel = (typeof TRADING_LABELS)[number];
export const isTrading = (l: TradingLabel | null | undefined) => l === "Trading" || l === "Probably trading";

export interface TradingCheck {
  label: TradingLabel;
  summary: string;
  for: Evidence[];
  against: Evidence[];
}

/** Is it really trading? The label is only ever as good as the evidence beside it. */
export function tradingCheck({ company: c, filings }: Pick<LensInput, "company" | "filings">, fin: CompanyFinancials | null, contacts: CompanyContacts | null): TradingCheck {
  const yes: Evidence[] = [];
  const no: Evidence[] = [];
  const accountsAge = accountsAgeDays(c);
  const latestType = latestAccountsType(filings, fin);
  const dormant = latestType === "dormant";
  if (/^active$/i.test(c.status)) yes.push({ text: "Active on the register", source: REGISTER });
  else no.push({ text: `Status on the register: ${c.status}`, source: REGISTER });
  if (c.accounts?.lastMadeUpTo && accountsAge != null) {
    if (accountsAge > OLD_ACCOUNTS_DAYS) no.push({ text: `Latest accounts are ${shortAge(accountsAge)} old`, source: REGISTER });
    else if (dormant) no.push({ text: `Latest accounts, to ${fmtDate(c.accounts.lastMadeUpTo)}, say it was dormant`, source: REGISTER });
    else yes.push({ text: `Accounts that are not dormant, to ${fmtDate(c.accounts.lastMadeUpTo)}`, source: REGISTER });
  } else no.push({ text: "No accounts filed yet", source: REGISTER });
  const finFresh = !!fin && !financialGrowth(fin).old;
  if (finFresh && (fin!.employees ?? 0) > 0) yes.push({ text: `${plural(fin!.employees!, "employee")} in its latest accounts`, source: "Filed accounts" });
  if (finFresh && (fin!.turnover ?? 0) > 0) yes.push({ text: `Turnover of ${gbp(fin!.turnover)} in its latest accounts`, source: "Filed accounts" });
  const site = contacts?.website ?? null;
  if (site && contacts?.pagesCrawled.length) yes.push({ text: `Working website: ${site.host}`, source: "Company website" });
  if (contacts?.status === "no_website") no.push({ text: "No website of its own could be confirmed", source: "Website search" });
  const due = [
    { what: "Accounts", on: c.accounts?.nextDue },
    { what: "Confirmation statement", on: c.confirmationStatement?.nextDue },
  ].filter((x) => x.on).sort((a, b) => a.on!.localeCompare(b.on!))[0];
  const lateBy = ago(due?.on) ?? 0;
  if (due && lateBy > 0) no.push({ text: `${due.what} overdue by ${lateBy > 365 ? shortAge(lateBy) : plural(lateBy, "day")}`, source: REGISTER });
  else if (due) yes.push({ text: "No filing is overdue", source: REGISTER });
  const strike = strikeOff(filings);
  if (strike) no.push({ text: "A strike-off notice has been published and not withdrawn", source: REGISTER });
  // "Active" and "nothing overdue" are true of empty companies too, so they never settle it alone.
  // Larger companies' accounts are audited, which an empty company would not pay for.
  const larger = /^(group|full|medium)$/.test(latestType ?? "") && (accountsAge ?? Infinity) <= OLD_ACCOUNTS_DAYS;
  const strong = yes.filter((e) => !/^(Active on|No filing)/.test(e.text)).length + (larger ? 1 : 0);
  const answer = (label: TradingLabel, summary: string): TradingCheck => ({ label, summary, for: yes, against: no });
  if (isClosed(c)) return answer("Closed", "Closed. The register shows it has been removed.");
  if (isInsolvent(c) || strike) return answer("Unclear", "Unclear. Check the notices on the register first.");
  if (staleFilings(c)) return answer("Probably inactive", "Probably inactive. Its filings are more than a year late.");
  if (dormant) return answer("Probably inactive", "Probably inactive. Its last accounts say it was dormant.");
  if (strong >= 2) return answer("Trading", "Trading, on the evidence below.");
  if (strong === 1) return answer("Probably trading", "Probably trading. Little beyond its routine filings confirms it.");
  return answer("Unclear", "Unclear. The public record does not show it either way.");
}

/** One sentence: the company, and what has happened to it. */
export function headline(c: Company, reasons: Reason[], warning: string | null): string {
  if (isClosed(c)) return `${c.name} is closed${c.dissolved ? `. It was dissolved on ${fmtDate(c.dissolved)}` : ""}.`;
  if (warning) return `${c.name}: ${warning.replace(/, so its score[^.]*\./, ".").replace(/^./, (x) => x.toLowerCase())}`;
  const top = reasons.slice(0, 3);
  if (!top.length) return `Nothing on the public record in the last 12 months gives a particular reason to approach ${c.name} now.`;
  return `${c.name} ${joinAnd(top.map((r) => r.clause))}.`;
}

// ---- The full report --------------------------------------------------------

export function addressLine(c: Company): string | null {
  const a = c.address;
  return [a?.line1, a?.line2, a?.locality, a?.postcode].filter(Boolean).join(", ") || null;
}

export interface Evidence {
  text: string;
  source: string;
}
export interface Need {
  need: string;
  evidence: string;
}
export interface ContactRoute {
  kind: "Email" | "Phone" | "Website" | "Post";
  value: string;
  note: string;
}

export interface SalesReport {
  company: Company;
  sells: string;
  headline: string;
  closed: boolean;
  score: { value: number; verdict: string; audience: string; coverage: number };
  reasons: Reason[];
  others: Reason[];
  people: Contactable[];
  routes: ContactRoute[];
  contactNote: string;
  trading: TradingCheck;
  years: AccountsYear[];
  health: { k: string; v: string }[];
  timeline: { date: string; label: string }[];
  needs: Need[];
  opening: Opening | null;
  openingNote: string;
  market: { intro: string; peers: SimilarCompany[] };
  risks: string[];
  sources: { fact: string; source: string; date: string }[];
  generatedAt: string;
}

export interface ReportInput extends LensInput {
  sibling?: Sibling | null;
  noWebsiteOn?: string | null;
  profileKey: string;
  otherText?: string;
  financials: CompanyFinancials | null;
  years: AccountsYear[];
  similar: SimilarCompany[];
  /** null = not looked up for this reader. */
  contacts: CompanyContacts | null;
}

/** Google's terms don't allow its details in a download, so only what the
 *  company publishes on its own website may be printed. */
export const printable = (p: ContactPoint) => p.sources.some((s) => s !== "google-places" && s !== "provider");

const SERVICE: Record<string, string> = {
  banking_current: "business banking", lending: "business finance", payments: "card payments", insurance_broking: "business insurance",
  accountancy: "accounts and bookkeeping", legal: "legal and company paperwork", kyc: "customer checks and onboarding", recruitment: "recruitment",
  consulting: "business advice", web_agency: "websites and marketing", saas: "business software", it_telecoms: "IT support and phone systems",
  property: "commercial property", fleet: "vehicles and fleet", energy: "energy contracts", supplies: "equipment and supplies",
};

export function buildSalesReport(input: ReportInput): SalesReport {
  const { company: c, officers, filings, charges, pscs, financials: fin, contacts, similar } = input;
  const lens = lensForProfile(input.profileKey);
  const score = scoreLens({ ...input, enrichment: null }, lens);
  const all = buildReasons(input, fin, lens);
  const people = decisionMakers(officers, pscs);
  const closed = isClosed(c);
  const now = new Date().toISOString();
  const events = toTimeline(filings, null);
  const chargesUnread = !!c.hasCharges && !charges.length;
  const outstanding = charges.filter((x) => /outstanding/i.test(x.status)).length;
  const other = otherSells(input.profileKey, input.otherText);

  // --- contact routes
  const site = contacts?.website ?? null;
  const emails = (contacts?.emails ?? []).filter(printable);
  const phones = (contacts?.phones ?? []).filter(printable);
  const routes: ContactRoute[] = [
    ...emails.slice(0, 2).map((p): ContactRoute => ({ kind: "Email", value: p.display, note: `On the company's website. Confidence: ${p.confidence}${p.role === "personal" ? ". Looks like a named person's address" : ""}` })),
    ...phones.slice(0, 2).map((p): ContactRoute => ({ kind: "Phone", value: p.display, note: `On the company's website. Confidence: ${p.confidence}` })),
    ...(site ? [{ kind: "Website", value: site.host, note: `Confidence that it is theirs: ${site.confidence}` } as ContactRoute] : []),
    ...(addressLine(c) ? [{ kind: "Post", value: addressLine(c)!, note: "Registered office; may not be where it trades" } as ContactRoute] : []),
  ];
  const contactNote = !contacts
    ? "Email, phone and website were not looked up for this report."
    : contacts.status === "no_website"
      ? "We looked for the company's own website and could not confirm one, so no email or phone is listed."
      : !emails.length && !phones.length
        ? "Its website was checked, but no email or phone was found on it."
        : "Found on the company's own website. We have not sent an email or rung the number to test it.";

  // --- is it trading
  const trading = tradingCheck(input, fin, contacts);
  const dormant = latestAccountsType(filings, fin) === "dormant";

  // --- health
  const health: { k: string; v: string }[] = [
    { k: "Accounts next due", v: c.accounts?.nextDue ? `${fmtDate(c.accounts.nextDue)}${c.accounts.overdue ? " (overdue)" : ""}` : "None on the register" },
    { k: "Confirmation statement due", v: c.confirmationStatement?.nextDue ? `${fmtDate(c.confirmationStatement.nextDue)}${c.confirmationStatement.overdue ? " (overdue)" : ""}` : "None on the register" },
    { k: "Secured borrowing", v: chargesUnread ? "On the register, but could not be read" : charges.length ? `${plural(charges.length, "charge")}, ${outstanding} outstanding` : "None registered" },
  ];
  const lenders = [...new Set(charges.filter((x) => /outstanding/i.test(x.status)).flatMap((x) => x.personsEntitled ?? []))].slice(0, 3).join("; ");
  if (lenders) health.push({ k: "Money owed to", v: lenders });

  const opening = suggestOpening({ company: c, reasons: all, people, profileKey: input.profileKey, otherText: input.otherText, warning: score.warning });
  const oldest = filings[filings.length - 1]?.date;

  // --- market
  const region = c.geo?.region && c.geo.region !== "Unknown" ? c.geo.region : null;
  const local = !!region && similar.length > 0 && similar.every((p) => p.region === region);
  const dated = similar.filter((p) => p.incorporated && c.incorporated);
  const younger = dated.filter((p) => p.incorporated! > c.incorporated!).length;
  const trade = c.primaryClassification?.category;
  const intro = similar.length
    ? `${plural(similar.length, "active company", "active companies")} with the same trade code${trade ? ` (${trade})` : ""}, ${local ? `all in ${region}` : `nearest first${region ? `; there are too few in ${region} to stay local` : ""}`}.${dated.length ? ` ${c.name} was registered before ${younger === dated.length ? "all" : younger === 0 ? "none" : younger} of ${younger === dated.length || younger === 0 ? "them" : `the ${dated.length}`}.` : ""}`
    : "No similar companies could be listed: either it has no trade code, or the register could not be searched.";

  // --- risks and unknowns
  const risks: string[] = [];
  const pastStrike = events.filter((e) => e.label === "Strike-off notice");
  const stop = events.find((e) => e.label === "Strike-off action stopped");
  if (pastStrike[0] && !all.some((r) => r.id === "strike-off")) risks.push(`It had a strike-off notice on ${fmtDate(pastStrike[0].date)}${stop && stop.date >= pastStrike[0].date ? `, stopped on ${fmtDate(stop.date)}` : ""}.`);
  if (!closed) for (const r of all.filter((x) => x.caution && x.id !== "strike-off")) risks.push(`${r.title}. ${r.detail}`);
  if (chargesUnread) risks.push("The register says money is secured against this company, but the details could not be read.");
  if (!fin?.assessed) risks.push(c.accounts?.lastMadeUpTo ? "Figures could not be read from its latest accounts, often because they were filed as a scan." : "It has not filed accounts, so there are no figures to judge it on.");
  else if (fin.turnover == null && !dormant) risks.push("It does not publish its turnover. Small companies don't have to.");
  if (!officers.length) risks.push("No directors could be read from the register.");
  if (!pscs.some((p) => p.active)) risks.push("No current owner is shown on the register. Some companies, such as those on a stock market, don't have to name one.");
  if (contacts && routes.some((r) => /named person/.test(r.note))) risks.push("One of the email addresses looks like a named person's. Treat it as personal data.");
  if (lens === "accountancy") risks.push("The register does not say whether it already has an accountant.");
  risks.push("Not checked: court judgments, VAT registration, credit history and insurance claims.");
  if (contacts) risks.push("Google listings and reviews are only shown on screen. Google does not allow them in a download.");
  if (oldest && filings.length >= 25) risks.push(`This covers its latest ${filings.length} filings, back to ${fmtDate(oldest)}. Anything earlier is not included.`);

  // --- sources
  const checked = fmtDate(now);
  const sources = [
    { fact: "Status, address, directors, owners, borrowing, filings", source: "Companies House register", date: checked },
    ...(fin?.assessed || input.years.length ? [{ fact: "Accounts figures", source: "Accounts filed at Companies House", date: fin?.checkedAt ? fmtDate(fin.checkedAt) : checked }] : []),
    ...(contacts ? [{ fact: "Website, email and phone", source: site ? `Company website, ${site.host}` : "Search for a company website", date: fmtDate(contacts.checkedAt) }] : []),
    ...(similar.length ? [{ fact: "Similar companies", source: "Companies House register search", date: `${checked} (refreshed every 6 hours)` }] : []),
    { fact: "Score", source: `CompaniesIQ model for ${LENSES[lens].audience}, using the register and CompaniesIQ market estimates`, date: checked },
  ];

  return {
    company: c,
    sells: other || (PROFILE_BY_KEY[input.profileKey] && input.profileKey !== "other" ? PROFILE_BY_KEY[input.profileKey].label : "Any seller"),
    headline: headline(c, all, score.warning),
    closed,
    score: { value: score.score, verdict: score.verdict, audience: LENSES[lens].audience, coverage: score.coverage },
    reasons: all.slice(0, 3),
    others: all.slice(3),
    people,
    routes,
    contactNote,
    trading,
    years: input.years,
    health,
    timeline: timeline(filings),
    needs: closed || score.warning ? [] : buildNeeds(input, all, lens),
    opening,
    openingNote: noOpening(c),
    market: { intro, peers: similar.slice(0, 8) },
    risks,
    sources,
    generatedAt: now,
  };
}

/** The latest filings in plain words, with same-day repeats merged. */
function timeline(filings: Filing[]): { date: string; label: string }[] {
  const out: { date: string; label: string; n: number }[] = [];
  const dated = filings.filter((f) => f.date);
  toTimeline(dated, null).forEach((e, i) => {
    const type = dated[i].accounts?.type;
    const owner = /PSC07|cessation/i.test(`${dated[i].type} ${dated[i].label}`) ? "An owner left the register" : "Owner added to the register"; // the filing does not say whether they were already a director
    const label = type ? `${e.label}: ${accountsWords(type)}` : e.label === "Ownership changed" ? owner : e.label;
    const last = out[out.length - 1];
    if (last?.date === e.date && last.label === label) last.n++;
    else out.push({ date: e.date, label, n: 1 });
  });
  return out.slice(0, 10).map(({ date, label, n }) => ({ date, label: n > 1 ? `${label} (${n} filings)` : label }));
}

// ---- What they may need, each with its evidence -----------------------------

function buildNeeds(input: ReportInput, reasons: Reason[], lens: LensKey): Need[] {
  const { company: c, charges, pscs, financials: fin, contacts } = input;
  const out: Need[] = [];
  const by = (id: ReasonId) => reasons.find((r) => r.id === id);
  const say = (r: Reason) => `${r.title}${r.date && !r.detail.includes(fmtDate(r.date)) ? ` (${fmtDate(r.date)})` : ""}. ${r.detail}`;
  const from = (need: string, ...ids: ReasonId[]) => {
    const r = ids.map(by).find(Boolean);
    if (r) out.push({ need, evidence: say(r) });
  };
  const staff = fin && !financialGrowth(fin).old ? fin.employees ?? 0 : 0;
  const outstanding = charges.filter((x) => /outstanding/i.test(x.status)).length;

  switch (lens) {
    case "accountancy":
      from("Help to catch up on late filings", "overdue");
      from("Bookkeeping and tax now that it is active", "woke");
      from("More detailed year-end accounts", "stepped-up");
      from("Setting up its first-year records", "new-company");
      if (!by("overdue") && c.accounts?.nextDue && (ago(c.accounts.nextDue) ?? -999) >= -180) out.push({ need: "Year-end accounts", evidence: `Next accounts are due by ${fmtDate(c.accounts.nextDue)}.` });
      from("Paperwork for the change of ownership", "new-owner", "director-owner", "owner-change");
      if (staff) out.push({ need: "Payroll", evidence: `${plural(staff, "employee")} in its latest accounts.` });
      break;
    case "banking":
      from("A business account", "new-company", "woke");
      if (outstanding) out.push({ need: "Refinancing", evidence: `${plural(outstanding, "outstanding charge")} on the register.` });
      from("Money for growth", "worth-up");
      from("New account signatories", "new-owner", "new-director");
      break;
    case "legal":
      from("A shareholder agreement and updated company records", "new-owner", "director-owner", "owner-change");
      from("Help to bring filings up to date", "overdue");
      from("Reviewing security given to a lender", "first-charge", "new-charge");
      from("Director service agreements", "new-director", "director-left");
      if (!pscs.some((p) => p.active) && (ago(c.incorporated) ?? 0) > 100 && !/plc|p\.l\.c|public limited/i.test(`${c.name} ${c.type}`)) out.push({ need: "Checking its ownership record", evidence: "No current owner is shown on the register." });
      break;
    case "insurance":
      if (staff) out.push({ need: "Employers' liability cover", evidence: `${plural(staff, "employee")} in its latest accounts. Most employers must have it by law.` });
      from("Cover checked for new premises", "new-office");
      from("Policies moved to the new owner", "new-owner");
      from("Cover for assets used as security", "first-charge", "new-charge");
      from("First business policies", "new-company", "woke");
      break;
    case "digital":
      if (contacts?.status === "no_website") out.push({ need: "A website", evidence: "We searched for its own website and could not confirm one." });
      from("New branding, website and email addresses", "new-name");
      from("Getting set up online", "new-company", "woke");
      from("A fresh look under new ownership", "new-owner");
      break;
    default:
      from("A review of its suppliers under new ownership", "new-owner", "new-director");
      from("Supplies and services for new premises", "new-office");
      from("Setting up its first suppliers", "new-company", "woke");
      from("Support for growth", "worth-up", "stepped-up");
  }
  return out.slice(0, 5);
}

// ---- How to open the conversation -------------------------------------------

const QUESTIONS: Record<LensKey, [string, string]> = {
  accountancy: ["Who looks after your books at the moment?", "What takes up most of your time when year-end comes round?"],
  banking: ["Who do you bank with now, and what would you change?", "Are you planning to spend on anything large in the next year?"],
  legal: ["Who looks after your company records and contracts?", "Is everything agreed between the owners written down?"],
  insurance: ["What does the business do day to day, and where?", "When does your current cover renew?"],
  digital: ["Where do most of your customers come from today?", "What would you like your website to do that it doesn't do now?"],
  general: ["What is the main thing you want to change in the business this year?", "Who supplies this for you at the moment?"],
};

export interface Opening {
  message: string;
  /** The same opener, to say on the phone. */
  call: string;
  questions: string[];
  /** What the message relies on, and where each fact is recorded. */
  facts: { text: string; source: string; date: string | null }[];
}

export const CALLING_RULES = "Before a sales call, check the number against the Telephone Preference Service and its corporate register. You are responsible for following marketing and data protection rules.";

const otherSells = (profileKey: string, otherText?: string) => (profileKey === "other" ? otherText?.trim().slice(0, 80) : "") || "";

export const noOpening = (c: Company) =>
  isClosed(c) ? "The company is closed, so there is no message to suggest." : "First confirm that it is still trading. We don't suggest a message for a company that looks inactive or in difficulty.";

/** A first message built from what changed, for the screen and the PDF alike.
 *  Null for a company that has closed, stopped filing or is in difficulty. */
export function suggestOpening({ company: c, reasons, people, profileKey, otherText, warning }: { company: Company; reasons: Reason[]; people: Contactable[]; profileKey: string; otherText?: string; warning: string | null }): Opening | null {
  if (isClosed(c) || warning || isInsolvent(c) || reasons.some((r) => r.id === "strike-off")) return null;
  const lens = lensForProfile(profileKey);
  const service = SERVICE[profileKey] ?? (otherSells(profileKey, otherText) || "[what you do]");
  const person: Contactable | undefined = people[0];
  // Never open with bad news. Public or not, it reads as a threat.
  const lead = reasons.find((r) => !r.caution && OPENERS[r.id]);
  const town = c.geo?.locality ?? c.address?.locality;
  const line = lead ? OPENERS[lead.id]!(c, lead) : `I came across ${c.name} while looking at companies${town ? ` in ${town}` : " in your trade"}.`;
  const [q1, q2] = QUESTIONS[lens];
  const first =
    lens !== "accountancy" ? q1
    : lead?.id === "woke" ? "Who looks after your books now that the business is active?"
    : lead?.id === "due" && isAccounts(lead) ? "Do you have someone preparing them?"
    : q1;
  const facts: Opening["facts"] = [];
  if (lead) facts.push({ text: `${lead.title}. ${lead.detail}`, source: lead.source, date: lead.id === "due" ? null : lead.date }); // a deadline is already in the words
  else if (town) facts.push({ text: `Registered office in ${town}.`, source: REGISTER, date: null });
  if (person?.first) facts.push({ text: `${person.name}: ${person.role.toLowerCase()}.`, source: REGISTER, date: person.since });
  return {
    message: `Hello ${person?.first || "there"},\n\n${line} We help companies with ${service}.\n\nWould a ten-minute call be useful? If not, just say and I won't contact you again.\n\n[Your name], [your company]`,
    call: `Hello, ${person?.first ? `is that ${person.first}?` : "could I speak to whoever runs the business?"} My name is [your name], from [your company].\n\n${line} We help companies with ${service}.\n\n${first}`,
    questions: [first, q2],
    facts,
  };
}

const isAccounts = (r: Reason) => r.title.startsWith("Accounts");
const monthOf = (r: Reason) => (r.date ? ` in ${new Date(r.date).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}` : "");
const OPENERS: Partial<Record<ReasonId, (c: Company, r: Reason) => string>> = {
  woke: (c) => `I saw on Companies House that ${c.name} is now filing active accounts.`,
  "new-owner": (c, r) => `I saw on Companies House that ${c.name} registered a new owner${monthOf(r)}.`,
  "director-owner": (c, r) => `I saw on Companies House that the ownership of ${c.name} changed${monthOf(r)}.`,
  "stepped-up": (c) => `I saw from its latest accounts at Companies House that ${c.name} is growing up from micro-entity size.`,
  "new-company": (c, r) => `Congratulations on setting up ${c.name}${monthOf(r)}.`,
  "new-director": (c, r) => `I saw on Companies House that ${c.name} added to its board${monthOf(r)}.`,
  "new-name": (c, r) => `I saw on Companies House that you became ${c.name}${monthOf(r)}.`,
  "new-office": (c, r) => `I saw on Companies House that ${c.name} moved its registered office${monthOf(r)}.`,
  due: (c, r) => `I saw on Companies House that ${c.name} has its ${isAccounts(r) ? `${c.accounts?.lastMadeUpTo ? "" : "first "}accounts` : "confirmation statement"} due by ${fmtDate(r.date ?? undefined)}.`,
};
