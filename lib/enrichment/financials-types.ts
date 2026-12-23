// Client-safe financials type (no server deps) so the report card can import it.

/**
 * Financials parsed from a company's latest filed accounts (iXBRL) at Companies
 * House. Evidence-first: each figure is an as-filed value for the stated period,
 * or null = "Not Assessed" (no machine-readable accounts, or the concept wasn't
 * tagged). Values are whole GBP, as filed — a signal, not an audited verdict.
 */
export interface CompanyFinancials {
  companyNumber: string;
  assessed: boolean; // true when machine-readable accounts were found + parsed
  accountsType: string | null; // see accountsTypeOf in accounts-filing.ts
  periodEnd: string | null; // the accounts' made-up-to / period-end date
  filedOn: string | null; // filing date at Companies House
  turnover: number | null;
  netAssets: number | null; // net worth
  cash: number | null;
  employees: number | null;
  // Prior-year comparatives (from the same accounts) — for the growth signal.
  prevPeriodEnd: string | null;
  prevTurnover: number | null;
  prevNetAssets: number | null;
  prevEmployees: number | null;
  source: string | null; // provenance label
  checkedAt: string;
}

/** Accounts for a period that ended longer ago than this say nothing about growth now. */
const OLD_FIGURES_DAYS = 730;

export type GrowthTier = "Growing" | "Stable" | "Declining" | null;

/**
 * Year-on-year growth from the filed accounts' current vs prior period. A
 * derived SIGNAL from as-filed figures — not a verdict. null when there's no
 * comparable prior year, or when the accounts are over two years old: a rise in
 * 2015 does not make a company "Growing" today. Turnover leads the tier; net
 * worth is the fallback.
 */
export function financialGrowth(f: CompanyFinancials): { netWorthPct: number | null; turnoverPct: number | null; tier: GrowthTier; old: boolean } {
  const end = f.periodEnd ? Date.parse(f.periodEnd) : NaN;
  if (Number.isFinite(end) && Date.now() - end > OLD_FIGURES_DAYS * 86_400_000) return { netWorthPct: null, turnoverPct: null, tier: null, old: true };
  const pct = (cur: number | null, prev: number | null): number | null => {
    if (cur == null || prev == null || prev === 0) return null;
    if (prev < 0) return cur > prev ? 100 : cur < prev ? -100 : 0; // sign-aware, capped
    return Math.round(((cur - prev) / prev) * 100);
  };
  const netWorthPct = pct(f.netAssets, f.prevNetAssets);
  const turnoverPct = pct(f.turnover, f.prevTurnover);
  const primary = turnoverPct != null ? turnoverPct : netWorthPct;
  const tier: GrowthTier = primary == null ? null : primary >= 10 ? "Growing" : primary <= -10 ? "Declining" : "Stable";
  return { netWorthPct, turnoverPct, tier, old: false };
}

/** One year's accounts, for the several-years table. Null = not in the accounts. */
export interface AccountsYear {
  periodEnd: string;
  type: string | null;
  turnover: number | null;
  netAssets: number | null;
  cash: number | null;
  employees: number | null;
}
