// POST /api/territory: count the towns of one region that aren't stored yet.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { rateLimit } from "@/lib/rate-limit";
import { fillTerritory } from "@/lib/territory";
import { readChoice } from "@/lib/territory-rules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const limited = rateLimit(req, "territory", 10);
  if (limited) return limited;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hasProAccess(user))) return NextResponse.json({ error: "This is part of the paid plans." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const choice = readChoice(b.region, b.sell, b.to);
  if (!choice) return NextResponse.json({ error: "Choose what you sell, who to and a region." }, { status: 400 });
  try {
    const { left } = await fillTerritory(choice);
    return left ? NextResponse.json({ error: "Companies House is busy, so some towns are not counted yet. Try again in about five minutes." }, { status: 503 }) : NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[territory] not counted", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Some towns could not be counted. Try again shortly." }, { status: 502 });
  }
}
