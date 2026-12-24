// Turns an official award notice (OCDS JSON) into its winners. Pure.
import type { ContractSource, Winner } from "./types";

interface Party {
  id?: string;
  name?: string | null;
  roles?: string[];
  identifier?: { scheme?: string; id?: string };
  additionalIdentifiers?: { scheme?: string; id?: string }[];
  address?: { postalCode?: string; streetAddress?: string };
  details?: { scale?: string };
}
interface Money {
  amount?: number;
  currency?: string;
}
export interface Release {
  ocid: string;
  id: string;
  date: string;
  buyer?: { name?: string };
  tender?: { title?: string };
  parties?: Party[];
  awards?: {
    id?: string;
    status?: string;
    date?: string;
    value?: Money;
    suppliers?: { id?: string; name?: string }[];
    documents?: { documentType?: string; url?: string }[];
  }[];
  contracts?: { awardID?: string; dateSigned?: string; value?: Money }[];
}

const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/;

export function normalPostcode(text?: string | null): string | null {
  const m = (text ?? "").toUpperCase().match(POSTCODE);
  return m ? `${m[1]} ${m[2]}` : null;
}

export function normalNumber(id?: string | null): string | null {
  const s = String(id ?? "").replace(/\s/g, "").toUpperCase();
  if (/^\d{5,8}$/.test(s)) return s.padStart(8, "0");
  return /^[A-Z]{2}\d{6}$|^[A-Z]{2}\d{5}[A-Z]$/.test(s) ? s : null;
}

// One notice claimed £200bn for one contract; the largest believable was £3.6bn.
const MAX_VALUE = 10_000_000_000;

/** 0 and 1 are filed when the value is withheld. */
function pounds(m?: Money): number | null {
  if (!m || typeof m.amount !== "number" || !(m.amount > 1) || m.amount > MAX_VALUE) return null;
  return !m.currency || m.currency === "GBP" ? Math.round(m.amount) : null;
}

const day = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null);

function noticeUrl(source: ContractSource, r: Release): string {
  if (source === "fts") return `https://www.find-tender.service.gov.uk/Notice/${encodeURIComponent(r.id)}`;
  // Contracts Finder release ids are the notice's own id plus a revision number.
  return `https://www.contractsfinder.service.gov.uk/Notice/${encodeURIComponent(r.id.slice(0, 36))}`;
}

/** One entry per winning organisation, its lots in this notice added together. */
export function winnersOf(source: ContractSource, r: Release): Winner[] {
  const publishedOn = day(r.date);
  const title = r.tender?.title?.replace(/\s+/g, " ").trim();
  const buyer = r.buyer?.name?.replace(/\s+/g, " ").trim();
  if (!publishedOn || !title || !buyer) return [];

  const parties = new Map((r.parties ?? []).filter((p) => p.roles?.includes("supplier")).map((p) => [p.id, p]));
  const contracts = new Map((r.contracts ?? []).map((c) => [c.awardID, c]));
  const found = new Map<string, Winner>();

  for (const a of r.awards ?? []) {
    if (a.status && a.status !== "active") continue;
    const suppliers = a.suppliers ?? [];
    const contract = contracts.get(a.id);
    const value = pounds(a.value) ?? pounds(contract?.value);
    // Some buyers put the contract's start date here. A win can't be announced
    // before it happened, so a later date is treated as "not given".
    const given = day(a.date) ?? day(contract?.dateSigned);
    const awardDate = given && given <= publishedOn ? given : null;

    for (const s of suppliers) {
      const p = parties.get(s.id);
      const name = (p?.name ?? s.name ?? "").trim();
      if (!name) continue;
      const key = s.id ?? name;
      const seen = found.get(key);
      if (seen) {
        seen.valueGbp = seen.valueGbp == null || value == null ? null : seen.valueGbp + value;
        seen.winners = Math.max(seen.winners, suppliers.length);
        if (awardDate && (!seen.awardDate || awardDate > seen.awardDate)) seen.awardDate = awardDate;
        continue;
      }
      // Find a Tender sometimes gives the number with no scheme named.
      const ids = [p?.identifier, ...(p?.additionalIdentifiers ?? [])].filter((i) => i && (!i.scheme || i.scheme === "GB-COH"));
      const scale = p?.details?.scale;
      found.set(key, {
        ocid: r.ocid,
        name,
        claimedNumber: ids.map((i) => normalNumber(i!.id)).find(Boolean) ?? null,
        postcode: normalPostcode(p?.address?.postalCode) ?? normalPostcode(p?.address?.streetAddress),
        smallerFirm: scale === "sme" ? true : scale === "large" ? false : null,
        title: title.slice(0, 300),
        buyer: buyer.slice(0, 200),
        valueGbp: value,
        winners: suppliers.length,
        awardDate,
        publishedOn,
        source,
        noticeUrl: noticeUrl(source, r),
      });
    }
  }
  return [...found.values()];
}
