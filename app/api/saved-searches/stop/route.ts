// The "Stop emails for this market" link. No sign-in needed. GET only asks: mail
// scanners open every link, and that must not switch anything off.
import { NextRequest, NextResponse } from "next/server";
import { isStopToken, stopByToken } from "@/lib/saved-searches";

export const dynamic = "force-dynamic";

const BUTTON = "background:#0B1730;color:#fff;padding:11px 18px;border:0;border-radius:9px;text-decoration:none;font:600 14px Arial,sans-serif;cursor:pointer";

function page(title: string, body: string, action: string, status = 200): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="robots" content="noindex"/><title>${title} · CompaniesIQ</title></head>
  <body style="margin:0;padding:0 16px;background:#F6F8FB;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
    <div style="max-width:440px;margin:12vh auto;background:#fff;border:1px solid #E2E8F1;border-radius:16px;padding:36px;text-align:center">
      <h1 style="font-size:20px;color:#0B1730;margin:0 0 10px">${title}</h1>
      <p style="font-size:14px;color:#33435F;line-height:1.55;margin:0 0 20px">${body}</p>
      ${action}
    </div>
  </body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

const manage = `<a href="/search#saved" style="${BUTTON}">Manage saved markets</a>`;
const badLink = () => page("Link not recognised", "That link isn’t complete. You can switch emails off from your saved markets instead.", manage, 400);

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!isStopToken(token)) return badLink();
  return page(
    "Stop these emails?",
    "You’ll stop getting daily emails for this market. The market stays saved.",
    `<form method="post" action="/api/saved-searches/stop?token=${token}"><button style="${BUTTON}">Stop emails</button></form>`
  );
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!isStopToken(token)) return badLink();
  return (await stopByToken(token))
    ? page("Emails stopped", "You won’t get daily emails for this market. You can switch them back on whenever you like.", manage)
    : page("That didn’t work", "Something went wrong on our side, so the emails are still on. Please try again in a minute.", manage, 500);
}
