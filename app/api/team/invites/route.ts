// Invitations to a team. POST { email } sends one (or a fresh link to somebody
// already invited); DELETE ?id= withdraws it.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { cancelInvite, inviteTeammate } from "@/lib/team";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, "team-invite", 20);
  if (limited) return limited;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  try {
    const r = await inviteTeammate(user, body.email);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await audit({ userId: user.id, actorEmail: user.email ?? null, action: "team.invite", subject: r.email, req });
    return NextResponse.json({ email: r.email, link: r.link, emailed: r.emailed });
  } catch (e) {
    console.error("[team] invite failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't send the invitation. Please try again." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  try {
    await cancelInvite(user.id, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[team] withdrawing an invite failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't withdraw the invitation. Please try again." }, { status: 500 });
  }
}
