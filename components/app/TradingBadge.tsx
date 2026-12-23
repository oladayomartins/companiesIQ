import { Badge } from "@/components/ds";
import type { TradingLabel } from "@/lib/report-brief";

const TONE = { Trading: "pos", "Probably trading": "pos", Unclear: "neutral", "Probably inactive": "warn", Closed: "neg" } as const;

/** The trading check on a list row. "Trading: unclear" because the bare word says nothing. */
export function TradingBadge({ label, note }: { label: TradingLabel; note?: string }) {
  return (
    <Badge tone={TONE[label]} title={note}>
      {label === "Unclear" ? "Trading: unclear" : label}
    </Badge>
  );
}
