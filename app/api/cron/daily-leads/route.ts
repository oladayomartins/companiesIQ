// Daily Top 10 (cron target): builds this morning's list for each customer who
// uses it. Auth: INGEST_SECRET (manual) or CRON_SECRET (Vercel Cron).
// Needs supabase/lead-signals.sql. See lib/daily-leads.ts.
import { NextRequest, NextResponse } from "next/server";
import { cronAuth } from "@/lib/cron-auth";
import { runDailyLeads } from "@/lib/daily-leads";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const auth = cronAuth(req.headers.get("authorization"));
  if (!auth.configured) return NextResponse.json({ error: "Cron secret not configured." }, { status: 503 });
  if (!auth.ok) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const run = await runDailyLeads();
    return NextResponse.json({ ok: run.failed === 0, ...run }, { status: run.failed ? 502 : 200 });
  } catch (e) {
    console.error("[daily-leads] run failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Daily leads run failed." }, { status: 502 });
  }
}
