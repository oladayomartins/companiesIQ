// Unsubscribe from the free weekly alert. No sign-in needed.
// GET ?token=<alert_subscribers.token> only asks: mail scanners open every link,
// and that must not unsubscribe anyone. POST does it, both from that page and
// from the mail app's own unsubscribe button (List-Unsubscribe-Post).
import { NextRequest, NextResponse } from "next/server";
import { unsubscribeByToken } from "@/lib/free-alerts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(title: string, body: string, status = 200): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="robots" content="noindex"/><title>${title} · CompaniesIQ</title></head>
  <body style="margin:0;padding:0 16px;background:#F6F8FB;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
    <div style="max-width:440px;margin:12vh auto;background:#fff;border:1px solid #E2E8F1;border-radius:16px;padding:32px;text-align:center">
      <h1 style="font-size:20px;color:#0B1730;margin:0 0 10px">${title}</h1>
      ${body}
      <p style="margin:20px 0 0;font-size:14px"><a href="/" style="color:#2457D6">Back to CompaniesIQ</a></p>
    </div>
  </body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

const text = (s: string) => `<p style="font-size:14px;color:#33435F;line-height:1.55;margin:0 0 20px">${s}</p>`;
const badLink = () => page("Link not recognised", text("This unsubscribe link isn’t complete. Try the link in the email again."), 400);

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") || "";
  if (!UUID.test(token)) return badLink();
  return page(
    "Unsubscribe?",
    `${text("You’ll stop getting this weekly email of new companies.")}
      <form method="post" action="/api/free-alerts/unsubscribe?token=${token}"><button style="background:#0B1730;color:#fff;padding:12px 18px;border:0;border-radius:9px;font:600 14px Arial,sans-serif;cursor:pointer">Unsubscribe</button></form>`,
  );
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") || "";
  if (!UUID.test(token)) return badLink();
  const result = await unsubscribeByToken(token);
  if (result === "failed") return page("That didn’t work", text("Something went wrong on our side, so you’re still subscribed. Please try again in a minute."), 500);
  if (result === "unknown") return badLink();
  return page("You’re unsubscribed", text("You won’t get this weekly email any more. Changed your mind? You can subscribe again any time."));
}
