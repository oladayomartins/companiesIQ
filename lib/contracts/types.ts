// Public contract wins: shared shapes. See docs/contract-wins.md.
export type ContractSource = "fts" | "cf";

export const SOURCE_NAME: Record<ContractSource, string> = { fts: "Find a Tender", cf: "Contracts Finder" };

/** One winner of one notice, before it is matched to a company. */
export interface Winner {
  ocid: string;
  name: string;
  /** Company number typed by the buyer. A claim, not a fact: see match.ts. */
  claimedNumber: string | null;
  postcode: string | null;
  smallerFirm: boolean | null;
  title: string;
  buyer: string;
  valueGbp: number | null;
  winners: number;
  awardDate: string | null;
  publishedOn: string;
  source: ContractSource;
  noticeUrl: string;
}

/** A row of public.contract_wins, as the app reads it. */
export interface ContractWin {
  id: string;
  company_number: string;
  company_name: string;
  company_status: string | null;
  sector: string | null;
  category: string | null;
  region: string | null;
  title: string;
  buyer: string;
  value_gbp: number | null;
  winners: number;
  smaller_firm: boolean | null;
  award_date: string | null;
  published_on: string;
  won_on: string;
  source: ContractSource;
  notice_url: string;
}
