// Which companies make the Daily Top 10, and in what order. Client-safe and pure.
import { mattersTo, type Reason, type ReasonId, type TradingLabel } from "@/lib/report-brief";
import type { LensKey } from "@/lib/lens";

const DAY = 86_400_000;
/** A new list starts at 05:30 UTC, when the morning job runs, not at midnight. */
const STARTS_MS = 5.5 * 3_600_000;
export const leadDay = (now = Date.now()): string => new Date(now - STARTS_MS).toISOString().slice(0, 10);

export interface DailyLead {
  number: string;
  name: string;
  trade: string | null;
  town: string | null;
  reason: { id: ReasonId; title: string; date: string | null; detail: string };
  trading: TradingLabel;
  tradingNote: string;
  /** "Email and phone on file". Null: not looked up, or nothing found. */
  onFile: string | null;
  /** What the customer's own results say about leads like it. */
  learned?: string;
}

export interface DailyList {
  day: string;
  /** The saved markets it came from. Empty: the whole UK. */
  basis: string;
  leads: DailyLead[];
}

/** Later than this with a filing, a company has more likely been given up than forgotten. */
const LATE_DAYS = 90;

/** Every company has a filing due sooner or later, so it is never news. Below any real change; fills a list that is short. */
export const isRoutine = (r: Pick<Reason, "id">) => r.id === "due";
const ROUTINE = 1000;

/**
 * The reason a lead is shown with: something that happened, before a routine
 * deadline. Bad news isn't one, except a recent late filing to someone who fixes them.
 */
export const leadReason = (reasons: Reason[], lens: LensKey, now = Date.now()): Reason | undefined => {
  const usable = reasons.filter((r) => !r.caution || (r.id === "overdue" && mattersTo("overdue", lens) && now - Date.parse(r.date ?? "") <= LATE_DAYS * DAY));
  return usable.find((r) => !isRoutine(r)) ?? usable[0];
};

/** How good a lead is today, or null when it isn't one. Reasons come ranked for the customer. */
export function leadValue(trading: TradingLabel, reasons: Reason[], lens: LensKey, now = Date.now()): number | null {
  if (trading === "Probably inactive" || trading === "Closed") return null;
  // Closing, insolvent or being struck off: whatever else happened, not a lead.
  if (reasons.some((r) => r.id === "closed" || r.id === "insolvent" || r.id === "strike-off")) return null;
  if (reasons.some((r) => r.id === "overdue" && now - Date.parse(r.date ?? "") > LATE_DAYS * DAY)) return null;
  const top = leadReason(reasons, lens, now);
  if (!top) return null;
  const days = top.date ? (now - Date.parse(top.date)) / DAY : 365;
  const fresh = Math.max(0, 20 * (1 - Math.max(0, days) / 180)); // this week beats last winter
  // A new company can't show it is trading yet, so that isn't held against it.
  const alive = trading === "Trading" ? 10 : trading === "Probably trading" ? 5 : top.id === "new-company" ? 0 : -20;
  return top.rank + fresh + alive - (isRoutine(top) ? ROUTINE : 0);
}
