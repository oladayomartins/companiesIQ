// Watch / unwatch a company (the report "Watch" toggle), or mark it as a client (PATCH).
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { WATCHLIST_COMPANY_LIMIT } from "@/lib/access";
import { ENTRY_PAID_PLAN } from "@/lib/subscription";
import { audit } from "@/lib/audit";
import { addWatchChecked, removeWatch, setClient } from "@/lib/watchlist";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { companyNumber?: string };
  if (!body.companyNumber) return NextResponse.json({ error: "companyNumber required." }, { status: 400 });
  const res = await addWatchChecked(body.companyNumber);
  if (res.ok) {
    await audit({
      userId: user.id,
      actorEmail: user.email ?? null,
      action: "watch.add",
      subject: body.companyNumber,
      req,
    });
    return NextResponse.json({ ok: true, watched: true });
  }
  if (res.reason === "plan") {
    return NextResponse.json({ error: `Watchlists are included from the ${ENTRY_PAID_PLAN.name} plan.`, limit: true }, { status: 403 });
  }
  if (res.reason === "limit") {
    return NextResponse.json(
      { error: `Your plan includes ${WATCHLIST_COMPANY_LIMIT} watched companies. Upgrade to watch as many as you like.`, limit: true },
      { status: 403 }
    );
  }
  return NextResponse.json({ error: "Could not watch." }, { status: 400 });
}

export async function PATCH(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { companyNumber?: unknown; client?: unknown };
  if (typeof body.companyNumber !== "string" || typeof body.client !== "boolean") return NextResponse.json({ error: "companyNumber and client required." }, { status: 400 });
  return (await setClient(body.companyNumber, body.client)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Could not save that." }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const number = new URL(req.url).searchParams.get("number");
  if (!number) return NextResponse.json({ error: "number required." }, { status: 400 });
  const ok = await removeWatch(number);
  return ok ? NextResponse.json({ ok: true, watched: false }) : NextResponse.json({ error: "Could not unwatch." }, { status: 400 });
}
