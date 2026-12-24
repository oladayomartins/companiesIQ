// A matched winner as a database row. Pure.
import { classifySic } from "@/lib/sic";
import { resolveGeo } from "@/lib/geography";
import { titleCaseName } from "@/lib/format";
import type { Match } from "./match";
import type { ContractWin, Winner } from "./types";

export type NewWin = ContractWin & { matched_by: Match["by"]; win_key: string };

export function toRow(w: Winner, { company, by }: Match): NewWin {
  const wonOn = w.awardDate ?? w.publishedOn;
  const sic = company.sicCodes?.[0] ? classifySic(company.sicCodes[0]) : null;
  const region = resolveGeo({ postcode: company.postcode ?? undefined }).region;
  return {
    id: `${w.ocid}|${company.number}|${wonOn}`,
    company_number: company.number,
    company_name: company.name,
    company_status: company.status,
    sector: sic?.sector ?? null,
    category: sic?.category ?? null,
    region: region === "Unknown" ? null : region,
    title: w.title,
    buyer: titleCaseName(w.buyer, { acronyms: true }),
    value_gbp: w.valueGbp,
    winners: w.winners,
    smaller_firm: w.smallerFirm,
    award_date: w.awardDate,
    published_on: w.publishedOn,
    won_on: wonOn,
    source: w.source,
    notice_url: w.noticeUrl,
    matched_by: by,
    // Larger contracts are published on both services, with different ids.
    win_key: `${company.number}|${wonOn}|${w.title.toLowerCase().replace(/[^a-z0-9]+/g, "")}`,
  };
}
