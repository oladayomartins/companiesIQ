// ============================================================
// "When was it formed?" as one short string that fits in a URL, shared by the
// search boxes, market links and the register search. Client-safe and pure.
//
//   30d 6w 12m 5y   in the last 30 days / 6 weeks / 12 months / 5 years
//   2021            during 2021
//   since2021       from 1 January 2021
//   over10y         more than 10 years ago
// ============================================================
const UNIT = { d: "day", w: "week", m: "month", y: "year" } as const;
type Unit = keyof typeof UNIT;

function ago(n: number, unit: Unit, now: Date): string {
  const d = new Date(now);
  if (unit === "d") d.setDate(d.getDate() - n);
  else if (unit === "w") d.setDate(d.getDate() - 7 * n);
  else if (unit === "m") d.setMonth(d.getMonth() - n);
  else d.setFullYear(d.getFullYear() - n);
  return d.toISOString().slice(0, 10);
}

/** The incorporation dates a window covers. Null for anything it can't read. */
export function readWindow(win: string | null | undefined, now = new Date()): { from?: string; to?: string } | null {
  if (!win) return null;
  let m = /^(\d{1,3})([dwmy])$/.exec(win);
  if (m) return Number(m[1]) ? { from: ago(Number(m[1]), m[2] as Unit, now) } : null;
  m = /^over(\d{1,3})y$/.exec(win);
  if (m) return Number(m[1]) ? { to: ago(Number(m[1]), "y", now) } : null;
  m = /^(since)?((?:18|19|20)\d\d)$/.exec(win);
  if (m) return m[1] ? { from: `${m[2]}-01-01` } : { from: `${m[2]}-01-01`, to: `${m[2]}-12-31` };
  return null;
}

/** "last 12 months", "in 2021", "over 10 years ago". */
export function windowLabel(win: string): string {
  let m = /^(\d{1,3})([dwmy])$/.exec(win);
  if (m) return Number(m[1]) === 1 ? `last ${UNIT[m[2] as Unit]}` : `last ${Number(m[1])} ${UNIT[m[2] as Unit]}s`;
  m = /^over(\d{1,3})y$/.exec(win);
  if (m) return `over ${Number(m[1])} year${Number(m[1]) === 1 ? "" : "s"} ago`;
  m = /^(since)?(\d{4})$/.exec(win);
  return m ? `${m[1] ? "since" : "in"} ${m[2]}` : win;
}
