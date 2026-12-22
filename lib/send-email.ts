// ============================================================
// One place that sends product email (alerts, digests, watchlist changes).
//
// The result says whether the provider ACCEPTED the message. Callers must act
// on it: until 2026-12 a rejected send was reported as success, so digests that
// never left the building were recorded as delivered. Failures are logged with
// the provider's own reason, never with the recipient's address.
// ============================================================
import "server-only";

export interface SendResult {
  ok: boolean;
  detail: string;
}

const TIMEOUT_MS = 15_000;

const redact = (s: string) => s.replace(/[^\s@<>"']+@[^\s@<>"']+/g, "[email]").slice(0, 200);

export interface SendOptions {
  /** Sender to use instead of ALERTS_FROM_EMAIL. */
  from?: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

export async function sendProductEmail(kind: string, to: string | string[], subject: string, html: string, opts: SendOptions = {}): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  const from = opts.from || process.env.ALERTS_FROM_EMAIL;
  if (!key || !from) {
    console.error(`[email] ${kind} not sent: RESEND_API_KEY and ALERTS_FROM_EMAIL must both be set`);
    return { ok: false, detail: "email provider not configured" };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject, html, reply_to: opts.replyTo, headers: opts.headers }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return { ok: true, detail: `email ${res.status}` };
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    const detail = `email ${res.status}${body?.message ? `: ${redact(body.message)}` : ""}`;
    console.error(`[email] ${kind} rejected: ${detail}`);
    return { ok: false, detail };
  } catch (e) {
    const detail = redact(e instanceof Error ? e.message : "send failed");
    console.error(`[email] ${kind} failed: ${detail}`);
    return { ok: false, detail };
  }
}
