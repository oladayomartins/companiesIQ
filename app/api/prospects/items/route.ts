// Prospect list items — add (POST), track (PATCH) and remove (DELETE).
import { after, NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { hasProAccess } from "@/lib/access";
import { isFollowUpDate, isLeadStatus, NOTE_LIMIT } from "@/lib/lead-status";
import { fillOutcomes, recordOutcome } from "@/lib/outcomes";
import { addProspect, removeProspect, updateProspect } from "@/lib/prospects";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // a status change reads the company after replying

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    listId?: string;
    listName?: string;
    companyNumber?: string;
    companyName?: string;
    sector?: string;
    region?: string;
    score?: number;
  };
  if (!body.companyNumber) return NextResponse.json({ error: "companyNumber required." }, { status: 400 });
  const res = await addProspect({
    listId: body.listId,
    listName: body.listName,
    company: {
      number: body.companyNumber,
      name: body.companyName,
      sector: body.sector,
      region: body.region,
      score: typeof body.score === "number" ? body.score : null,
    },
  });
  if (!res.ok) return NextResponse.json({ error: "Could not add to list." }, { status: 400 });
  return NextResponse.json({ ok: true, listId: res.listId });
}

export async function PATCH(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hasProAccess(user))) return NextResponse.json({ error: "Lead tracking is part of the paid plans." }, { status: 403 });
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (typeof b?.listId !== "string" || typeof b.companyNumber !== "string") return NextResponse.json({ error: "listId and companyNumber required." }, { status: 400 });
  if (b.status !== undefined && !isLeadStatus(b.status)) return NextResponse.json({ error: "That status isn't one we use." }, { status: 400 });
  if (b.followUpOn != null && !isFollowUpDate(b.followUpOn)) return NextResponse.json({ error: "That date doesn't look right." }, { status: 400 });
  if (b.note != null && (typeof b.note !== "string" || b.note.length > NOTE_LIMIT)) return NextResponse.json({ error: `Notes can be up to ${NOTE_LIMIT.toLocaleString("en-GB")} characters.` }, { status: 400 });
  const ok = await updateProspect(b.listId, b.companyNumber, {
    status: b.status,
    followUpOn: b.followUpOn as string | null | undefined,
    note: typeof b.note === "string" ? b.note.trim() || null : (b.note as null | undefined),
  });
  if (!ok) return NextResponse.json({ error: "That change could not be saved." }, { status: 400 });
  if (b.status) {
    await recordOutcome(user.id, b.companyNumber, b.status);
    after(() => fillOutcomes(user.id).catch((e) => console.error("[outcomes] details not read", e instanceof Error ? e.message : e)));
  }
  return NextResponse.json({ ok });
}

export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const listId = searchParams.get("listId");
  const number = searchParams.get("number");
  if (!listId || !number) return NextResponse.json({ error: "listId and number required." }, { status: 400 });
  const ok = await removeProspect(listId, number);
  return NextResponse.json({ ok });
}
