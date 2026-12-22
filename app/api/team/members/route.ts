// DELETE ?id= removes a teammate from the caller's own team; with no id the
// caller leaves the team they are on.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { leaveTeam, removeTeammate } from "@/lib/team";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  try {
    if (id) await removeTeammate(user.id, id);
    else await leaveTeam(user.id);
    await audit({ userId: user.id, actorEmail: user.email ?? null, action: id ? "team.remove" : "team.leave", subject: id, req });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[team] removing a member failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "That didn't work. Please try again." }, { status: 500 });
  }
}
