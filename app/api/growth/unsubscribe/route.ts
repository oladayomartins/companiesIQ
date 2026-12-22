// Unsubscribe from Revenue Autopilot lifecycle emails (PECR). No sign-in needed.
// GET ?token=<profiles.growth_token> only asks: mail scanners open every link,
// and that must not unsubscribe anyone. POST does it, both from that page and
// from the mail app's own unsubscribe button (List-Unsubscribe-Post).
// Account/billing emails from Stripe and Supabase auth are unaffected.
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(title: string, body: string, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title} · CompaniesIQ</title></head>
<body style="margin:0;padding:0 16px;background:#F6F8FB;font-family:Arial,sans-serif;color:#0B1730">
<div style="max-width:440px;margin:12vh auto;padding:32px;background:#fff;border:1px solid #E2E8F1;border-radius:16px">
<h1 style="font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:22px;margin:0 0 10px">${title}</h1>${body}
<p><a href="/" style="color:#2457D6">Back to CompaniesIQ</a></p></div></body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

const text = (s: string) => `<p style="line-height:1.6">${s}</p>`;
const badLink = () => page("Link not recognised", text("This unsubscribe link isn't complete. Try the link in the email again."), 400);

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") || "";
  if (!UUID.test(token)) return badLink();
  return page(
    "Unsubscribe?",
    `${text("You'll stop getting product tips and upgrade reminders. Receipts, sign-in codes and any alerts you've set up will still arrive.")}
<form method="post" action="/api/growth/unsubscribe?token=${token}"><button style="background:#0B1730;color:#fff;padding:12px 18px;border:0;border-radius:9px;font:600 14px Arial,sans-serif;cursor:pointer">Unsubscribe</button></form>`
  );
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") || "";
  if (!UUID.test(token)) return badLink();
  const admin = getSupabaseAdmin();
  const { data, error } = admin
    ? await admin.from("profiles").update({ marketing_opt_out: true }).eq("growth_token", token).select("id")
    : { data: null, error: true };
  if (error) return page("That didn't work", text("Something went wrong on our side, so you're still subscribed. Please try again in a minute."), 500);
  if (!data?.length) return badLink();
  return page("You're unsubscribed", text("You won't get product tips or upgrade reminders from CompaniesIQ any more. Receipts, sign-in codes and any alerts you've set up will still arrive."));
}
