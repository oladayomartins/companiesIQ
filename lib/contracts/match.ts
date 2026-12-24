// Which registered company won? A wrong answer credits a business with a
// contract it never won, so anything short of two agreeing facts is dropped.
//
//   number         the buyer gave a company number AND that company's name or
//                  postcode agrees (buyers do mistype numbers)
//   name-postcode  exactly one live company has the same name AND postcode
//
// Measured on 90 days of notices (13,383 winners, Dec 2026): where a number was
// also given, name + postcode agreed with it 98% of the time.
import { normalPostcode } from "./parse";
import type { Winner } from "./types";

export interface RegisterCompany {
  number: string;
  name: string;
  status: string;
  postcode?: string | null;
  sicCodes?: string[];
}
export interface Register {
  byNumber(number: string): Promise<RegisterCompany | null>;
  byName(name: string): Promise<RegisterCompany[]>;
}
export interface Match {
  company: RegisterCompany;
  by: "number" | "name-postcode";
}

const SUFFIX =
  /( (LIMITED|LTD|PLC|LLP|PUBLIC LIMITED COMPANY|LIMITED LIABILITY PARTNERSHIP|CYF|CYFYNGEDIG|CIC|COMMUNITY INTEREST COMPANY))+$/;

/** "The Acme & Sons Ltd. T/A Acme" → "ACME AND SONS" */
export function coreName(name: string): string {
  return name
    .toUpperCase()
    .replace(/&/g, " AND ")
    .split(/\bT\/A\b|\bTRADING AS\b/)[0]
    .replace(/['’.`]/g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/^THE /, "")
    .replace(SUFFIX, "");
}

const squash = (s: string) => s.replace(/ /g, "");

/** Same name, or one is a shortened form of the other ("EDF" / "EDF Energy Customers"). */
function namesAgree(a: string, b: string): boolean {
  const [x, y] = [coreName(a), coreName(b)];
  if (!x || !y) return false;
  if (squash(x) === squash(y)) return true;
  const [short, long] = [x.split(" "), y.split(" ")].sort((p, q) => p.length - q.length);
  const set = new Set(long);
  return short.every((w) => set.has(w));
}

/** Whether a stored company name is the one the notice gave. */
export const sameName = (a: string, b: string) => squash(coreName(a)) === squash(coreName(b));

const samePostcode = (w: Winner, c: RegisterCompany) => !!w.postcode && w.postcode === normalPostcode(c.postcode);
const gone = (c: RegisterCompany) => ["dissolved", "converted-closed", "closed", "removed"].includes(c.status);

export async function matchWinner(w: Winner, register: Register): Promise<Match | null> {
  if (w.claimedNumber) {
    const company = await register.byNumber(w.claimedNumber);
    if (company && !gone(company) && (namesAgree(w.name, company.name) || samePostcode(w, company))) return { company, by: "number" };
  }
  const core = squash(coreName(w.name));
  if (!w.postcode || !core) return null;
  const hits = (await register.byName(w.name)).filter((c) => !gone(c) && squash(coreName(c.name)) === core && samePostcode(w, c));
  return hits.length === 1 ? { company: hits[0], by: "name-postcode" } : null;
}
