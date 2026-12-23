// Where a saved lead has got to. Pure and client-safe: the prospects screen, the
// API and the CSV all read it. Stored in prospect_list_items (supabase/daily-use.sql).
import type { BadgeTone } from "@/components/ds";

export const LEAD_STATUSES = [
  { key: "new", label: "New", tone: "neutral" },
  { key: "contacted", label: "Contacted", tone: "info" },
  { key: "replied", label: "Replied", tone: "accent" },
  { key: "won", label: "Won", tone: "pos" },
  { key: "bad_fit", label: "Bad fit", tone: "neg" },
] as const satisfies readonly { key: string; label: string; tone: BadgeTone }[];

export type LeadStatus = (typeof LEAD_STATUSES)[number]["key"];
export const NOTE_LIMIT = 2000;

export const isLeadStatus = (v: unknown): v is LeadStatus => LEAD_STATUSES.some((s) => s.key === v);
export const statusLabel = (s: LeadStatus) => LEAD_STATUSES.find((x) => x.key === s)!.label;
/** A lead marked "Bad fit" is finished with, so its date no longer asks for anything. */
export const FOLLOWED_UP = LEAD_STATUSES.map((s) => s.key).filter((k) => k !== "bad_fit");

/** Today's date in the UK, as YYYY-MM-DD. */
export const ukToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** A real calendar date in a sensible year. A half-typed year reads as 0202. */
export function isFollowUpDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^20\d\d-\d\d-\d\d$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

export const isDue = (i: { status: LeadStatus; followUpOn: string | null }, today: string) => !!i.followUpOn && i.followUpOn <= today && i.status !== "bad_fit";
