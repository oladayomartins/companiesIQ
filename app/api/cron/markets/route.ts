// Daily saved-market emails (cron target): new companies in the markets paid
// users switched on. Auth: INGEST_SECRET (manual) or CRON_SECRET (Vercel Cron).
// Needs supabase/market-emails.sql. See lib/market-emails.ts.
import { NextRequest, NextResponse } from "next/server";
import { cronAuth } from "@/lib/cron-auth";
import { runMarketEmails } from "@/lib/market-emails";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const auth = cronAuth(req.headers.get("authorization"));
  if (!auth.configured) return NextResponse.json({ error: "Cron secret not configured." }, { status: 503 });
  if (!auth.ok) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const run = await runMarketEmails();
    return NextResponse.json({ ok: run.failed === 0, ...run }, { status: run.failed ? 502 : 200 });
  } catch (e) {
    console.error("[markets] run failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Market email run failed." }, { status: 502 });
  }
}
