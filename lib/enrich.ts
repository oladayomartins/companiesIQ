// ============================================================
// Enrich-my-list: take a list of company numbers and return each one scored,
// with filing status, owner nationality and the core facts. The score is the
// report's own (lib/lens.ts), for whatever the reader sells, so a company never
// carries one number here and another on its page. Bounded (cap + concurrency),
// and it fetches only the records that lens reads: the Companies House key is
// shared with the live site.
// ============================================================
import "server-only";
import * as ch from "@/lib/companies-house";
import { buildIntelligenceReport } from "@/lib/analytics";
import { scoreLens, type LensKey } from "@/lib/lens";

export interface EnrichedRow {
  number: string;
  found: boolean;
  name: string | null;
  status: string | null;
  type: string | null;
  incorporated: string | null;
  sector: string | null;
  region: string | null;
  accountsNextDue: string | null;
  accountsOverdue: boolean | null;
  confirmationNextDue: string | null;
  confirmationOverdue: boolean | null;
  ownerNationalities: string[];
  /** Null when a record the score needs could not be read: no score beats a different one. */
  score: number | null;
  verdict: string | null;
}

const ENRICH_MAX = 50;
/** How long one run may wait for room in the shared Companies House quota. */
const WAIT_MS = 20_000;

/** The records each lens reads beyond the company profile and its owners. */
const NEEDS: Record<LensKey, { officers?: boolean; filings?: boolean; charges?: boolean }> = {
  general: { filings: true },
  digital: { officers: true },
  banking: { officers: true, charges: true, filings: true },
  legal: { officers: true, charges: true, filings: true },
  insurance: { charges: true, filings: true },
  accountancy: { officers: true, charges: true },
};

async function mapPool<T, R>(items: T[], concurrency: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

function empty(number: string): EnrichedRow {
  return {
    number,
    found: false,
    name: null,
    status: null,
    type: null,
    incorporated: null,
    sector: null,
    region: null,
    accountsNextDue: null,
    accountsOverdue: null,
    confirmationNextDue: null,
    confirmationOverdue: null,
    ownerNationalities: [],
    score: null,
    verdict: null,
  };
}

export async function enrichNumbers(
  rawNumbers: string[],
  lens: LensKey = "general"
): Promise<{ rows: EnrichedRow[]; processed: number; capped: boolean }> {
  const numbers = Array.from(new Set(rawNumbers.map((n) => n.trim().toUpperCase()).filter(Boolean)));
  const capped = numbers.length > ENRICH_MAX;
  const slice = numbers.slice(0, ENRICH_MAX);

  const until = Date.now() + WAIT_MS;

  const rows = await mapPool(slice, 4, async (number): Promise<EnrichedRow> => {
    try {
      const c = await ch.getCompany(number);
      // Filings only answer "has it ever filed accounts?" for these lenses, and
      // the profile usually says so already.
      const wantFilings = NEEDS[lens].filings && (lens === "general" || !c.accounts?.lastMadeUpTo);
      // The extra look-ups give way to people opening company pages.
      const room = await ch.waitForLow(Math.max(0, until - Date.now()));
      const [pscs, officers, filings, charges] = await Promise.all([
        ch.getPSCs(number).catch(() => null),
        !NEEDS[lens].officers ? [] : room ? ch.getOfficers(number).catch(() => null) : null,
        !wantFilings ? [] : room ? ch.getFilingHistory(number).catch(() => null) : null,
        !NEEDS[lens].charges || c.hasCharges === false ? [] : room ? ch.getCharges(number).catch(() => null) : null,
      ]);
      const nats = Array.from(new Set((pscs ?? []).filter((p) => p.active && p.nationality).map((p) => p.nationality as string)));
      const scored =
        pscs && officers && filings && charges
          ? scoreLens({ company: c, officers, filings, charges, pscs, report: buildIntelligenceReport(c), enrichment: null }, lens)
          : null;
      return {
        number,
        found: true,
        name: c.name,
        status: c.status,
        type: c.type ?? null,
        incorporated: c.incorporated ?? null,
        sector: c.primaryClassification?.sector ?? null,
        region: c.geo?.region && c.geo.region !== "Unknown" ? c.geo.region : null,
        accountsNextDue: c.accounts?.nextDue ?? null,
        accountsOverdue: c.accounts?.overdue ?? null,
        confirmationNextDue: c.confirmationStatement?.nextDue ?? null,
        confirmationOverdue: c.confirmationStatement?.overdue ?? null,
        ownerNationalities: nats,
        score: scored?.score ?? null,
        verdict: scored?.verdict ?? null,
      };
    } catch {
      return empty(number);
    }
  });

  return { rows, processed: slice.length, capped };
}
