// Update the signed-in user's profile (name, company, what they sell). Service-role write,
// scoped to the authenticated user's own row.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getSupabaseAdmin } from "@/lib/supabase/server";
import { lensColumns } from "@/lib/onboarding";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Not configured." }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as {
    full_name?: string;
    company?: string;
    lens_profile?: string;
    lens_other?: string;
    onboarded?: boolean;
    report_tour_seen?: boolean;
  };
  // Only touch the fields that were supplied, so a Settings save (name only)
  // never clears company, and onboarding can set both + mark the flag.
  const row: Record<string, unknown> = { id: user.id, email: user.email };
  if (typeof body.full_name === "string") row.full_name = body.full_name.trim().slice(0, 120);
  if (typeof body.company === "string") row.company = body.company.trim().slice(0, 120);
  if (body.lens_profile !== undefined) {
    const lens = lensColumns(body.lens_profile, body.lens_other);
    if (!lens) return NextResponse.json({ error: "Unknown answer." }, { status: 400 });
    Object.assign(row, lens);
  }
  if (body.onboarded === true) row.onboarded_at = new Date().toISOString();
  // Company-report tour (supabase/profiles-report-tour.sql).
  if (body.report_tour_seen === true) row.report_tour_at = new Date().toISOString();
  // Supabase returns the error rather than throwing it.
  const { error } = await admin.from("profiles").upsert(row, { onConflict: "id" });
  if (error) {
    console.error("profile save failed", error);
    return NextResponse.json({ error: "Save failed." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, full_name: row.full_name ?? null });
}
