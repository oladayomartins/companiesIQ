// Public contract wins (cron target): collects finished days from Find a Tender
// and Contracts Finder. Auth: INGEST_SECRET (manual) or CRON_SECRET (Vercel
// Cron). Several runs a morning: each picks up what the last one left, and does
// nothing once every day is in. Needs supabase/contract-wins.sql.
import { NextRequest, NextResponse } from "next/server";
import { cronAuth } from "@/lib/cron-auth";
import { hasApiKey } from "@/lib/companies-house";
import { collectContractWins } from "@/lib/contracts/collect";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const auth = cronAuth(req.headers.get("authorization"));
  if (!auth.configured) return NextResponse.json({ error: "Cron secret not configured." }, { status: 503 });
  if (!auth.ok) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!hasApiKey()) return NextResponse.json({ error: "Companies House key not set." }, { status: 503 });
  try {
    const run = await collectContractWins();
    console.info(`[contracts] ${JSON.stringify(run)}`);
    return NextResponse.json({ ok: run.failed === 0, ...run }, { status: run.failed ? 502 : 200 });
  } catch (e) {
    console.error("[contracts] run failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Contract collection failed." }, { status: 502 });
  }
}
