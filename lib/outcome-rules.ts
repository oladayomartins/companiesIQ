// ============================================================
// What a customer's own results say about which leads suit them.
//
// Each lead they mark is compared by trade, region, age and the reason it was
// worth contacting. A kind of lead that did better than their average moves up
// in their Daily Top 10, and one that did worse moves down. Small numbers mislead, so
// nothing moves until there are enough results of both sorts, and a kind with
// few results moves less. The company's score never changes: that is about the
// company, and is the same for everyone. Client-safe and pure.
// ============================================================
import type { LeadStatus } from "@/lib/lead-status";
import type { ReasonId } from "@/lib/report-brief";

const DAY = 86_400_000;

export type Outcome = Exclude<LeadStatus, "new">;
export type TraitKind = "trade" | "region" | "age" | "reason";
export interface LeadTraits {
  trade: string | null;
  region: string | null;
  age: string | null;
  reason: { id: ReasonId; title: string } | null;
}
export interface LeadOutcome {
  status: Outcome;
  changedAt: string;
  traits: LeadTraits | null;
}

/** Contacted and heard nothing for this long counts as no. */
export const SILENT_DAYS = 21;
/** Results needed before anything is learned, and of each sort. */
export const ENOUGH = 10;
export const EACH_WAY = 3;
/** Results a kind of lead needs before it is compared. */
const KIND_MIN = 3;
/** How strongly the customer's average pulls a kind with few results. */
const PULL = 4;
const MOST_EACH = 12;
const MOST = 20;

export function ageBand(formed: string | null | undefined, now = Date.now()): string | null {
  if (!formed) return null;
  const years = (now - Date.parse(formed)) / (365.25 * DAY);
  if (!Number.isFinite(years)) return null;
  return years < 2 ? "Under 2 years old" : years < 5 ? "2 to 5 years old" : years < 10 ? "5 to 10 years old" : "Over 10 years old";
}

export interface Kind {
  kind: TraitKind;
  label: string;
  /** Leads with a result, and how many of them replied or became customers. */
  n: number;
  good: number;
  /** Points added to a lead of this kind. */
  points: number;
}

export interface Learning {
  counts: Record<Outcome, number>;
  /** Leads with a clear result either way. */
  decided: number;
  good: number;
  /** Null until there are enough results. */
  kinds: Kind[] | null;
}

const valueOf = (t: LeadTraits, k: TraitKind): string | null => (k === "reason" ? t.reason?.title ?? null : t[k]);
const KINDS: TraitKind[] = ["trade", "reason", "region", "age"];
const clamp = (n: number, most: number) => Math.max(-most, Math.min(most, n));

export function learnFrom(outcomes: LeadOutcome[], now = Date.now()): Learning {
  const counts: Learning["counts"] = { contacted: 0, replied: 0, won: 0, bad_fit: 0 };
  const results: { good: boolean; traits: LeadTraits | null }[] = [];
  for (const o of outcomes) {
    counts[o.status]++;
    const good = o.status === "replied" || o.status === "won";
    if (good || o.status === "bad_fit" || now - Date.parse(o.changedAt) >= SILENT_DAYS * DAY) results.push({ good, traits: o.traits });
  }
  const good = results.filter((r) => r.good).length;
  const learned: Learning = { counts, decided: results.length, good, kinds: null };
  if (results.length < ENOUGH || good < EACH_WAY || results.length - good < EACH_WAY) return learned;

  const base = good / results.length;
  const kinds: Kind[] = [];
  for (const kind of KINDS) {
    const by = new Map<string, { n: number; good: number }>();
    for (const r of results) {
      const label = r.traits && valueOf(r.traits, kind);
      if (!label) continue;
      const k = by.get(label) ?? { n: 0, good: 0 };
      by.set(label, { n: k.n + 1, good: k.good + Number(r.good) });
    }
    for (const [label, k] of by) {
      if (k.n < KIND_MIN) continue;
      const rate = (k.good + PULL * base) / (k.n + PULL);
      kinds.push({ kind, label, ...k, points: Math.round(clamp((rate - base) * 40, MOST_EACH)) });
    }
  }
  return { ...learned, kinds: kinds.sort((a, b) => b.points - a.points || b.n - a.n) };
}

/** What the customer's results add to one lead, and the clearest good reason in words. */
export function fitFor(traits: LeadTraits, kinds: Kind[] | null): { points: number; note: string | null } {
  const matching = (kinds ?? []).filter((k) => valueOf(traits, k.kind) === k.label);
  const best = matching.filter((k) => k.points >= 3).sort((a, b) => b.points - a.points)[0];
  return { points: clamp(matching.reduce((n, k) => n + k.points, 0), MOST), note: best ? kindSentence(best) : null };
}

const LIKE: Record<TraitKind, (l: string) => string> = {
  trade: (l) => `leads in ${l}`,
  region: (l) => `leads in ${l}`,
  age: (l) => `companies ${l.charAt(0).toLowerCase()}${l.slice(1)}`,
  reason: (l) => `leads with “${l}”`,
};
/** "3 of your 4 leads in Bakeries replied or became customers." */
export const kindSentence = (k: Kind) => `${k.good} of your ${k.n} ${LIKE[k.kind](k.label)} replied or became customers.`;
