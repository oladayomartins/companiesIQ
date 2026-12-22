"use client";
// One industry's live counts on a marketing page. The page is built once an
// hour, and if Companies House was busy at that moment the counts were missing
// for everyone until the next build. So when they are missing, ask again from
// the browser; if they still can't be had, say nothing rather than "unavailable".
import { useEffect, useState } from "react";
import { fmtNumber } from "@/lib/format";

type Counts = { new30: number; active: number };

export function SectorCounts({ sector, initial }: { sector: string; initial: Counts | null }) {
  const [m, setM] = useState<Counts | null>(initial);
  useEffect(() => {
    if (initial) return;
    let live = true;
    fetch(`/api/market-summary?sector=${encodeURIComponent(sector)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d?.summary) setM(d.summary);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sector, initial]);
  if (!m) return null;
  return (
    <p className="lead-sector__stats">
      <strong>{fmtNumber(m.new30)}</strong> new in the last 30 days
      <span className="lead-sector__sub mono">{fmtNumber(m.active)} active UK companies</span>
    </p>
  );
}
