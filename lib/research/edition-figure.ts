/** Count, period and yearly change, as a published market report states them in
 *  its own summary. Null for anything that isn't one of those reports. */
export function editionFigure(excerpt: string | null | undefined): { count: string; period: string; change: number } | null {
  const m = excerpt?.match(/^([\d,]+) new .*? in (Q\d \d{4}) \(([+\u2212-])([\d.]+)%/);
  return m ? { count: m[1], period: m[2], change: (m[3] === "+" ? 1 : -1) * Number(m[4]) } : null;
}
