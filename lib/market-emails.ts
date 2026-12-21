// ============================================================
// Saved markets — the daily "new companies in your market" email.
//
// Each market is asked of Companies House once a run, however many people watch
// it, through the same full-list search as the site, so the email and the page
// agree. It looks back a week rather than a day because the register publishes
// some companies late; `seen` stops repeats.
//
// Companies House use: low priority and paced, like watchlist monitoring. What
// doesn't fit in the time goes first the next day.
//
// Delivery: companies are marked as seen only after the email carrying them was
// accepted, so a failed send is retried rather than lost.
// ============================================================
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { planForJob } from "@/lib/access";
import { CompaniesHouseError, isoDaysAgo, waitForLow } from "@/lib/companies-house";
import { fullList, readRegisterQuery } from "@/lib/register-search";
import { marketKey, newestHref, type SavedSearchQuery } from "@/lib/saved-market";
import { sendProductEmail } from "@/lib/send-email";
import { fmtDate } from "@/lib/format";
import { SITE_URL } from "@/lib/site";
import type { SearchResult } from "@/lib/types";

export const MARKET_WINDOW_DAYS = 7;
/** Stop searching, then stop sending, inside the route's 300s. */
const SEARCH_BUDGET_MS = 200_000;
const SEND_BUDGET_MS = 270_000;
const CONCURRENCY = 3;
const PAGE = 1000; // PostgREST's row cap per request
const IDS = 200; // ids per `in` filter, to keep the URL short
/** Companies listed per market in one email; the rest are a link. */
const LISTED = 25;
/** Only a market too big to read whole keeps older numbers, up to this many. */
const SEEN_CAP = 20_000;

export interface MarketRun {
  markets: number; // saved markets due an email on a current plan
  checked: number;
  /** Not reached this run; first in line next time. */
  waiting: number;
  newCompanies: number;
  sent: number;
  failed: number;
}

interface Row {
  saved_search_id: string;
  user_id: string;
  token: string;
  enabled_at: string;
  checked_at: string | null;
  seen: string[] | null;
}
interface Watched extends Row {
  key: string;
  label: string;
  query: SavedSearchQuery;
}
interface Section {
  market: Watched;
  fresh: SearchResult[];
}

const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number) => n.toLocaleString("en-GB");
const companies = (n: number) => `${num(n)} new compan${n === 1 ? "y" : "ies"}`;

export function marketEmailHtml(sections: Section[]): string {
  const total = sections.reduce((n, s) => n + s.fresh.length, 0);
  const blocks = sections
    .map(({ market, fresh }) => {
      const rows = fresh
        .slice(0, LISTED)
        .map((c) => {
          const facts = [c.incorporated ? `Formed ${fmtDate(c.incorporated)}` : "", c.locality ?? "", c.classification?.sector ?? ""].filter(Boolean).join(" · ");
          return `<tr><td style="padding:8px 0;border-bottom:1px solid #ECE4D8"><a href="${SITE_URL}/company/${encodeURIComponent(
            c.number
          )}" style="color:#1C1815;text-decoration:none;font-weight:600">${esc(c.name)}</a><br><span style="color:#6b635b;font-size:13px">${esc(facts)}</span></td></tr>`;
        })
        .join("");
      const more = fresh.length > LISTED ? `See all ${num(fresh.length)} and export them` : "Open this market";
      return `<div style="margin:0 0 30px"><div style="font-weight:700;font-size:17px">${esc(market.label)}</div>
        <div style="font-size:13px;color:#6b635b;margin:2px 0 6px">${companies(fresh.length)}${fresh.length > LISTED ? `, newest ${LISTED} shown` : ""}</div>
        <table style="width:100%;border-collapse:collapse">${rows}</table>
        <div style="margin-top:10px;font-size:13px"><a href="${esc(SITE_URL + newestHref(market.query))}" style="color:#B5491B;font-weight:600">${more}</a>
        <span style="color:#6b635b"> · <a href="${SITE_URL}/api/saved-searches/stop?token=${encodeURIComponent(market.token)}" style="color:#6b635b">Stop emails for this market</a></span></div></div>`;
    })
    .join("");
  return `<div style="background:#FAF6EF;padding:32px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1C1815">
    <div style="max-width:560px;margin:0 auto">
      <div style="font-size:20px;font-weight:800;margin-bottom:4px">Companies<span style="color:#D9531F">IQ</span></div>
      <div style="font-size:22px;font-weight:800;margin:12px 0 4px">New in your markets</div>
      <div style="font-size:14px;color:#5c544c;margin-bottom:24px">${companies(total)} on the UK register.</div>
      ${blocks}
      <div style="color:#6b635b;font-size:12px;margin-top:24px;border-top:1px solid #ECE4D8;padding-top:14px">You get this because you switched on daily emails for these markets. <a href="${SITE_URL}/search#saved" style="color:#6b635b">Manage your saved markets</a>. Sourced from Companies House.</div>
    </div>
  </div>`;
}

export async function runMarketEmails(now: () => number = Date.now): Promise<MarketRun> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const started = now();
  const run: MarketRun = { markets: 0, checked: 0, waiting: 0, newCompanies: 0, sent: 0, failed: 0 };

  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("market_emails")
      .select("saved_search_id,user_id,token,enabled_at,checked_at,seen")
      .order("saved_search_id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read market emails (has supabase/market-emails.sql been run?): ${error.message}`);
    rows.push(...((data ?? []) as Row[]));
    if ((data?.length ?? 0) < PAGE) break;
  }

  const searches = new Map<string, { user_id: string; label: string | null; query: SavedSearchQuery }>();
  for (let i = 0; i < rows.length; i += IDS) {
    const { data, error } = await db.from("saved_searches").select("id,user_id,label,query").in("id", rows.slice(i, i + IDS).map((r) => r.saved_search_id));
    if (error) throw new Error(`Could not read saved searches: ${error.message}`);
    for (const s of data ?? []) searches.set(s.id as string, s as { user_id: string; label: string | null; query: SavedSearchQuery });
  }

  // The plan is checked every run: a saved market outlives a cancelled plan. After
  // a downgrade the markets switched on first keep their emails.
  const byUser = new Map<string, Row[]>();
  for (const r of rows) (byUser.get(r.user_id) ?? byUser.set(r.user_id, []).get(r.user_id)!).push(r);
  const accounts: { email: string; markets: Watched[] }[] = [];
  const oldest = new Map<string, number>(); // market → its longest-waiting check
  for (const [userId, mine] of byUser) {
    let plan: Awaited<ReturnType<typeof planForJob>>;
    try {
      plan = await planForJob(userId);
    } catch (e) {
      run.failed++;
      console.error("[markets] could not check an account's plan", e instanceof Error ? e.message : e);
      continue;
    }
    if (!plan.email || !plan.caps.dailyMarkets) continue;
    const markets: Watched[] = [];
    for (const r of mine.sort((a, b) => a.enabled_at.localeCompare(b.enabled_at)).slice(0, plan.caps.dailyMarkets)) {
      const s = searches.get(r.saved_search_id);
      const key = s && s.user_id === userId ? marketKey(s.query) : null;
      if (!s || !key) continue;
      markets.push({ ...r, key, query: s.query, label: s.label || s.query.q || "Saved market" });
      oldest.set(key, Math.min(oldest.get(key) ?? Infinity, r.checked_at ? Date.parse(r.checked_at) : 0));
    }
    run.markets += markets.length;
    if (markets.length) accounts.push({ email: plan.email, markets });
  }

  const queue = [...oldest].sort((a, b) => a[1] - b[1]).map(([key]) => key);
  const found = new Map<string, { results: SearchResult[]; capped: boolean }>();
  const since = isoDaysAgo(MARKET_WINDOW_DAYS);
  const worker = async () => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const left = SEARCH_BUDGET_MS - (now() - started);
      if (left <= 0 || !(await waitForLow(left))) {
        queue.unshift(key);
        return;
      }
      try {
        const q = readRegisterQuery(new URLSearchParams(key));
        const { results, capped } = await fullList({ ...q, facets: { ...q.facets, incorporatedFrom: since }, hasFacets: true });
        if (capped) console.warn("[markets] a market has more new companies than one run reads");
        found.set(key, { results: [...results].sort((a, b) => (b.incorporated ?? "").localeCompare(a.incorporated ?? "")), capped });
      } catch (e) {
        if (e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited")) {
          queue.push(key); // budget ran out between the wait and the call
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        run.failed++;
        console.error("[markets] could not search a market", e instanceof Error ? e.message : e);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const checkedAt = new Date(started).toISOString();
  for (const { email, markets } of accounts) {
    const read = markets.filter((m) => found.has(m.key));
    run.waiting += markets.filter((m) => queue.includes(m.key)).length;
    if (now() - started > SEND_BUDGET_MS) {
      run.waiting += read.length;
      continue;
    }
    run.checked += read.length;
    const sections: Section[] = read
      .map((market) => {
        const seen = new Set(market.seen ?? []);
        return { market, fresh: found.get(market.key)!.results.filter((c) => !seen.has(c.number)) };
      })
      .filter((s) => s.fresh.length);

    let delivered = true;
    if (sections.length) {
      const total = sections.reduce((n, s) => n + s.fresh.length, 0);
      const where = sections.length === 1 ? sections[0].market.label : `${sections.length} of your markets`;
      delivered = (await sendProductEmail("daily markets", email, `${companies(total)}: ${where}`, marketEmailHtml(sections))).ok;
      if (delivered) {
        run.sent++;
        run.newCompanies += total;
      } else run.failed++;
    }

    const unsent = new Set(delivered ? [] : sections.map((s) => s.market.saved_search_id));
    for (const m of read) {
      if (unsent.has(m.saved_search_id)) continue;
      const { results, capped } = found.get(m.key)!;
      const numbers = results.map((c) => c.number);
      const seen = capped ? [...new Set([...numbers, ...(m.seen ?? [])])].slice(0, SEEN_CAP) : numbers;
      // An update, never an upsert: a market switched off during the run must
      // not be switched back on.
      const { error } = await db.from("market_emails").update({ checked_at: checkedAt, seen }).eq("saved_search_id", m.saved_search_id);
      if (error) {
        run.failed++;
        console.error("[markets] emailed but not recorded, may repeat tomorrow", error.message);
      }
    }
  }
  if (run.waiting) console.warn(`[markets] ${run.waiting} of ${run.markets} markets left for the next run`);
  return run;
}
