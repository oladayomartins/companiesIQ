// The tips-and-offers choice on the sign-up form (components/marketing/SignIn.tsx).
// A refusal always counts. Not refusing only counts for an account made in the
// last hour: UK rules (PECR) want the choice offered when the address is given,
// so an older account signing in again doesn't become one we can email.
// Nothing here ever turns emails back on.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getSupabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { refuse } = ((await req.json().catch(() => null)) ?? {}) as { refuse?: unknown };
  if (typeof refuse !== "boolean") return NextResponse.json({ error: "refuse must be true or false" }, { status: 400 });

  const isNew = !!user.created_at && Date.now() - Date.parse(user.created_at) < 60 * 60_000;
  if (!refuse && !isNew) return new NextResponse(null, { status: 204 });

  const change = { ...(refuse ? { marketing_opt_out: true } : {}), ...(isNew ? { email_choice_at: new Date().toISOString() } : {}) };
  const admin = getSupabaseAdmin();
  const { error } = admin ? await admin.from("profiles").update(change).eq("id", user.id) : { error: { message: "not configured" } };
  if (error) {
    console.error("[email-choice] not saved:", error.message);
    return NextResponse.json({ error: "Not saved." }, { status: 500 });
  }
  return new NextResponse(null, { status: 204 });
}
