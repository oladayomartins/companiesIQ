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
}

/** Add a step to the progress so far. */
export const addStep = (sofar: ListCheck, step: ListCheck): ListCheck => ({
  ...step,
  checked: sofar.checked + step.checked,
  failed: sofar.failed + step.failed,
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
  if (c.failed) parts.push(`${companies(c.failed)} couldn’t be checked just now.`);
  if (c.busy && c.next) parts.push("Paused to stay within the Companies House limit. Your progress is kept, so carry on in about five minutes.");
  if (c.capped) parts.push("More than 5,000 companies fit your other filters; narrow by town, age or SIC code to cover the rest.");
  return parts.join(" ");
}
