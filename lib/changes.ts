// Turn Companies House filing history into a human "recent changes" timeline —
// new directors, charges, accounts filed, address/name/PSC/status changes.
// Pure + client-safe; works off the filings we already fetch (no extra CH calls).
import type { Filing } from "@/lib/types";
import type { IconName } from "@/components/ds";

export type ChangeTone = "good" | "watch" | "neutral";

/** "status" = the company's standing on the register changed; "filing" = everything else. */
export type ChangeKind = "filing" | "status";

export interface ChangeEvent {
  date: string;
  label: string; // friendly event label
  detail?: string; // the raw filing description, when it adds colour
  icon: IconName;
  tone: ChangeTone;
  kind: ChangeKind;
}

interface Rule {
  test: RegExp;
  label: string;
  icon: IconName;
  tone: ChangeTone;
  kind?: ChangeKind;
}

// Matched against `${type} ${label}` (form code + description), first hit wins.
// Strike-off and restoration come first: GAZ1/GAZ2/RT01 descriptions are terse
// ("Gazette notice compulsory") and would otherwise fall through to generic rules.
const RULES: Rule[] = [
  { test: /\bGAZ2\b|gazette dissolved|dissolved via/i, label: "Struck off & dissolved", icon: "alert", tone: "watch", kind: "status" },
  { test: /\bGAZ1\b|gazette notice|first gazette/i, label: "Strike-off notice", icon: "alert", tone: "watch", kind: "status" },
  { test: /\bSOAS|\bDISS(16|40)|strike.?off .*(discontinued|suspended)|gazette filings brought up to date/i, label: "Strike-off action stopped", icon: "check", tone: "good", kind: "status" },
  { test: /\b(RT01|AC9\d)\b|restoration|restored/i, label: "Restored to the register", icon: "clock", tone: "good", kind: "status" },
  // Insolvency before appointments: "Appointment of a voluntary liquidator" is not a new director.
  { test: /liquidator|liquidation|\badministrator\b|in administration|receiver|winding.?up/i, label: "Insolvency event", icon: "alert", tone: "watch", kind: "status" },
  // Owners before officers: "Cessation of X as a person with significant control" is not a resignation.
  { test: /\bPSC0[1237]\b|(notification|cessation) of .*significant control/i, label: "Ownership changed", icon: "users", tone: "watch" },
  { test: /significant control|\bPSC/i, label: "Ownership details updated", icon: "users", tone: "neutral" },
  { test: /\bTM02\b|(terminat|resign).*secretary/i, label: "Secretary resigned", icon: "users", tone: "neutral" },
  { test: /\bTM01\b|(terminat|resign).*director/i, label: "Director resigned", icon: "users", tone: "watch" },
  { test: /terminat|resign/i, label: "Officer resigned", icon: "users", tone: "watch" },
  { test: /\b(AP03|AP04)\b|appoint.*secretary/i, label: "Secretary appointed", icon: "users", tone: "neutral" },
  { test: /\b(AP01|AP02)\b|appoint.*director|director appointed/i, label: "Director appointed", icon: "users", tone: "good" },
  { test: /\bAP0\d\b|appointment of|appointed/i, label: "Officer appointed", icon: "users", tone: "good" },
  { test: /\bCH0\d\b/i, label: "Officer details updated", icon: "users", tone: "neutral" },
  { test: /satisf/i, label: "Charge satisfied", icon: "shield", tone: "neutral" },
  { test: /\b(MR0\d)\b|charge|mortgage/i, label: "Charge registered", icon: "shield", tone: "watch" },
  { test: /\b(AA|AAMD)\b|accounts/i, label: "Accounts filed", icon: "file", tone: "neutral" },
  { test: /\b(CS01)\b|confirmation statement|annual return/i, label: "Confirmation statement", icon: "check", tone: "neutral" },
  { test: /\b(AD0\d)\b|registered office|address/i, label: "Registered office changed", icon: "pin", tone: "neutral" },
  { test: /change of name|\bNM\b|name change/i, label: "Company name changed", icon: "building", tone: "neutral" },
  { test: /\b(SH0\d)\b|allotment|share capital|capital/i, label: "Share capital change", icon: "barChart", tone: "neutral" },
  { test: /resolution/i, label: "Resolution filed", icon: "file", tone: "neutral" },
  { test: /dissolv|strike|gazette|liquidat|administration/i, label: "Status change / strike-off", icon: "alert", tone: "watch", kind: "status" },
  { test: /\b(NEWINC)\b|incorporat/i, label: "Incorporated", icon: "star", tone: "good" },
];

export function toTimeline(filings: Filing[], limit: number | null = 12): ChangeEvent[] {
  const events = (filings || [])
    .filter((f) => f.date)
    .map((f) => {
      const hay = `${f.type} ${f.label}`;
      const rule = RULES.find((r) => r.test.test(hay));
      return {
        date: f.date,
        label: rule ? rule.label : f.label || "Filing",
        detail: rule && f.label && f.label.toLowerCase() !== rule.label.toLowerCase() ? f.label : undefined,
        icon: rule ? rule.icon : ("file" as IconName),
        tone: (rule ? rule.tone : "neutral") as ChangeTone,
        kind: rule?.kind ?? "filing",
      };
    });
  // Filings come newest-first from CH; keep that order, cap the list.
  return limit == null ? events : events.slice(0, limit);
}

const TIMES = ["never", "once", "twice", "three times"];
const times = (n: number) => TIMES[n] ?? `${n} times`;

/**
 * One deterministic sentence about strike-offs and restorations, or null when
 * there is nothing to say. Counted from the timeline, so it can only state what
 * the filing history holds — no model call, nothing inferred.
 */
export function statusSummary(events: ChangeEvent[], opts: { accountsFiled: boolean }): string | null {
  const struck = events.filter((e) => e.label === "Struck off & dissolved").length;
  const notices = events.filter((e) => e.label === "Strike-off notice").length;
  const restored = events.filter((e) => e.label === "Restored to the register").length;
  if (!struck && !notices) return null;
  if (!struck) {
    return `Received ${notices === 1 ? "a strike-off notice" : `${times(notices)} strike-off notices`} without being dissolved.`;
  }
  const head = `Struck off and dissolved ${times(struck)}`;
  if (!restored) return `${head}, with no restoration in the filing history shown.`;
  const back = restored >= struck ? (struck === 1 ? "and restored" : `and restored ${struck === 2 ? "both times" : "each time"}`) : `and restored ${times(restored)}`;
  return `${head}, ${back}.${opts.accountsFiled ? "" : " Accounts have never been filed."}`;
}
