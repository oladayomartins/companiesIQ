// How a contract win reads on screen. Pure.
import { fmtDate } from "@/lib/format";
import type { ContractWin } from "./types";

function gbp(n: number): string {
  if (n >= 999_500_000) return `£${(n / 1e9).toFixed(1).replace(/\.0$/, "")}bn`;
  if (n >= 999_500) return `£${(n / 1e6).toFixed(1).replace(/\.0$/, "")}m`;
  return n >= 1_000 ? `£${Math.round(n / 1_000)}k` : `£${n}`;
}

/** A framework's total covers every winner, so never show it as this company's. */
export function valueText(w: Pick<ContractWin, "value_gbp" | "winners">): { main: string; note: string | null } {
  const shared = w.winners > 1 ? `${w.winners.toLocaleString("en-GB")} winners` : null;
  if (w.value_gbp == null) return { main: "Not given", note: shared };
  return { main: gbp(w.value_gbp), note: shared ? `shared by ${shared}` : null };
}

export function dateText(w: Pick<ContractWin, "award_date" | "published_on">): { main: string; note: string } {
  return w.award_date
    ? { main: fmtDate(w.award_date), note: `published ${fmtDate(w.published_on)}` }
    : { main: fmtDate(w.published_on), note: "published; award date not given" };
}

export interface Covered {
  from: string;
  to: string;
}

/** The latest unbroken run of days collected from both services. Older days are
 *  added a few at a time, so a long period must never look complete before it is. */
export function covered(days: { source: string; day: string }[]): Covered | null {
  const [fts, cf] = ["fts", "cf"].map((s) => new Set(days.filter((d) => d.source === s).map((d) => d.day)));
  const to = [...fts].filter((d) => cf.has(d)).sort().at(-1);
  if (!to) return null;
  let from = to;
  for (;;) {
    const before = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    if (!fts.has(before) || !cf.has(before)) return { from, to };
    from = before;
  }
}
