// POST /api/daily-leads: build today's list for someone the morning job didn't
// reach. A POST because it costs Companies House requests.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { CompaniesHouseError } from "@/lib/companies-house";
import { buildNow } from "@/lib/daily-leads";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const limited = rateLimit(req, "daily-leads", 6);
  if (limited) return limited;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hasProAccess(user))) return NextResponse.json({ error: "The Daily Top 10 is part of the paid plans." }, { status: 403 });
  try {
    return NextResponse.json({ found: (await buildNow(user.id)).leads.length });
  } catch (e) {
    const busy = e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited");
    if (!busy) console.error("[daily-leads] build failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: busy ? "Companies House is busy. Try again in about five minutes." : "Today's list could not be made. Try again shortly." }, { status: busy ? 503 : 502 });
  }
}
