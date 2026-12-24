// ============================================================
// The "new companies" emails: daily alerts, saved markets and the free weekly
// one share this design.
//
// An email is a short summary, a few companies to start with and one way into
// the list, never the list itself: a long run of company names reads as spam.
// Everything said here is a fact from the register. Pure, so it can be tested
// and previewed.
// ============================================================
import { SITE_URL } from "@/lib/site";
import { fmtDate } from "@/lib/format";
import { tradeName } from "@/lib/sic";

export interface ListedCompany {
  number: string;
  name: string;
  incorporated?: string;
  address?: string;
  locality?: string;
  postcode?: string;
  sicCodes?: string[];
}

export interface EmailList {
  /** What the reader called it, e.g. "Leeds builders". */
  label: string;
  companies: ListedCompany[];
  /** Matches on the register, when that is more than were read. */
  total?: number;
  /** Companies that have closed rather than formed. */
  closed?: boolean;
  /** Path that opens this list. */
  href: string;
  /** For a list no page can open: how many to name here, and what the link does. */
  here?: { show: number; action: string };
  /** Stops this list's emails. */
  stop: { url: string; label: string };
}

const INK = "#0B1730";
const BODY = "#33435F";
const MUTED = "#52617B";
const LINE = "#E2E8F1";
const FONT = "font-family:'Plus Jakarta Sans',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

export const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number) => n.toLocaleString("en-GB");
export const countOf = (n: number, closed = false) => `${num(n)} ${closed ? "closed" : "new"} compan${n === 1 ? "y" : "ies"}`;

/** Marks the visit as coming from an email, so return visits can be counted. */
const link = (path: string, campaign: string) => `${SITE_URL}${path}${path.includes("?") ? "&" : "?"}utm_source=alerts&utm_medium=email&utm_campaign=${campaign}`;

const town = (c: ListedCompany) =>
  (c.locality ?? "").trim().toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, gap: string, ch: string) => gap + ch.toUpperCase()).replace(/\b(Upon|On|Of|The|In|Under|Le)\b/g, (w, _m, at: number) => (at ? w.toLowerCase() : w));
const trade = (c: ListedCompany) => (c.sicCodes?.[0] ? tradeName(c.sicCodes[0]) : "");

/** Companies House's own address, given to companies that had to leave theirs. */
const NO_REAL_ADDRESS = "CF14 8LH";
/** This many of one list at one address means a formation agent or mail service. */
const SHARED = 3;

/**
 * The few to show. The newest, but not three at one address or, where there is
 * a choice, three in one town, and companies at an address of their own first.
 */
export function pickCompanies(companies: ListedCompany[], n: number): ListedCompany[] {
  const place = (c: ListedCompany) => c.address?.toLowerCase() || c.postcode || c.number;
  const at = new Map<string, number>();
  const once = [...new Map(companies.map((c) => [c.number, c])).values()];
  for (const c of once) at.set(place(c), (at.get(place(c)) ?? 0) + 1);
  const own = (c: ListedCompany) => at.get(place(c))! < SHARED && c.postcode !== NO_REAL_ADDRESS;
  const newest = once.sort((a, b) => (b.incorporated ?? "").localeCompare(a.incorporated ?? ""));
  const picked = new Set<ListedCompany>();
  const take = (ok: (c: ListedCompany) => boolean) => {
    for (const c of newest) if (picked.size < n && !picked.has(c) && ok(c)) picked.add(c);
  };
  const differs = (key: (c: ListedCompany) => string, c: ListedCompany) => ![...picked].some((p) => key(p) === key(c));
  take((c) => own(c) && !!town(c) && differs(town, c));
  take((c) => own(c) && differs(place, c));
  take((c) => differs(place, c));
  take(() => true);
  return newest.filter((c) => picked.has(c));
}

/** "6 are in Leeds and 3 in York. The most common trade is Roofing (4)." */
export function summarise(companies: ListedCompany[]): string {
  const count = (key: (c: ListedCompany) => string) => {
    const m = new Map<string, number>();
    for (const c of companies) if (key(c)) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const said: string[] = [];
  const [first, second] = count(town);
  // Nothing to say when every company is in the one town that was asked for.
  if (first && first[1] > 1 && first[1] < companies.length)
    said.push(`${num(first[1])} are in ${first[0]}${second && second[1] > 1 ? ` and ${num(second[1])} in ${second[0]}` : ""}.`);
  const [top] = count(trade);
  if (top && top[1] > 1 && top[1] < companies.length) said.push(`The most common trade is ${top[0]} (${num(top[1])}).`);
  return said.join(" ");
}

function rows(list: EmailList, n: number, campaign: string): string {
  return pickCompanies(list.companies, n)
    .map((c) => {
      const facts = [trade(c), town(c), c.incorporated ? `formed ${fmtDate(c.incorporated)}` : ""].filter(Boolean).join(" · ");
      return `<tr><td style="padding:13px 0;border-top:1px solid ${LINE}"><a href="${esc(link(`/company/${encodeURIComponent(c.number)}`, campaign))}" style="color:${INK};text-decoration:none;font-size:15px;font-weight:600;line-height:1.35">${esc(c.name)}</a><div style="font-size:13px;line-height:1.5;color:${MUTED};margin-top:2px">${esc(facts || c.number)}</div></td></tr>`;
    })
    .join("");
}

const button = (href: string, label: string) =>
  `<a href="${esc(href)}" style="display:block;background:#C2410C;color:#ffffff;text-align:center;padding:13px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">${label}</a>`;

/** What the list page offers, said under the button. */
export const LIST_NOTE = "Newest first. Filter it, save the ones you want or export it.";

/** The page around every product email. `footer` is HTML; the rest is text. */
export function emailPage({ preview, inner, footer }: { preview: string; inner: string; footer: string }): string {
  return `<div style="margin:0;padding:0;background:#F4F7FF">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F7FF"><tr><td align="center" style="padding:28px 14px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;text-align:left;${FONT};color:${INK}">
<tr><td style="padding:0 4px 16px"><a href="${SITE_URL}/app" style="color:${INK};text-decoration:none;font-size:16px;font-weight:700"><img src="${SITE_URL}/logo/ciq-mark-email.png" width="24" height="24" alt="" style="vertical-align:middle;border:0;margin-right:8px">CompaniesIQ</a></td></tr>
<tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:12px;padding:24px">${inner}</td></tr>
<tr><td style="padding:16px 4px 0;font-size:12px;line-height:1.6;color:${MUTED}">${footer}</td></tr>
</table></td></tr></table></div>`;
}

export interface ListEmail {
  lists: EmailList[];
  /** Tells one kind of email from another in visit figures. */
  campaign: string;
  /** Why they get this and how to change it (HTML). */
  footer: string;
  /** Said above the count, e.g. "Hi Ana". */
  greeting?: string;
  /** One extra line under the button (HTML). */
  note?: string;
}

export function listEmailHtml({ lists, campaign, footer, greeting, note }: ListEmail): string {
  const size = (l: EmailList) => l.total ?? l.companies.length;
  // Counts of only part of a list would be wrong, so then nothing is said.
  const summary = (l: EmailList) => (size(l) === l.companies.length ? summarise(l.companies) : "");
  const stop = (l: EmailList) => `<a href="${esc(l.stop.url)}" style="color:${MUTED}">${esc(l.stop.label)}</a>`;
  const said = `font-size:14px;line-height:1.55;color:${BODY}`;

  if (lists.length === 1) {
    const l = lists[0];
    const total = size(l);
    const shown = Math.min(l.here?.show ?? 3, l.companies.length);
    return emailPage({
      preview: summary(l) || `${l.label}. Open the list in CompaniesIQ.`,
      footer: `${footer}<br>${stop(l)}`,
      inner: `${greeting ? `<div style="${said};margin-bottom:10px">${esc(greeting)},</div>` : ""}<div style="font-size:13px;font-weight:600;color:#2457D6">${esc(l.label)}</div>
<div style="font-size:24px;font-weight:700;letter-spacing:-0.02em;line-height:1.25;margin:4px 0 6px">${countOf(total, l.closed)}</div>
${summary(l) ? `<div style="${said}">${esc(summary(l))}</div>` : ""}
${total > shown ? `<div style="font-size:13px;font-weight:600;margin:20px 0 10px">${l.here ? `The latest ${shown}` : `${shown} to start with`}</div>` : `<div style="height:16px"></div>`}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid ${LINE}">${rows(l, shown, campaign)}</table>
<div style="margin-top:20px">${button(link(l.href, campaign), l.here?.action ?? "Open this list in CompaniesIQ")}</div>${note ? `<div style="font-size:13px;line-height:1.5;color:${MUTED};margin-top:12px;text-align:center">${note}</div>` : ""}`,
    });
  }

  const total = lists.reduce((n, l) => n + size(l), 0);
  const each = lists.length > 3 ? 1 : 2;
  const mixed = lists.some((l) => l.closed);
  const blocks = lists
    .map(
      (l) => `<div style="margin-top:28px"><div style="font-size:17px;font-weight:700;line-height:1.3">${esc(l.label)}</div>
<div style="${said};margin:2px 0 10px">${countOf(size(l), l.closed)}. ${esc(summary(l))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows(l, l.here?.show ?? each, campaign)}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE}"><tr><td style="padding-top:11px;font-size:14px"><a href="${esc(link(l.href, campaign))}" style="color:#2457D6;font-weight:600;text-decoration:none">${l.here?.action ?? "Open this list"} &rarr;</a></td><td align="right" style="padding-top:11px;font-size:12px;color:${MUTED}">${stop(l)}</td></tr></table></div>`
    )
    .join("");
  return emailPage({
    preview: lists.map((l) => `${l.label}: ${num(size(l))}`).join(", "),
    footer,
    inner: `<div style="font-size:24px;font-weight:700;letter-spacing:-0.02em;line-height:1.25">${mixed ? `${num(total)} matches` : countOf(total)}</div>
<div style="${said};margin-top:4px">Across ${lists.length} of your lists, newest first.</div>${blocks}`,
  });
}
