// ============================================================
// What a customer's clients have in common, and which companies share it: the
// same trade first, then the same postcode area, then a similar age. Every
// company listed says how it matches, so there is no score to explain.
// Client-safe and pure.
// ============================================================
import type { SearchResult } from "@/lib/types";
import { tradeName } from "@/lib/sic";

/** Fewer clients than this describe nobody in particular. */
export const FEWEST_CLIENTS = 3;
export const MOST_LISTED = 200;
/** Trades searched. */
const TRADES = 4;
const TOWNS = 3;
/** Codes that say nothing about what a company does. */
const VAGUE = new Set(["74990", "99999", "82990", "96090", "70100"]);

export interface ClientFacts {
  sicCodes: string[];
  area: string | null;
  town: string | null;
  formed: string | null;
}

export interface Shared {
  /** Clients compared. */
  clients: number;
  trades: { code: string; label: string; n: number }[];
  areas: { area: string; n: number }[];
  towns: string[];
  /** Years formed that hold the middle of the list. */
  formed: { from: number; to: number } | null;
}

const tally = (values: (string | null)[]) => {
  const m = new Map<string, number>();
  for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
const tidyTown = (t: string | null) => t?.trim().toLowerCase().replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()) || null;

export function sharedBy(clients: ClientFacts[]): Shared {
  const years = clients.map((c) => Number(c.formed?.slice(0, 4))).filter(Boolean).sort((a, b) => a - b);
  const at = (q: number) => years[Math.round(q * (years.length - 1))];
  return {
    clients: clients.length,
    trades: tally(clients.flatMap((c) => [...new Set(c.sicCodes)].filter((s) => !VAGUE.has(s))))
      .slice(0, TRADES)
      .map(([code, n]) => ({ code, label: tradeName(code), n })),
    areas: tally(clients.map((c) => c.area)).map(([area, n]) => ({ area, n })),
    towns: tally(clients.map((c) => tidyTown(c.town))).slice(0, TOWNS).map(([t]) => t),
    formed: years.length ? { from: at(0.1), to: at(0.9) } : null,
  };
}

export interface Lookalike {
  number: string;
  name: string;
  trade: string | null;
  sector: string | null;
  town: string | null;
  region: string | null;
  formed: string | null;
  /** "Same trade as 12 of your clients". */
  why: string[];
}

const asMany = (n: number) => `${n} of your clients`;

/** The closest matches, best first. `skip`: clients, saved leads and companies already watched. */
export function rankLookalikes(shared: Shared, found: SearchResult[], skip: Set<string>): Lookalike[] {
  const trade = new Map(shared.trades.map((t) => [t.code, t.n]));
  const area = new Map(shared.areas.map((a) => [a.area, a.n]));
  const seen = new Set(skip);
  const out: (Lookalike & { value: number })[] = [];
  for (const r of found) {
    if (seen.has(r.number) || r.status !== "active") continue;
    seen.add(r.number);
    const code = r.sicCodes.filter((s) => trade.has(s)).sort((a, b) => trade.get(b)! - trade.get(a)!)[0];
    if (!code) continue;
    const inTrade = trade.get(code)!;
    const inArea = area.get(/^[A-Z]{1,2}/.exec((r.postcode ?? "").trim().toUpperCase())?.[0] ?? "") ?? 0;
    const year = Number(r.incorporated?.slice(0, 4));
    const sameAge = !!shared.formed && year >= shared.formed.from && year <= shared.formed.to;
    out.push({
      number: r.number,
      name: r.name,
      trade: tradeName(code),
      sector: r.classification?.sector ?? null,
      town: r.locality ?? null,
      region: r.region && r.region !== "Unknown" ? r.region : null,
      formed: r.incorporated ?? null,
      why: [`Same trade as ${asMany(inTrade)}`, inArea ? `Same postcode area as ${asMany(inArea)}` : "", sameAge ? "Similar age" : ""].filter(Boolean),
      value: (50 * inTrade + 35 * inArea) / shared.clients + (inArea ? 15 : 0) + (sameAge ? 10 : 0),
    });
  }
  return out
    .sort((a, b) => b.value - a.value || (b.formed ?? "").localeCompare(a.formed ?? "") || a.number.localeCompare(b.number))
    .slice(0, MOST_LISTED)
    .map(({ value: _, ...l }) => l);
}
