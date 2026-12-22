// POST { token } — take up an invitation as the signed-in user.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { acceptInvite } from "@/lib/team";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { token?: unknown };
  try {
    const r = await acceptInvite(user, typeof body.token === "string" ? body.token : "");
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await audit({ userId: user.id, actorEmail: user.email ?? null, action: "team.join", req });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[team] join failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't accept the invitation. Please try again." }, { status: 500 });
  }
}
