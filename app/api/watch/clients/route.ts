// Add a pasted list of the customer's own clients to their watchlist.
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { ENTRY_PAID_PLAN } from "@/lib/subscription";
import { audit } from "@/lib/audit";
import { readCompanyNumbers } from "@/lib/client-risk";
import { addClients } from "@/lib/watchlist";

export const dynamic = "force-dynamic";

const MAX_TEXT = 100_000;
const MAX_CLIENTS = 1000;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { text?: unknown };
  if (typeof body.text !== "string" || !body.text.trim()) return NextResponse.json({ error: "Paste your clients' company numbers first." }, { status: 400 });
  if (body.text.length > MAX_TEXT) return NextResponse.json({ error: "That is too much text. Paste fewer clients at a time." }, { status: 400 });
  const { numbers, unread } = readCompanyNumbers(body.text);
  if (!numbers.length) return NextResponse.json({ error: "No company numbers found. Each is 8 characters, such as 01234567 or SC123456." }, { status: 400 });
  if (numbers.length > MAX_CLIENTS) return NextResponse.json({ error: `Add up to ${MAX_CLIENTS.toLocaleString("en-GB")} clients at a time.` }, { status: 400 });

  const res = await addClients(numbers);
  if (!res.ok) {
    return res.reason === "plan"
      ? NextResponse.json({ error: `Watchlists are included from the ${ENTRY_PAID_PLAN.name} plan.` }, { status: 403 })
      : NextResponse.json({ error: "Your clients could not be saved. Try again." }, { status: 400 });
  }
  await audit({ userId: user.id, actorEmail: user.email ?? null, action: "watch.add", subject: `${res.added} clients`, req });
  return NextResponse.json({ ...res, unread: unread.slice(0, 10), unreadCount: unread.length });
}
