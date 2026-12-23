// ============================================================
// Warning signs at a customer's own clients: a strike-off notice, insolvency,
// closure, or accounts and confirmation statements filed late.
//
// Late filing is the one thing that never arrives as a filing, so clients need
// their company profile too. It is read only when it could have changed (see
// needsProfile), which keeps most days at one request per company. Pure, so it
// can be unit-tested (scripts/test-daily-use.mjs).
// ============================================================
import type { Company, Filing } from "@/lib/types";
import { isClosed, isInsolvent, joinAnd, strikeOff } from "@/lib/report-brief";
import { fmtDate } from "@/lib/format";

export type WarningId = "closed" | "insolvent" | "strike-off" | "accounts-late" | "statement-late" | "not-found";

export interface ClientWarning {
  id: WarningId;
  date: string | null;
  /** Follows the company's name: "has received a strike-off notice". */
  text: string;
}

/** What the last look at the company's profile said. */
export interface ClientProfile {
  name: string | null;
  /** The register's own word, or "not-found". */
  status: string;
  closedOn: string | null;
  accountsDue: string | null;
  accountsLate: boolean;
  statementDue: string | null;
  statementLate: boolean;
  checkedOn: string; // YYYY-MM-DD
}

const DAY = 86_400_000;
/** Read the profile again after this long even if nothing seems to have changed. */
const RECHECK_DAYS = 7;

export const toClientProfile = (c: Company, today: string): ClientProfile => ({
  name: c.name,
  status: c.status,
  closedOn: c.dissolved ?? null,
  accountsDue: c.accounts?.nextDue ?? null,
  accountsLate: !!c.accounts?.overdue,
  statementDue: c.confirmationStatement?.nextDue ?? null,
  statementLate: !!c.confirmationStatement?.overdue,
  checkedOn: today,
});

export const missingProfile = (today: string): ClientProfile => ({
  name: null, status: "not-found", closedOn: null, accountsDue: null, accountsLate: false, statementDue: null, statementLate: false, checkedOn: today,
});

/** Could the profile say something different from last time? */
export function needsProfile(last: ClientProfile | null, hasNewFilings: boolean, today: string): boolean {
  if (!last || hasNewFilings) return true;
  if (Date.parse(today) - Date.parse(last.checkedOn) >= RECHECK_DAYS * DAY) return true;
  const passed = (due: string | null, late: boolean) => !!due && due < today && !late;
  return passed(last.accountsDue, last.accountsLate) || passed(last.statementDue, last.statementLate);
}

/** Everything wrong right now, most serious first. */
export function clientWarnings(filings: Filing[], p: ClientProfile | null): ClientWarning[] {
  if (p?.status === "not-found") return [{ id: "not-found", date: null, text: "could not be found on the register, so check its company number" }];
  const status = { status: p?.status ?? "" } as Company;
  if (isClosed(status)) return [{ id: "closed", date: p?.closedOn ?? null, text: `has been closed${p?.closedOn ? ` (${fmtDate(p.closedOn)})` : ""}` }];
  const out: ClientWarning[] = [];
  if (isInsolvent(status)) out.push({ id: "insolvent", date: null, text: "is in an insolvency process" });
  const strike = strikeOff(filings);
  if (strike) out.push({ id: "strike-off", date: strike.date, text: `has received a strike-off notice (${fmtDate(strike.date)})` });
  if (p?.accountsLate) out.push({ id: "accounts-late", date: p.accountsDue, text: `is late filing its accounts${p.accountsDue ? ` (due ${fmtDate(p.accountsDue)})` : ""}` });
  if (p?.statementLate) out.push({ id: "statement-late", date: p.statementDue, text: `is late filing its confirmation statement${p.statementDue ? ` (due ${fmtDate(p.statementDue)})` : ""}` });
  return out;
}

const keyOf = (w: ClientWarning) => `${w.id}|${w.date ?? ""}`;

/** Warnings not reported before. A problem that is fixed and returns is new again. */
export function newWarnings(now: ClientWarning[], before: ClientWarning[]): ClientWarning[] {
  const told = new Set(before.map(keyOf));
  return now.filter((w) => !told.has(keyOf(w)));
}

export const warningSentence = (name: string, warnings: ClientWarning[]) => `${name} ${joinAnd(warnings.map((w) => w.text))}.`;

/**
 * Company numbers in pasted text: one or more on a line, other words ignored.
 * Spreadsheets drop leading zeros, so 5 to 7 digits are padded back to 8.
 */
export function readCompanyNumbers(text: string): { numbers: string[]; unread: string[] } {
  const numbers = new Set<string>();
  const unread: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const found = line
      .toUpperCase()
      .split(/[\s,;|"']+/)
      .map((w) => (/^\d{5,7}$/.test(w) ? w.padStart(8, "0") : w))
      .filter((w) => /^(\d{8}|[A-Z]{2}\d{6}|R0\d{6}|(IP|SP|NP)\d{5}R)$/.test(w));
    if (found.length) found.forEach((n) => numbers.add(n));
    else unread.push(line.slice(0, 80));
  }
  return { numbers: [...numbers], unread };
}
