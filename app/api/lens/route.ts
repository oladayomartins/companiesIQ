// Saves what the user sells to their profile, so every device scores for it.
// Open to every signed-in account: it is asked at sign-up, before anyone pays.
// The free-text "other" is roadmap input — which weighting to build next.
import { NextResponse } from "next/server";
import { getCurrentUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { lensColumns } from "@/lib/onboarding";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { profile?: unknown; other?: unknown } | null;
  const lens = lensColumns(body?.profile, body?.other);
  if (!lens) return NextResponse.json({ error: "Unknown lens" }, { status: 400 });

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Not configured" }, { status: 503 });

  // Upsert: an update would report success for an account with no profile row.
  const { error } = await admin.from("profiles").upsert({ id: user.id, email: user.email, ...lens }, { onConflict: "id" });
  if (error) return NextResponse.json({ error: "Save failed" }, { status: 500 });

  return NextResponse.json({ ok: true, profile: lens.lens_profile });
}
