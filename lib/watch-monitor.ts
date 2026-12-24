// ============================================================
// Watchlist monitoring — the daily "something changed" email.
//
// Every paid plan includes a watchlist, and the site sells it as monitoring:
// new directors, charges, accounts, address, ownership and status changes. All
// of those reach the register as filings, so ONE request per company (its filing
// history) covers them. Companies marked as the customer's own clients are also
// checked for warning signs; late filing never arrives as a filing, so those
// need their profile too, read only when it could have changed (lib/client-risk).
//
// Companies House use: low priority, so a run never takes the budget people's
// company pages need. It waits for the budget to come back and, if it runs out
// of time, carries on the next day with whichever companies have waited longest.
//
// Delivery: a company is marked as seen only after the email carrying its
// changes was accepted, so a failed send is retried rather than lost.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { planForJob } from "@/lib/access";
import { getCompany, getFilingHistory, waitForLow, CompaniesHouseError } from "@/lib/companies-house";
import { toTimeline, type ChangeEvent } from "@/lib/changes";
import { filingKey, newFilings, type WatchCheck } from "@/lib/watch-changes";
import { clientWarnings, missingProfile, needsProfile, newWarnings, toClientProfile, warningSentence, type ClientProfile, type ClientWarning } from "@/lib/client-risk";
import { emailPage } from "@/lib/list-email";
import { sendProductEmail } from "@/lib/send-email";
import { fmtDate } from "@/lib/format";
import { SITE_URL } from "@/lib/site";
import type { Filing } from "@/lib/types";

/** Stop fetching here, leaving time to send (the route allows 300s). */
const FETCH_BUDGET_MS = 200_000;
const CONCURRENCY = 4;
const PAGE = 1000; // PostgREST's row cap per request

export interface WatchRun {
  watched: number; // companies on paid watchlists
  checked: number;
  /** Not reached this run; first in line next time. */
  waiting: number;
  changed: number;
  /** Clients with a warning sign not reported before. */
  warned: number;
  sent: number;
  failed: number;
}

interface Watched {
  listId: string;
  number: string;
  addedAt: string;
  client: boolean;
  last: (WatchCheck & { warnings: ClientWarning[]; profile: ClientProfile | null }) | null;
}

function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

/** Read every row, not just the first page. Throws, so a failed read is never
 *  mistaken for "nobody is watching anything". */
async function readAll<T>(what: string, page: (from: number, to: number) => Page): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read ${what}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < PAGE) return out;
  }
}

interface CompanyChanges {
  name: string;
  number: string;
  events: ChangeEvent[];
  /** Everything wrong at a client right now, when some of it is new. */
  warning?: string;
}

export function watchDigestHtml(companies: CompanyChanges[]): string {
  const blocks = companies
    .map((c) => {
      const rows = c.events
        .map(
          (e) =>
            `<tr><td style="padding:7px 0;border-bottom:1px solid #E2E8F1;font-size:14px"><strong>${esc(e.label)}</strong>${
              e.detail ? `<br><span style="color:#52617B;font-size:13px">${esc(e.detail)}</span>` : ""
            }</td><td style="padding:7px 0;border-bottom:1px solid #E2E8F1;font-size:13px;color:#52617B;text-align:right;white-space:nowrap;vertical-align:top">${esc(
              fmtDate(e.date)
            )}</td></tr>`
        )
        .join("");
      return `<div style="margin:0 0 24px"><a href="${SITE_URL}/company/${encodeURIComponent(
        c.number
      )}" style="color:#0B1730;text-decoration:none;font-weight:700;font-size:16px">${esc(c.name)}</a> <span style="color:#52617B;font-family:monospace;font-size:12px">${esc(
        c.number
      )}</span>${
        c.warning ? `<div style="margin-top:8px;padding:10px 12px;background:#FFF4E5;border-left:3px solid #B45309;font-size:14px;line-height:1.5"><strong>Client warning.</strong> ${esc(c.warning)}</div>` : ""
      }<table style="width:100%;border-collapse:collapse;margin-top:6px">${rows}</table></div>`;
    })
    .join("");
  const warned = companies.filter((c) => c.warning).length;
  const n = companies.length;
  const intro = warned
    ? `${warned === 1 ? "One of your clients shows" : `${warned} of your clients show`} a warning sign at Companies House.${n > warned ? ` ${n - warned} other compan${n - warned === 1 ? "y has" : "ies have"} new filings.` : ""}`
    : `New filings at Companies House for ${n} compan${n === 1 ? "y" : "ies"} you watch.`;
  return emailPage({
    preview: intro,
    inner: `<div style="font-size:24px;font-weight:700;letter-spacing:-0.02em;line-height:1.25">${warned ? "Client warnings" : "Changes on your watchlist"}</div>
      <div style="font-size:14px;line-height:1.55;color:#33435F;margin:4px 0 24px">${intro}</div>
      ${blocks}
      <a href="${SITE_URL}/app/watchlists?utm_source=alerts&amp;utm_medium=email&amp;utm_campaign=watchlist" style="display:block;background:#C2410C;color:#ffffff;text-align:center;padding:13px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">Open your watchlist</a>`,
    footer: `You get this because you watch these companies. To stop, remove them from <a href="${SITE_URL}/app/watchlists" style="color:#52617B">your watchlist</a>. Sourced from Companies House.`,
  });
}

export async function runWatchMonitor(now: () => number = Date.now): Promise<WatchRun> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const started = now();
  const run: WatchRun = { watched: 0, checked: 0, waiting: 0, changed: 0, warned: 0, sent: 0, failed: 0 };

  const [lists, rows, checks] = await Promise.all([
    readAll<{ id: string; user_id: string }>("watchlists", (a, b) => db.from("watchlists").select("id,user_id").order("id").range(a, b)),
    readAll<{ watchlist_id: string; company_number: string; added_at: string | null; is_client: boolean }>("watched companies (has supabase/daily-use.sql been run?)", (a, b) =>
      db.from("watchlist_companies").select("watchlist_id,company_number,added_at,is_client").order("watchlist_id").order("company_number").range(a, b)
    ),
    readAll<{ watchlist_id: string; company_number: string; checked_at: string; seen_filings: string[]; warnings: ClientWarning[] | null; profile: ClientProfile | null }>(
      "watchlist checks (has supabase/watchlist-monitoring.sql been run?)",
      (a, b) =>
        db.from("watchlist_checks").select("watchlist_id,company_number,checked_at,seen_filings,warnings,profile").order("watchlist_id").order("company_number").range(a, b)
    ),
  ]);

  // Only paid accounts are monitored; a list outlives a cancelled plan.
  const ownerOf = new Map(lists.map((l) => [l.id, l.user_id]));
  const active = new Set(rows.map((r) => ownerOf.get(r.watchlist_id)).filter((u): u is string => !!u));
  const emailOf = new Map<string, string>();
  for (const userId of active) {
    try {
      const plan = await planForJob(userId);
      if (plan.paid && plan.email) emailOf.set(userId, plan.email);
    } catch (e) {
      run.failed++;
      console.error("[watchlist] could not check an account's plan", e instanceof Error ? e.message : e);
    }
  }

  const lastOf = new Map(checks.map((c) => [`${c.watchlist_id}|${c.company_number}`, { checkedAt: c.checked_at, seen: c.seen_filings ?? [], warnings: c.warnings ?? [], profile: c.profile ?? null }]));
  const byUser = new Map<string, Watched[]>();
  const oldest = new Map<string, number>(); // company → its longest-waiting check
  const clientsOf = new Map<string, Watched[]>(); // company → the customers who call it a client
  for (const r of rows) {
    const userId = ownerOf.get(r.watchlist_id);
    if (!userId || !emailOf.has(userId)) continue;
    const last = lastOf.get(`${r.watchlist_id}|${r.company_number}`) ?? null;
    const w: Watched = { listId: r.watchlist_id, number: r.company_number, addedAt: r.added_at ?? new Date(started).toISOString(), client: !!r.is_client, last };
    if (w.client) clientsOf.set(w.number, [...(clientsOf.get(w.number) ?? []), w]);
    (byUser.get(userId) ?? byUser.set(userId, []).get(userId)!).push(w);
    const at = last ? Date.parse(last.checkedAt) : 0;
    oldest.set(w.number, Math.min(oldest.get(w.number) ?? Infinity, at));
  }
  run.watched = oldest.size;

  // Each company is fetched once, however many people watch it.
  const queue = [...oldest].sort((a, b) => a[1] - b[1]).map(([number]) => number);
  const filings = new Map<string, Filing[]>();
  const profiles = new Map<string, ClientProfile>(); // read this run
  const owed = new Set<string>(); // clients whose profile needed reading and could not be
  const today = new Date(started).toISOString().slice(0, 10);
  /** A client's profile, if any customer's last look at it may be out of date. */
  const readProfile = async (number: string) => {
    const stale = clientsOf.get(number)?.some((w) => needsProfile(w.last?.profile ?? null, newFilings(filings.get(number)!, w.addedAt, w.last).length > 0, today));
    if (!stale) return;
    owed.add(number);
    try {
      profiles.set(number, toClientProfile(await getCompany(number, undefined, true), today));
    } catch (e) {
      if (!(e instanceof CompaniesHouseError && e.kind === "not_found")) throw e;
      profiles.set(number, missingProfile(today));
    }
    owed.delete(number);
  };
  const filingsOf = (number: string) =>
    getFilingHistory(number, { fresh: true }).catch((e) => {
      if (e instanceof CompaniesHouseError && e.kind === "not_found") return [];
      throw e;
    });
  const worker = async () => {
    for (let number = queue.shift(); number; number = queue.shift()) {
      const left = FETCH_BUDGET_MS - (now() - started);
      if (left <= 0 || !(await waitForLow(left))) {
        queue.unshift(number);
        return;
      }
      try {
        // Already read if only the profile had to wait.
        if (!filings.has(number)) filings.set(number, await filingsOf(number));
        await readProfile(number);
      } catch (e) {
        if (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited")) {
          queue.push(number); // budget ran out between the wait and the call
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        run.failed++;
        console.error(`[watchlist] could not read ${filings.has(number) ? "the profile" : "filings"} for ${number}`, e instanceof Error ? e.message : e);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  run.checked = filings.size;
  run.waiting = queue.filter((n) => !filings.has(n)).length;
  if (run.waiting) console.warn(`[watchlist] ${run.waiting} of ${run.watched} companies left for the next run`);

  const checkedAt = new Date(started).toISOString();
  for (const [userId, watched] of byUser) {
    const read = watched.filter((w) => filings.has(w.number));
    const fresh = new Map<string, Filing[]>();
    const profileOf = (w: Watched): ClientProfile | null => {
      if (!w.client) return null;
      const last = w.last?.profile ?? null;
      // Keep what we knew, dated so that the next run reads it again.
      return profiles.get(w.number) ?? (last && owed.has(w.number) ? { ...last, checkedOn: "2000-01-01" } : last);
    };
    const warningsOf = new Map(read.map((w) => [w.number, w.client ? clientWarnings(filings.get(w.number)!, profileOf(w)) : []]));
    const alarmed = new Set<string>();
    for (const w of read) {
      const found = newFilings(filings.get(w.number)!, w.addedAt, w.last);
      if (newWarnings(warningsOf.get(w.number)!, w.last?.warnings ?? []).length) alarmed.add(w.number);
      if (found.length || alarmed.has(w.number)) fresh.set(w.number, found);
    }

    let delivered = true;
    if (fresh.size) {
      run.changed += fresh.size;
      run.warned += alarmed.size;
      const { data: names } = await db.from("companies").select("number,name").in("number", [...fresh.keys()].slice(0, 200));
      const nameOf = new Map((names ?? []).map((n) => [n.number as string, n.name as string | null]));
      for (const w of read) if (!nameOf.get(w.number)) nameOf.set(w.number, profileOf(w)?.name ?? null);
      const companies: CompanyChanges[] = [...fresh]
        .sort(([a], [b]) => Number(alarmed.has(b)) - Number(alarmed.has(a)))
        .map(([number, fs]) => {
          const name = nameOf.get(number) || number;
          return { number, name, events: toTimeline(fs, 10), warning: alarmed.has(number) ? warningSentence(name, warningsOf.get(number)!) : undefined };
        });
      const subject = alarmed.size
        ? alarmed.size === 1 ? `Client warning: ${companies[0].name}` : `Warning signs at ${alarmed.size} of your clients`
        : companies.length === 1 ? `${companies[0].name}: ${companies[0].events[0].label.toLowerCase()}` : `${companies.length} companies on your watchlist changed`;
      delivered = (await sendProductEmail("watchlist changes", emailOf.get(userId)!, subject, watchDigestHtml(companies))).ok;
      if (delivered) run.sent++;
      else run.failed++;
    }

    const save = read
      .filter((w) => delivered || !fresh.has(w.number))
      .map((w) => ({ watchlist_id: w.listId, company_number: w.number, checked_at: checkedAt, seen_filings: filings.get(w.number)!.map(filingKey), warnings: warningsOf.get(w.number)!, profile: profileOf(w) }));
    if (!save.length) continue;
    const { error } = await db.from("watchlist_checks").upsert(save, { onConflict: "watchlist_id,company_number" });
    if (error) {
      run.failed++;
      console.error("[watchlist] checked but not recorded, may repeat tomorrow", error.message);
    }
  }
  return run;
}
