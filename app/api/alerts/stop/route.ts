// The "Stop these emails" link in alert emails. No sign-in needed: an alert can
// be addressed to a colleague who has no account. GET only asks: mail scanners
// open every link, and that must not switch anything off. POST does it, from
// that page or from the mail app's own unsubscribe button.
//
// ?id= is the alert's own random id, or several joined by commas. Stopping
// switches the alert off rather than deleting it, so its owner still sees it.
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { parseStopIds } from "@/lib/alerts";

export const dynamic = "force-dynamic";

function page(title: string, body: string, action = "", status = 200): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="robots" content="noindex"/><title>${title} · CompaniesIQ</title></head>
  <body style="margin:0;padding:0 16px;background:#F6F8FB;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
    <div style="max-width:440px;margin:12vh auto;background:#fff;border:1px solid #E2E8F1;border-radius:16px;padding:32px;text-align:center">
      <h1 style="font-size:20px;color:#0B1730;margin:0 0 10px">${title}</h1>
      <p style="font-size:14px;color:#33435F;line-height:1.55;margin:0 0 20px">${body}</p>
      ${action}
      <p style="margin:20px 0 0;font-size:14px"><a href="/" style="color:#2457D6">Back to CompaniesIQ</a></p>
    </div>
  </body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

const badLink = () => page("Link not recognised", "This link isn’t complete. Try the link in the email again.", "", 400);

export async function GET(req: NextRequest) {
  const ids = parseStopIds(req.nextUrl.searchParams.get("id"));
  if (!ids) return badLink();
  return page(
    "Stop these emails?",
    ids.length === 1 ? "This alert will be switched off, and you’ll stop getting emails from it." : "These alerts will be switched off, and you’ll stop getting emails from them.",
    `<form method="post" action="/api/alerts/stop?id=${ids.join(",")}"><button style="background:#0B1730;color:#fff;padding:12px 18px;border:0;border-radius:9px;font:600 14px Arial,sans-serif;cursor:pointer">Stop emails</button></form>`
  );
}

export async function POST(req: NextRequest) {
  const ids = parseStopIds(req.nextUrl.searchParams.get("id"));
  if (!ids) return badLink();
  const db = getSupabaseAdmin();
  const { data, error } = db
    ? await db.from("alerts").update({ active: false }).in("id", ids).eq("channel", "email").select("id")
    : { data: null, error: { message: "Supabase is not configured" } };
  if (error) {
    console.error("[alerts] could not stop an alert from its email", error.message);
    return page("That didn’t work", "Something went wrong on our side, so the emails are still on. Please try again in a minute.", "", 500);
  }
  if (!data?.length) return page("Alert not found", "It may already have been deleted. If so, its emails have stopped.", "", 404);
  return page("Emails stopped", "You won’t get any more emails from this alert.");
}
