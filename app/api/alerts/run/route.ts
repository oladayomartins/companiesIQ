// ============================================================
// Alerts run endpoint (daily cron target).
// For each active rule whose owner's plan includes alerts:
//   · asks Companies House that rule's own question (lib/alert-search.ts),
//   · drops companies already delivered for it (alert_hits),
//   · delivers: webhook / Slack per alert, email as ONE digest per recipient,
//   · records what was delivered — only AFTER the send was accepted, so a
//     failed send is retried on the next run instead of being lost.
// One rule failing never stops the others. Any failure makes the response a
// 502 so the run shows as failed in Vercel.
// Auth: INGEST_SECRET (manual) or CRON_SECRET (Vercel Cron). The on-page
// "Test run" uses /api/alerts/test, which never delivers.
// ============================================================
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSafeWebhookUrl, ruleSummary, stopHeaders, stopPath, type AlertRule } from "@/lib/alerts";
import { searchForRule } from "@/lib/alert-search";
import { planForJob } from "@/lib/access";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { cronAuth } from "@/lib/cron-auth";
import { sendProductEmail } from "@/lib/send-email";
import { countOf, LIST_NOTE, listEmailHtml, type EmailList, type ListedCompany } from "@/lib/list-email";
import { appHref, marketSearchHref } from "@/lib/market-link";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Stop starting new rules here, leaving time to send what was found. */
const SEARCH_BUDGET_MS = 220_000;
const PUSH_TIMEOUT_MS = 10_000;
type Match = ListedCompany;
type StoredRule = AlertRule & { user_id: string | null };

const chunks = <T,>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function undelivered(db: SupabaseClient, alertId: string, matched: Match[]): Promise<Match[]> {
  const seen = new Set<string>();
  for (const part of chunks(matched, 200)) {
    const { data, error } = await db
      .from("alert_hits")
      .select("company_number")
      .eq("alert_id", alertId)
      .eq("delivered", true)
      .in("company_number", part.map((m) => m.number));
    // Never guess here: treating an error as "none seen" re-sends everything.
    if (error) throw new Error("could not read delivery history");
    for (const row of data ?? []) seen.add(row.company_number as string);
  }
  return matched.filter((m) => !seen.has(m.number));
}

async function recordDelivered(db: SupabaseClient, alertId: string, matches: Match[]): Promise<boolean> {
  for (const part of chunks(matches, 500)) {
    const { error } = await db
      .from("alert_hits")
      .insert(part.map((m) => ({ alert_id: alertId, company_number: m.number, company_name: m.name, delivered: true })));
    if (error) {
      console.error(`[alerts] delivered but not recorded, may repeat tomorrow: alert ${alertId}`, error.message);
      return false;
    }
  }
  return true;
}

// ---- webhook / slack delivery (per alert, immediate) ----------------------
async function deliverPush(rule: AlertRule, matches: Match[]): Promise<{ ok: boolean; detail: string }> {
  if (!rule.destination || !isSafeWebhookUrl(rule.destination)) return { ok: false, detail: "blocked/empty destination" };
  const shown = matches.slice(0, 50);
  const rest = matches.length - shown.length;
  const payload =
    rule.channel === "webhook"
      ? { alert: rule.name, rule: ruleSummary(rule), matches: matches.map((m) => ({ number: m.number, name: m.name })), count: matches.length }
      : {
          text:
            `*${rule.name}* — ${matches.length} new match(es):\n` +
            shown.map((m) => `• ${m.name} (${m.number})`).join("\n") +
            (rest ? `\n…and ${rest} more` : ""),
        };
  try {
    const res = await fetch(rule.destination, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      // A redirect could point anywhere, including somewhere the URL check
      // above would have refused.
      redirect: "manual",
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    return { ok: res.ok, detail: `${rule.channel} ${res.status}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : "delivery error" };
  }
}

/** Where an alert's companies open in the app, newest first. Search can't order
 *  companies by when they closed, so those are named in the email instead. */
function alertLink(rule: AlertRule): Pick<EmailList, "href" | "here"> {
  if (rule.status?.includes("dissolved")) return { href: "/app/alerts", here: { show: 25, action: "Open your alerts" } };
  const href = appHref(marketSearchHref({ sector: rule.sector, region: rule.region, sic: rule.sic, incorporated: "30d" }));
  return { href };
}

interface DigestSection {
  rule: StoredRule;
  matches: Match[]; // all recorded as delivered once the email is accepted
}

function digest(sections: DigestSection[]): { subject: string; html: string } {
  const lists = sections.map(({ rule, matches }) => ({
    label: rule.name,
    companies: matches,
    closed: rule.status?.length === 1 && rule.status[0] === "dissolved",
    ...alertLink(rule),
    stop: { url: SITE_URL + stopPath([rule.id]), label: sections.length === 1 ? "Stop these emails" : "Stop this alert" },
  }));
  const total = lists.reduce((n, l) => n + l.companies.length, 0);
  return {
    subject:
      lists.length === 1
        ? `${lists[0].label}: ${countOf(total, lists[0].closed)}`
        : `${total.toLocaleString("en-GB")} new match${total === 1 ? "" : "es"} for ${lists.length} of your alerts`,
    html: listEmailHtml({
      lists,
      campaign: "daily_alert",
      note: lists[0].here ? undefined : LIST_NOTE,
      footer: `You get this because someone set up ${lists.length === 1 ? "this alert" : "these alerts"} to send to you. Sourced from Companies House. <a href="${SITE_URL}/app/alerts" style="color:#52617B">Manage your alerts</a>`,
    }),
  };
}

async function handle(req: NextRequest) {
  const { ok, configured } = cronAuth(req.headers.get("authorization"));
  if (!configured) return NextResponse.json({ error: "INGEST_SECRET or CRON_SECRET must be set" }, { status: 503 });
  if (!ok) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });

  const db = getSupabaseAdmin();
  if (!db) return NextResponse.json({ error: "Supabase service role is not configured." }, { status: 503 });
  const { data, error } = await db.from("alerts").select("*").eq("active", true).order("created_at", { ascending: true });
  if (error) {
    console.error("[alerts] could not load rules", error.message);
    return NextResponse.json({ error: "Could not load alert rules." }, { status: 502 });
  }
  const rules = (data ?? []) as StoredRule[];
  if (!rules.length) return NextResponse.json({ evaluated: 0, note: "No active alert rules." });

  const started = Date.now();
  const allowed = new Map<string, boolean>();
  const digests = new Map<string, DigestSection[]>();
  const report: { alert: string; new: number; delivery?: string }[] = [];
  let failed = 0;
  const fail = (rule: AlertRule, found: number, why: string) => {
    failed++;
    console.error(`[alerts] alert ${rule.id} failed: ${why}`);
    report.push({ alert: rule.id, new: found, delivery: `failed: ${why}` });
  };

  for (const rule of rules) {
    if (Date.now() - started > SEARCH_BUDGET_MS) {
      fail(rule, 0, "run out of time");
      continue;
    }
    try {
      // The plan is checked on every run: a rule outlives a cancelled plan, and
      // row-level security lets an account write to `alerts` directly.
      const owner = rule.user_id;
      if (owner && !allowed.has(owner)) allowed.set(owner, (await planForJob(owner)).caps.alerts);
      if (!owner || !allowed.get(owner)) {
        report.push({ alert: rule.id, new: 0, delivery: "skipped: plan has no alerts" });
        continue;
      }

      const { matches, capped } = await searchForRule(rule);
      if (capped) console.warn(`[alerts] alert ${rule.id} matches more companies than one run reads`);
      const fresh = await undelivered(db, rule.id, matches);
      if (!fresh.length) {
        report.push({ alert: rule.id, new: 0 });
        continue;
      }

      if (rule.channel === "email") {
        if (!rule.destination) {
          fail(rule, fresh.length, "no email address");
          continue;
        }
        const sections = digests.get(rule.destination) ?? [];
        sections.push({ rule, matches: fresh });
        digests.set(rule.destination, sections);
        continue;
      }

      const d = await deliverPush(rule, fresh);
      if (!d.ok) {
        fail(rule, fresh.length, d.detail);
        continue;
      }
      if (!(await recordDelivered(db, rule.id, fresh))) failed++;
      report.push({ alert: rule.id, new: fresh.length, delivery: d.detail });
    } catch (e) {
      fail(rule, 0, e instanceof Error ? e.message : "error");
    }
  }

  // One digest per recipient.
  let sent = 0;
  for (const [to, sections] of digests) {
    const { subject, html } = digest(sections);
    const r = await sendProductEmail("alert digest", to, subject, html, {
      headers: stopHeaders(SITE_URL, sections.map((s) => s.rule.id)),
    });
    if (r.ok) sent++;
    else failed++;
    for (const s of sections) {
      if (r.ok && !(await recordDelivered(db, s.rule.id, s.matches))) failed++;
      report.push({ alert: s.rule.id, new: s.matches.length, delivery: r.ok ? r.detail : `failed: ${r.detail}` });
    }
  }

  return NextResponse.json({ ok: failed === 0, evaluated: rules.length, digests: sent, failed, report }, { status: failed ? 502 : 200 });
}

export async function POST(req: NextRequest) {
  return handle(req);
}
export async function GET(req: NextRequest) {
  return handle(req);
}
