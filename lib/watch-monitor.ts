// ============================================================
// Watchlist monitoring — the daily "something changed" email.
//
// Every paid plan includes a watchlist, and the site sells it as monitoring:
// new directors, charges, accounts, address, ownership and status changes. All
// of those reach the register as filings, so ONE request per company (its filing
// history) covers them.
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
import { getFilingHistory, waitForLow, CompaniesHouseError } from "@/lib/companies-house";
import { toTimeline, type ChangeEvent } from "@/lib/changes";
import { filingKey, newFilings, type WatchCheck } from "@/lib/watch-changes";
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
  sent: number;
  failed: number;
}

interface Watched {
  listId: string;
  number: string;
  addedAt: string;
  last: WatchCheck | null;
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
}

export function watchDigestHtml(companies: CompanyChanges[]): string {
  const blocks = companies
    .map((c) => {
      const rows = c.events
        .map(
          (e) =>
            `<tr><td style="padding:7px 0;border-bottom:1px solid #ECE4D8;font-size:14px"><strong>${esc(e.label)}</strong>${
              e.detail ? `<br><span style="color:#6b635b;font-size:13px">${esc(e.detail)}</span>` : ""
            }</td><td style="padding:7px 0;border-bottom:1px solid #ECE4D8;font-size:13px;color:#6b635b;text-align:right;white-space:nowrap;vertical-align:top">${esc(
              fmtDate(e.date)
            )}</td></tr>`
        )
        .join("");
      return `<div style="margin:0 0 24px"><a href="${SITE_URL}/company/${encodeURIComponent(
        c.number
      )}" style="color:#1C1815;text-decoration:none;font-weight:700;font-size:16px">${esc(c.name)}</a> <span style="color:#6b635b;font-family:monospace;font-size:12px">${esc(
        c.number
      )}</span><table style="width:100%;border-collapse:collapse;margin-top:6px">${rows}</table></div>`;
    })
    .join("");
  return `<div style="background:#FAF6EF;padding:32px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1C1815">
    <div style="max-width:560px;margin:0 auto">
      <div style="font-size:20px;font-weight:800;margin-bottom:4px">Companies<span style="color:#D9531F">IQ</span></div>
      <div style="font-size:22px;font-weight:800;margin:12px 0 4px">Changes on your watchlist</div>
      <div style="font-size:14px;color:#5c544c;margin-bottom:24px">New filings at Companies House for ${companies.length} compan${companies.length === 1 ? "y" : "ies"} you watch.</div>
      ${blocks}
      <div style="color:#6b635b;font-size:12px;margin-top:24px;border-top:1px solid #ECE4D8;padding-top:14px">You get this because you watch these companies. To stop, remove them from <a href="${SITE_URL}/app/watchlists" style="color:#6b635b">your watchlist</a>. Sourced from Companies House.</div>
    </div>
  </div>`;
}

export async function runWatchMonitor(now: () => number = Date.now): Promise<WatchRun> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const started = now();
  const run: WatchRun = { watched: 0, checked: 0, waiting: 0, changed: 0, sent: 0, failed: 0 };

  const [lists, rows, checks] = await Promise.all([
    readAll<{ id: string; user_id: string }>("watchlists", (a, b) => db.from("watchlists").select("id,user_id").order("id").range(a, b)),
    readAll<{ watchlist_id: string; company_number: string; added_at: string | null }>("watched companies", (a, b) =>
      db.from("watchlist_companies").select("watchlist_id,company_number,added_at").order("watchlist_id").order("company_number").range(a, b)
    ),
    readAll<{ watchlist_id: string; company_number: string; checked_at: string; seen_filings: string[] }>(
      "watchlist checks (has supabase/watchlist-monitoring.sql been run?)",
      (a, b) =>
        db.from("watchlist_checks").select("watchlist_id,company_number,checked_at,seen_filings").order("watchlist_id").order("company_number").range(a, b)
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

  const lastOf = new Map(checks.map((c) => [`${c.watchlist_id}|${c.company_number}`, { checkedAt: c.checked_at, seen: c.seen_filings ?? [] }]));
  const byUser = new Map<string, Watched[]>();
  const oldest = new Map<string, number>(); // company → its longest-waiting check
  for (const r of rows) {
    const userId = ownerOf.get(r.watchlist_id);
    if (!userId || !emailOf.has(userId)) continue;
    const last = lastOf.get(`${r.watchlist_id}|${r.company_number}`) ?? null;
    const w: Watched = { listId: r.watchlist_id, number: r.company_number, addedAt: r.added_at ?? new Date(started).toISOString(), last };
    (byUser.get(userId) ?? byUser.set(userId, []).get(userId)!).push(w);
    const at = last ? Date.parse(last.checkedAt) : 0;
    oldest.set(w.number, Math.min(oldest.get(w.number) ?? Infinity, at));
  }
  run.watched = oldest.size;

  // Each company is fetched once, however many people watch it.
  const queue = [...oldest].sort((a, b) => a[1] - b[1]).map(([number]) => number);
  const filings = new Map<string, Filing[]>();
  const worker = async () => {
    for (let number = queue.shift(); number; number = queue.shift()) {
      const left = FETCH_BUDGET_MS - (now() - started);
      if (left <= 0 || !(await waitForLow(left))) {
        queue.unshift(number);
        return;
      }
      try {
        filings.set(number, await getFilingHistory(number, { fresh: true }));
      } catch (e) {
        if (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited")) {
          queue.push(number); // budget ran out between the wait and the call
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        if (e instanceof CompaniesHouseError && e.kind === "not_found") {
          filings.set(number, []);
          continue;
        }
        run.failed++;
        console.error(`[watchlist] could not read filings for ${number}`, e instanceof Error ? e.message : e);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  run.checked = filings.size;
  run.waiting = queue.length;
  if (run.waiting) console.warn(`[watchlist] ${run.waiting} of ${run.watched} companies left for the next run`);

  const checkedAt = new Date(started).toISOString();
  for (const [userId, watched] of byUser) {
    const read = watched.filter((w) => filings.has(w.number));
    const fresh = new Map<string, Filing[]>();
    for (const w of read) {
      const found = newFilings(filings.get(w.number)!, w.addedAt, w.last);
      if (found.length) fresh.set(w.number, found);
    }

    let delivered = true;
    if (fresh.size) {
      run.changed += fresh.size;
      const { data: names } = await db.from("companies").select("number,name").in("number", [...fresh.keys()].slice(0, 200));
      const nameOf = new Map((names ?? []).map((n) => [n.number as string, n.name as string | null]));
      const companies = [...fresh].map(([number, fs]) => ({ number, name: nameOf.get(number) || number, events: toTimeline(fs, 10) }));
      const subject =
        companies.length === 1 ? `${companies[0].name}: ${companies[0].events[0].label.toLowerCase()}` : `${companies.length} companies on your watchlist changed`;
      delivered = (await sendProductEmail("watchlist changes", emailOf.get(userId)!, subject, watchDigestHtml(companies))).ok;
      if (delivered) run.sent++;
      else run.failed++;
    }

    const save = read
      .filter((w) => delivered || !fresh.has(w.number))
      .map((w) => ({ watchlist_id: w.listId, company_number: w.number, checked_at: checkedAt, seen_filings: filings.get(w.number)!.map(filingKey) }));
    if (!save.length) continue;
    const { error } = await db.from("watchlist_checks").upsert(save, { onConflict: "watchlist_id,company_number" });
    if (error) {
      run.failed++;
      console.error("[watchlist] checked but not recorded, may repeat tomorrow", error.message);
    }
  }
  return run;
}
