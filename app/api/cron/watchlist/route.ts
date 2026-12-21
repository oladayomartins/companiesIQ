// Daily watchlist monitoring (cron target): emails paid users the new filings on
// companies they watch. Auth: INGEST_SECRET (manual) or CRON_SECRET (Vercel
// Cron). Needs supabase/watchlist-monitoring.sql. See lib/watch-monitor.ts.
import { NextRequest, NextResponse } from "next/server";
import { cronAuth } from "@/lib/cron-auth";
import { runWatchMonitor } from "@/lib/watch-monitor";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const auth = cronAuth(req.headers.get("authorization"));
  if (!auth.configured) return NextResponse.json({ error: "Cron secret not configured." }, { status: 503 });
  if (!auth.ok) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const run = await runWatchMonitor();
    return NextResponse.json({ ok: run.failed === 0, ...run }, { status: run.failed ? 502 : 200 });
  } catch (e) {
    console.error("[watchlist] run failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Watchlist run failed." }, { status: 502 });
  }
}
