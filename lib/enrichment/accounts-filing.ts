// Which filing holds a company's latest accounts. Pure, so the site and
// scripts/backfill-financials.mts share one rule.

interface Filing {
  type?: string;
  description?: string;
  description_values?: { made_up_date?: string };
  links?: { document_metadata?: string };
}

/** Not a year-end notice or the parent's accounts (see latestAccounts). */
export function isOwnAccounts(f: Filing): boolean {
  return /^AA(MD)?$/.test(f.type ?? "") || (f.description ?? "").startsWith("accounts-");
}

/**
 * The newest filing that is the company's own accounts. Companies House files
 * two other things under "accounts": notices of a new year-end (AA01) and the
 * parent company's accounts (PARENT_ACC). Neither has this company's figures.
 */
export function latestAccounts<T extends Filing>(filings: T[]): T | undefined {
  return filings.find((f) => isOwnAccounts(f) && f.links?.document_metadata);
}

/** The date the accounts are made up to; null if it is in the future (the register has 1975 as 2075). */
export function madeUpDate(f: Filing, now = new Date()): string | null {
  const d = f.description_values?.made_up_date;
  return d && d <= now.toISOString().slice(0, 10) ? d : null;
}

// Companies House's description codes, most specific first: "total-exemption-full"
// is a small company's accounts, not full ones. The register itself spells
// subsidiary "subsiduary".
const TYPES: [RegExp, string][] = [
  [/micro/, "micro-entity"],
  [/dormant/, "dormant"],
  [/subsid/, "subsidiary"],
  [/total-exemption/, "total-exemption"],
  [/partial-exemption/, "partial-exemption"],
  [/abridged/, "abridged"],
  [/medium/, "medium"],
  [/small/, "small"],
  [/group/, "group"],
  [/full/, "full"],
  [/interim/, "interim"],
  [/initial/, "initial"],
];

/** The kind of accounts, from the filing's description code; "accounts" when it isn't one we know. */
export function accountsTypeOf(description?: string): string | null {
  if (!description) return null;
  const d = description.toLowerCase();
  return TYPES.find(([re]) => re.test(d))?.[1] ?? "accounts";
}

const LABELS: Record<string, string> = {
  "micro-entity": "Micro-entity accounts",
  dormant: "Dormant accounts",
  subsidiary: "Subsidiary accounts",
  "total-exemption": "Total exemption accounts",
  "partial-exemption": "Partial exemption accounts",
  abridged: "Abridged accounts",
  medium: "Medium company accounts",
  small: "Small company accounts",
  group: "Group accounts",
  full: "Full accounts",
  interim: "Interim accounts",
  initial: "Initial accounts",
};

/**
 * The label for accounts made up to `periodEnd`. The filing history decides
 * where it has that filing. Until 2026-12-23 total exemption accounts were saved
 * as "full", so a saved "full" the history can't confirm gets no label.
 */
export function accountsLabel(
  saved: string | null,
  periodEnd: string | null,
  filings: { accounts?: { type: string; madeUpTo: string | null } }[],
): string | null {
  const filed = periodEnd ? filings.find((f) => f.accounts?.madeUpTo === periodEnd)?.accounts : undefined;
  const type = filed?.type ?? (saved === "full" ? null : saved);
  return (type && LABELS[type]) || null;
}
