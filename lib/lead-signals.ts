// ============================================================
// What has happened at a company and whether it is trading, for lists and the
// Daily Top 10. The rules are the report's own (lib/report-brief.ts); this only
// decides what to ask Companies House, and keeps the answer.
//
// Two requests a company: its profile and its latest filings. Owners and charges
// are only asked for when a filing says there is something to see, and directors
// only when there is a new owner who might already have been one.
// ============================================================
import "server-only";
import * as ch from "@/lib/companies-house";
import { toTimeline } from "@/lib/changes";
import type { Priority } from "@/lib/ch-quota";
import { FIRST_FILINGS } from "@/lib/filings";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { readCache as storedFinancials } from "@/lib/enrichment/financials";
import { buildReasons, tradingCheck, type Reason, type Sibling, type TradingLabel } from "@/lib/report-brief";
import { triggerFor, type LeadSignals } from "@/lib/triggers";
import type { Officer, SearchResult } from "@/lib/types";

const DAY = 86_400_000;
export const SIGNALS_TTL_MS = 7 * DAY;
const CHUNK = 200; // keeps the .in() filter inside a request URL
/** A director on more boards than this is usually a formation agent or nominee. */
const TOO_MANY_BOARDS = 20;

const recent = (iso?: string | null, days = 365) => !!iso && Date.now() - Date.parse(iso) <= days * DAY;
const isFresh = (iso: unknown) => typeof iso === "string" && Date.now() - Date.parse(iso) < SIGNALS_TTL_MS;

export const chunksOf = <T,>(xs: T[], size = CHUNK): T[][] => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));

/** Ask Companies House about one company. Throws when it can't answer. */
export async function readSignals(number: string, priority?: Priority): Promise<LeadSignals> {
  const [company, filings, fin] = await Promise.all([
    ch.getCompany(number, priority),
    ch.getFilingHistory(number, { priority }),
    storedFinancials(number).catch(() => null),
  ]);
  const events = toTimeline(filings, null);
  const seen = (label: string) => events.some((e) => e.label === label && recent(e.date));
  const [pscs, charges] = await Promise.all([
    seen("Ownership changed") ? ch.getPSCs(number, priority) : [],
    company.hasCharges && (seen("Charge registered") || filings.length >= FIRST_FILINGS) ? ch.getCharges(number, priority) : [],
  ]);
  const reasonsWith = (officers: Officer[]) => buildReasons({ company, officers, filings, charges, pscs }, fin, "general");
  let reasons = reasonsWith([]);
  if (reasons.some((r) => r.id === "new-owner") && pscs.some((p) => p.active && p.kind === "individual")) {
    // Board changes aren't looked up for other companies, so they aren't added for these.
    reasons = reasonsWith(await ch.getOfficers(number, priority)).filter((r) => r.id !== "new-director" && r.id !== "director-left");
  }
  const check = tradingCheck({ company, filings }, fin, null);
  return {
    trading: check.label,
    tradingNote: check.summary,
    reasons,
    checkedAt: new Date().toISOString(),
  };
}

/** Fresh stored answers. */
export async function storedSignals(numbers: string[]): Promise<Map<string, LeadSignals>> {
  const db = getSupabaseAdmin();
  const out = new Map<string, LeadSignals>();
  if (!db) return out;
  await Promise.all(
    chunksOf(numbers).map(async (part) => {
      const { data } = await db.from("company_signals").select("company_number,trading,trading_note,reasons,checked_at").in("company_number", part);
      for (const r of data ?? []) {
        if (!isFresh(r.checked_at)) continue;
        out.set(r.company_number as string, {
          trading: r.trading as TradingLabel,
          tradingNote: r.trading_note as string,
          reasons: ((r.reasons ?? []) as Reason[]).filter(stillTrue),
          checkedAt: r.checked_at as string,
        });
      }
    })
  );
  return out;
}

/** Deadlines are counted in days, so a stored one reads wrong a day later. */
const stillTrue = (r: Reason) => r.id !== "due" && r.id !== "overdue";

export async function saveSignals(rows: Map<string, LeadSignals>): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db || !rows.size) return;
  const { error } = await db.from("company_signals").upsert(
    [...rows].map(([company_number, s]) => ({ company_number, trading: s.trading, trading_note: s.tradingNote, reasons: s.reasons, checked_at: s.checkedAt })),
    { onConflict: "company_number" }
  );
  if (error) console.error("[signals] not saved", error.message);
}

/** Put what is already stored on a list's rows. Asks nothing, and never fails a search. */
export async function withStoredSignals<T extends SearchResult>(rows: T[]): Promise<T[]> {
  const stored = await storedSignals(rows.map((r) => r.number)).catch(() => new Map<string, LeadSignals>());
  if (!stored.size) return rows;
  return rows.map((r) => {
    const s = stored.get(r.number);
    if (!s) return r;
    const top = s.reasons.find((x) => triggerFor(x.id));
    return { ...r, trading: s.trading, tradingNote: s.tradingNote, ...(top && !r.trigger ? { trigger: { name: triggerFor(top.id)!.name, date: top.date, detail: top.detail } } : {}) };
  });
}

// ---- Expanding group --------------------------------------------------------

/** Same trade: the first three digits of any SIC code in common. */
export const sameTrade = (a: string[], b: string[]) => a.some((x) => b.some((y) => x.length >= 4 && x.slice(0, 3) === y.slice(0, 3)));

export interface GroupSubject {
  number: string;
  incorporated?: string;
  sicCodes: string[];
}

/**
 * A company in the same trade that one of the directors opened in the last year.
 * `officers` when the caller already has them. Throws when it can't be asked.
 */
export async function findSibling(c: GroupSubject, officers?: Officer[], priority?: Priority): Promise<Sibling | null> {
  // The second company has to be the newer one, so a new company can't be "expanding".
  if (!c.sicCodes.length || !c.incorporated || recent(c.incorporated)) return null;
  const board = (officers ?? (await ch.getOfficers(c.number, priority)))
    .filter((o) => o.status === "active" && o.officerId && o.kind !== "company" && /director|member/i.test(o.role))
    .slice(0, 3);
  const joined = (
    await Promise.all(
      board.map(async (d) => {
        const p = await ch.getOfficerAppointments(d.officerId!, priority);
        if (p.totalAppointments > TOO_MANY_BOARDS) return [];
        return p.appointments
          .filter((a) => a.active && a.companyNumber && a.companyNumber !== c.number && recent(a.appointed) && (a.companyStatus ?? "active") === "active")
          .map((a) => ({ number: a.companyNumber, director: d.name, appointed: a.appointed! }));
      })
    )
  )
    .flat()
    .sort((a, b) => b.appointed.localeCompare(a.appointed));
  for (const j of joined.slice(0, 3)) {
    const other = await ch.getCompany(j.number, priority);
    // Joining an established board is not opening a company.
    if (recent(other.incorporated) && sameTrade(c.sicCodes, other.sicCodes)) {
      return { number: other.number, name: other.name, incorporated: other.incorporated!, director: j.director };
    }
  }
  return null;
}

/** For one company page: the stored answer, or a fresh one when there is allowance to spare. */
export async function siblingFor(c: GroupSubject, officers: Officer[]): Promise<Sibling | null> {
  try {
    const stored = await storedSiblings([c.number]);
    if (stored.has(c.number)) return stored.get(c.number)!;
    if (!ch.canAffordLow(6)) return null;
    const found = await findSibling(c, officers, "low");
    await saveSiblings(new Map([[c.number, found]]));
    return found;
  } catch {
    return null;
  }
}

/** Stored answers, including "none". Missing from the map: never asked, or too long ago. */
export async function storedSiblings(numbers: string[]): Promise<Map<string, Sibling | null>> {
  const db = getSupabaseAdmin();
  const out = new Map<string, Sibling | null>();
  if (!db) return out;
  await Promise.all(
    chunksOf(numbers).map(async (part) => {
      const { data } = await db.from("company_groups").select("company_number,sibling,checked_at").in("company_number", part);
      for (const r of data ?? []) if (isFresh(r.checked_at)) out.set(r.company_number as string, (r.sibling as Sibling | null) ?? null);
    })
  );
  return out;
}

export async function saveSiblings(rows: Map<string, Sibling | null>): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db || !rows.size) return;
  const { error } = await db
    .from("company_groups")
    .upsert([...rows].map(([company_number, sibling]) => ({ company_number, sibling, checked_at: new Date().toISOString() })), { onConflict: "company_number" });
  if (error) console.error("[signals] group not saved", error.message);
}
