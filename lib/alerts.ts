// ============================================================
// Alerts engine
// ------------------------------------------------------------
// Users define standing rules from FACTUAL Companies House fields —
// industry (SIC sector), SIC code, region, and status — and
// CompaniesIQ evaluates them against newly incorporated companies,
// delivering matches by email / Slack / webhook. No keyword guessing:
// every criterion is verifiable on the register.
// ============================================================
import type { EnrichedResult } from "./data";
import { classifySic } from "./sic";

export type AlertChannel = "email" | "slack" | "webhook";

export interface AlertRule {
  id: string;
  name: string;
  sector?: string; // SIC sector (classified)
  sic?: string; // exact SIC code
  region?: string; // resolved region
  status?: string[]; // company status any-of
  channel: AlertChannel;
  destination: string; // email address / slack or webhook URL
  active: boolean;
  createdAt?: string;
}

export function ruleSummary(a: AlertRule): string {
  const parts: string[] = [];
  if (a.sector) parts.push(a.sector);
  if (a.sic) parts.push(`SIC ${a.sic}`);
  if (a.region) parts.push(a.region);
  if (a.status?.length) parts.push(a.status.join("/"));
  return parts.length ? parts.join(" · ") : "All new companies";
}

/**
 * Does a company result satisfy this alert rule? (all factual)
 *
 * A sector rule matches on ANY of the company's SIC codes, the same as on-site
 * search, not only its first. A region rule drops companies whose postcode
 * resolves somewhere else, and keeps ones we can't place rather than hide them.
 */
function matchesRule(rule: AlertRule, r: EnrichedResult): boolean {
  if (rule.status?.length && !rule.status.includes(String(r.status))) return false;
  if (rule.region && r.region && r.region !== "Unknown" && r.region !== rule.region) return false;
  if (rule.sector && !(r.sicCodes || []).some((c) => classifySic(c).sector === rule.sector)) return false;
  if (rule.sic && !(r.sicCodes || []).includes(rule.sic)) return false;
  return true;
}

export function matchAll(rule: AlertRule, results: EnrichedResult[]): EnrichedResult[] {
  return results.filter((r) => matchesRule(rule, r));
}

/**
 * The register query for one rule. Each rule asks Companies House its own
 * question: until 2026-12 every rule was checked against one shared national
 * page of 100 companies, out of ~15,000 formed in a week.
 *
 * "Dissolved" means dissolved since `since`; every other status means formed
 * since `since`. A rule with both runs both.
 */
export function rulePeriods(rule: AlertRule, since: string): { incorporatedFrom?: string; dissolvedFrom?: string; status?: string[] }[] {
  const wanted = rule.status ?? [];
  if (!wanted.length) return [{ incorporatedFrom: since }];
  const formed = wanted.filter((s) => s !== "dissolved");
  return [
    ...(formed.length ? [{ incorporatedFrom: since, status: formed }] : []),
    ...(wanted.includes("dissolved") ? [{ dissolvedFrom: since, status: ["dissolved"] }] : []),
  ];
}

const PRIVATE_V4 = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;

/** An https URL on a public host name, so a rule can't make us call internal addresses. */
export function isSafeWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase().replace(/\.$/, "");
    if (u.protocol !== "https:" || u.username || u.password) return false;
    if (h.startsWith("[") || !h.includes(".")) return false; // IPv6 literals, bare names
    if (/\.(local|internal|localhost)$/.test(h)) return false;
    return !PRIVATE_V4.test(h);
  } catch {
    return false;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Keeps the address short enough for mail apps. */
const MAX_STOP_IDS = 20;

export const stopPath = (ids: string[]) => `/api/alerts/stop?id=${ids.map(encodeURIComponent).join(",")}`;

/** The alert ids in a stop link, or null if any part of it is not one. */
export function parseStopIds(raw: string | null): string[] | null {
  const ids = (raw ?? "").split(",");
  return ids.length <= MAX_STOP_IDS && ids.every((id) => UUID.test(id)) ? ids : null;
}

/** Lets mail apps show their own unsubscribe button, which stops every alert in
 *  the email. Left out when they don't all fit: it must not stop only some. */
export function stopHeaders(siteUrl: string, ids: string[]): Record<string, string> | undefined {
  if (ids.length > MAX_STOP_IDS) return undefined;
  return { "List-Unsubscribe": `<${siteUrl}${stopPath(ids)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CHANNELS: AlertChannel[] = ["email", "slack", "webhook"];
const STATUSES = ["active", "dissolved"];

export type AlertInput = Omit<AlertRule, "id" | "active" | "createdAt">;

/** Validate a submitted rule. An alert that could never fire or never be
 *  delivered is refused with the reason, instead of saved and silent. */
export function parseAlertInput(body: unknown): { ok: true; rule: AlertInput } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(b.name).slice(0, 120) || "Untitled alert";
  const channel = text(b.channel) as AlertChannel;
  if (!CHANNELS.includes(channel)) return { ok: false, error: "Choose email, Slack or webhook delivery." };
  const destination = text(b.destination);
  if (channel === "email" ? !EMAIL_RE.test(destination) : !isSafeWebhookUrl(destination)) {
    return { ok: false, error: channel === "email" ? "Enter a valid email address." : "Enter a public https:// address." };
  }
  const sic = text(b.sic);
  if (sic && !/^\d{4,5}$/.test(sic)) return { ok: false, error: "A SIC code is 4 or 5 digits, such as 62012." };
  const status = (Array.isArray(b.status) ? b.status : []).filter((s): s is string => STATUSES.includes(s as string));
  return {
    ok: true,
    rule: { name, channel, destination, sic: sic || undefined, sector: text(b.sector) || undefined, region: text(b.region) || undefined, status },
  };
}
