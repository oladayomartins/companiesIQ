// ============================================================
// Buying triggers: named reasons to make contact. Each is one of the dated
// reasons in lib/report-brief.ts with a name, a rule in plain words and the
// sellers it suits, so a trigger can never say something the report doesn't.
// Client-safe and pure.
// ============================================================
import type { Reason, ReasonId, TradingLabel } from "@/lib/report-brief";

export type TriggerId = "woke" | "new-owner" | "first-charge" | "stepped-up" | "group" | "no-website";

export interface Trigger {
  id: TriggerId;
  name: string;
  rule: string;
  suits: string;
}

export const TRIGGERS: Trigger[] = [
  { id: "woke", name: "Woke from dormancy", rule: "Dormant accounts, followed by accounts that are not dormant.", suits: "accountants, banks and web agencies" },
  { id: "new-owner", name: "New owner", rule: "A new controlling person registered in the last 12 months, who was not already a director.", suits: "accountants, lawyers and insurers" },
  { id: "first-charge", name: "First borrowing", rule: "Its first secured loan registered in the last 12 months.", suits: "lenders, brokers and advisers" },
  { id: "stepped-up", name: "Outgrowing small accounts", rule: "Moved up from micro-entity accounts to fuller ones.", suits: "accountants and software sellers" },
  { id: "group", name: "Expanding group", rule: "A director opened another company in the same trade in the last 12 months.", suits: "property, recruitment and IT" },
  { id: "no-website", name: "Trading without a website", rule: "Looks like it is trading, and our search for its own website found none.", suits: "web and marketing agencies" },
];

const BY_ID = Object.fromEntries(TRIGGERS.map((t) => [t.id, t])) as Record<string, Trigger | undefined>;
export const triggerFor = (id: ReasonId | string | null | undefined): Trigger | undefined => BY_ID[id ?? ""];
export const readTrigger = (v: string | null | undefined): TriggerId | undefined => triggerFor(v)?.id;

/** What a check found out about one company, as shown on a list row. */
export interface LeadSignals {
  trading: TradingLabel;
  /** Why, in one sentence. */
  tradingNote: string;
  reasons: Reason[];
  checkedAt: string;
}
