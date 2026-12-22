// Which filing holds a company's latest accounts. Pure, so the site and
// scripts/backfill-financials.mts share one rule.

interface Filing {
  type?: string;
  description?: string;
  description_values?: { made_up_date?: string };
  links?: { document_metadata?: string };
}

/**
 * The newest filing that is the company's own accounts. Companies House files
 * two other things under "accounts": notices of a new year-end (AA01) and the
 * parent company's accounts (PARENT_ACC). Neither has this company's figures.
 */
export function latestAccounts<T extends Filing>(filings: T[]): T | undefined {
  return filings.find(
    (f) => (/^AA(MD)?$/.test(f.type ?? "") || (f.description ?? "").startsWith("accounts-")) && f.links?.document_metadata,
  );
}

/** The date the accounts are made up to; null if it is in the future (the register has 1975 as 2075). */
export function madeUpDate(f: Filing, now = new Date()): string | null {
  const d = f.description_values?.made_up_date;
  return d && d <= now.toISOString().slice(0, 10) ? d : null;
}
