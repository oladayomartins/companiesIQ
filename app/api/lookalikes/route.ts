// POST /api/lookalikes: make a new list of companies like the customer's clients.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { readCompanyNumbers } from "@/lib/client-risk";
import { CompaniesHouseError } from "@/lib/companies-house";
import { FEWEST_CLIENTS } from "@/lib/lookalike-rules";
import { makeLookalikes } from "@/lib/lookalikes";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_TEXT = 100_000;
const WHY = {
  "few-clients": `At least ${FEWEST_CLIENTS} clients are needed to see what they have in common.`,
  unread: "Too few of your clients could be read from Companies House. Check the numbers, or try again in about five minutes.",
  "no-trade": "Your clients' records don't say what trade they are in, so there is nothing to match on.",
};

export async function POST(req: Request) {
  const limited = rateLimit(req, "lookalikes", 4);
  if (limited) return limited;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hasProAccess(user))) return NextResponse.json({ error: "This is part of the paid plans." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { text?: unknown };
  const text = typeof body.text === "string" ? body.text : "";
  if (text.length > MAX_TEXT) return NextResponse.json({ error: "That is too much text. Paste fewer clients at a time." }, { status: 400 });
  const { numbers } = readCompanyNumbers(text);
  if (text.trim() && !numbers.length) return NextResponse.json({ error: "No company numbers found. Each is 8 characters, such as 01234567 or SC123456." }, { status: 400 });
  try {
    const made = await makeLookalikes(user.id, numbers);
    return made.ok ? NextResponse.json({ found: made.list.companies.length }) : NextResponse.json({ error: WHY[made.reason] }, { status: 400 });
  } catch (e) {
    const busy = e instanceof CompaniesHouseError && (e.kind === "deferred" || e.kind === "rate_limited");
    if (!busy) console.error("[lookalikes] not made", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: busy ? "Companies House is busy. Try again in about five minutes." : "The list could not be made. Try again shortly." }, { status: busy ? 503 : 502 });
  }
}
