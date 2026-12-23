// How far a filing, accounts or owner filter has got through a list
// (client-safe; the checking itself is lib/checked-list.ts).
import type { SearchResult } from "@/lib/types";

export interface ListCheck {
  /** Companies settled: by one step from the API, by all of them on screen. */
  checked: number;
  /** Companies the other filters matched, up to the 5,000 one search covers. */
  of: number;
  /** Companies Companies House couldn't answer for. */
  failed: number;
  /** Pass back as `cursor` to carry on. Null when the list is finished. */
  next: string | null;
  /** Stopped to protect the shared Companies House allowance. */
  busy: boolean;
  /** More than 5,000 companies matched the other filters. */
  capped: boolean;
  /** `of` is an estimate (a big town). */
  about: boolean;
  /** Contact filter only: companies never looked up, so we can't say either way. */
  unlooked?: number;
  /** Contact filter only: the next few of those, for the look-up button. */
  lookNext?: string[];
}

/** Companies the look-up button works through in one press. */
export const LOOK_BATCH = 10;

/** Add a step to the progress so far. */
export const addStep = (sofar: ListCheck, step: ListCheck): ListCheck => ({
  ...step,
  checked: sofar.checked + step.checked,
  failed: sofar.failed + step.failed,
  ...(sofar.unlooked != null || step.unlooked != null
    ? { unlooked: (sofar.unlooked ?? 0) + (step.unlooked ?? 0), lookNext: [...(sofar.lookNext ?? []), ...(step.lookNext ?? [])].slice(0, LOOK_BATCH) }
    : {}),
});

export async function fetchStep(params: string, cursor: string): Promise<{ results: SearchResult[]; check: ListCheck }> {
  const sp = new URLSearchParams(params);
  sp.set("cursor", cursor);
  const res = await fetch(`/api/search?${sp.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.check) throw new Error(data?.error && res.status !== 502 ? data.error : "Couldn’t check more companies. Try again in a moment.");
  return data;
}

const n = (x: number) => x.toLocaleString("en-GB");
const companies = (x: number) => `${n(x)} ${x === 1 ? "company" : "companies"}`;

/** The progress line under the filters. */
export function describeCheck(c: ListCheck, matches: number): string {
  const found = matches ? `${n(matches)} ${matches === 1 ? "matches" : "match"}` : "None match";
  const parts = [
    c.next
      ? `Checked ${n(c.checked)} of ${c.about ? "about " : ""}${companies(Math.max(c.of, c.checked))}. ${found} so far.`
      : `Checked ${c.checked === 1 ? "the only company" : `all ${companies(c.checked)}`}${c.capped ? " one search covers" : ""}. ${found}.`,
  ];
  if (c.unlooked) parts.push(`Contact details have never been looked up for ${c.unlooked === c.checked ? "any of them" : `${n(c.unlooked)} of them`}, so more may have an email, phone or website than are shown.`);
  if (c.failed) parts.push(`${companies(c.failed)} couldn’t be checked just now.`);
  if (c.busy && c.next) parts.push("Paused to stay within the Companies House limit. Your progress is kept, so carry on in about five minutes.");
  if (c.capped) parts.push("More than 5,000 companies fit your other filters; narrow by town, age or SIC code to cover the rest.");
  return parts.join(" ");
}
