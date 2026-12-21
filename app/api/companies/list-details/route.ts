// Directors and already-found contact details for a list about to be exported.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { listDetails } from "@/lib/list-details";
import { FULL_LIST_CAP } from "@/lib/register-search";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, "list-details", 10);
  if (limited) return limited;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hasProAccess(user))) return NextResponse.json({ error: "Exports are part of the paid plans." }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { numbers?: unknown } | null;
  const raw = Array.isArray(body?.numbers) ? body.numbers : [];
  const numbers = [...new Set(raw.filter((n): n is string => typeof n === "string" && /^[A-Z0-9]{6,8}$/i.test(n)))].slice(0, FULL_LIST_CAP);
  if (!numbers.length) return NextResponse.json({ error: "numbers required." }, { status: 400 });
  return NextResponse.json(await listDetails(user, numbers));
}
