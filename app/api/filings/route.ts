// GET /api/filings?number=&start= → one page of a company's older filings.
// The report opens with the latest few; this is how "Complete filing history"
// is delivered, so it checks the same plan feature.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { canUseHistoricalData } from "@/lib/access";
import { ENTRY_PAID_PLAN } from "@/lib/subscription";
import { getFilingPage } from "@/lib/companies-house";
import { OLDER_FILINGS } from "@/lib/filings";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await canUseHistoricalData(user))) {
    return NextResponse.json({ error: `The complete filing history is included from the ${ENTRY_PAID_PLAN.name} plan.` }, { status: 403 });
  }
  const sp = new URL(req.url).searchParams;
  const number = (sp.get("number") ?? "").trim().toUpperCase();
  const start = Number(sp.get("start") ?? 0);
  if (!/^[A-Z0-9]{8}$/.test(number) || !Number.isInteger(start) || start < 0) {
    return NextResponse.json({ error: "A company number and start are required." }, { status: 400 });
  }
  try {
    return NextResponse.json(await getFilingPage(number, { start, size: OLDER_FILINGS }));
  } catch {
    return NextResponse.json({ error: "Companies House is busy. Try again in a minute." }, { status: 502 });
  }
}
