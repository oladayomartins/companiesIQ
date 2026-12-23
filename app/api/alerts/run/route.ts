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
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Stop starting new rules here, leaving time to send what was found. */
const SEARCH_BUDGET_MS = 220_000;
const PUSH_TIMEOUT_MS = 10_000;
/** Companies listed per rule in one email; the rest are counted, not listed. */
const EMAIL_ROWS = 100;

function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

type Match = { number: string; name: string };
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
      ? { alert: rule.name, rule: ruleSummary(rule), matches, count: matches.length }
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

// ---- branded morning digest (one email per recipient) ---------------------
function digestHtml(sections: { alertId: string; name: string; summary: string; matches: Match[]; more: number }[]): string {
  const total = sections.reduce((n, s) => n + s.matches.length + s.more, 0);
  const blocks = sections
    .map((s) => {
      const rows = s.matches
        .map(
          (m) =>
            `<tr><td style="padding:8px 0;border-bottom:1px solid #E2E8F1"><a href="${SITE_URL}/company/${esc(
              m.number
            )}" style="color:#0B1730;text-decoration:none;font-weight:600">${esc(m.name)}</a><br><span style="color:#52617B;font-family:monospace;font-size:12px">${esc(
              m.number
            )}</span></td></tr>`
        )
        .join("");
      return `<div style="margin:0 0 24px"><div style="font-size:13px;color:#52617B;text-transform:uppercase;letter-spacing:1px;margin-bottom:2px">${esc(
        s.name
      )}</div><div style="font-size:13px;color:#52617B;margin-bottom:10px">${esc(s.summary)} · ${s.matches.length + s.more} new${s.more ? `, showing ${s.matches.length}` : ""}</div><table style="width:100%;border-collapse:collapse">${rows}</table><div style="margin-top:10px;font-size:13px"><a href="${esc(
        SITE_URL + stopPath([s.alertId])
      )}" style="color:#52617B">Stop these emails</a></div></div>`;
    })
    .join("");
  return `<div style="background:#F6F8FB;padding:32px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0B1730">
    <div style="max-width:560px;margin:0 auto">
      <div style="font-size:20px;font-weight:800;margin-bottom:4px">CompaniesIQ</div>
      <div style="font-size:22px;font-weight:800;margin:12px 0 4px">Your morning digest</div>
      <div style="font-size:14px;color:#33435F;margin-bottom:24px">${total} new compan${total === 1 ? "y" : "ies"} matched your alerts on the UK register.</div>
      ${blocks}
      <div style="margin-top:8px"><a href="${SITE_URL}/app/companies" style="display:inline-block;background:#C2410C;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px">Open CompaniesIQ →</a></div>
      <div style="color:#52617B;font-size:12px;margin-top:24px;border-top:1px solid #E2E8F1;padding-top:14px">You get this because someone set up ${sections.length === 1 ? "this alert" : "these alerts"} to send to you. <a href="${SITE_URL}/app/alerts" style="color:#52617B">Manage your alerts</a>. Sourced from Companies House.</div>
    </div>
  </div>`;
}

interface DigestSection {
  alertId: string;
  name: string;
  summary: string;
  matches: Match[]; // listed in the email
  more: number; // matched beyond the listed ones
  all: Match[]; // recorded as delivered once the email is accepted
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
      const fresh = await undelivered(db, rule.id, matches.map((m) => ({ number: m.number, name: m.name })));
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
        const listed = fresh.slice(0, EMAIL_ROWS);
        sections.push({ alertId: rule.id, name: rule.name, summary: ruleSummary(rule), matches: listed, more: fresh.length - listed.length, all: fresh });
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
    const total = sections.reduce((n, s) => n + s.all.length, 0);
    const r = await sendProductEmail("alert digest", to, `CompaniesIQ · ${total} new compan${total === 1 ? "y" : "ies"} matched your alerts`, digestHtml(sections), {
      headers: stopHeaders(SITE_URL, sections.map((s) => s.alertId)),
    });
    if (r.ok) sent++;
    else failed++;
    for (const s of sections) {
      if (r.ok && !(await recordDelivered(db, s.alertId, s.all))) failed++;
      report.push({ alert: s.alertId, new: s.all.length, delivery: r.ok ? r.detail : `failed: ${r.detail}` });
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
