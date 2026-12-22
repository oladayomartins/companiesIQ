// ============================================================
// Revenue Autopilot — lifecycle email templates + Resend send (server-only).
//
// Plain, personal, one call-to-action each. Every link carries UTM tags so the
// resulting sessions show up as autopilot traffic in GA4, and the CTA resumes
// checkout directly (/app/upgrade?plan=…&interval=… auto-starts Stripe).
// ============================================================
import "server-only";
import { SITE_URL } from "@/lib/site";
import { planById, type PlanId } from "@/lib/subscription";
import { sendProductEmail } from "@/lib/send-email";
import type { Decision, Template, WallTopic } from "@/lib/growth/playbook";

const SUPPORT_EMAIL = "support@companiesiq.co.uk";

function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function utm(path: string, campaign: string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${SITE_URL}${path}${sep}utm_source=autopilot&utm_medium=email&utm_campaign=${campaign}`;
}

function button(href: string, label: string): string {
  return `<p style="margin:22px 0"><a href="${href}" style="background:#C2410C;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none;font-family:Arial,sans-serif;font-weight:600">${esc(label)}</a></p>`;
}

const list = (items: string[]) => `<ul style="padding-left:18px">${items.map((f) => `<li style="margin:2px 0">${esc(f)}</li>`).join("")}</ul>`;

const unsubscribeUrl = (token: string) => `${SITE_URL}/api/growth/unsubscribe?token=${encodeURIComponent(token)}`;

/** What to say to someone stopped at each paid feature. Every line has to be
 *  true of the plan it is sent with: Team for alerts, Analyst for the rest. */
const WALL_COPY: Record<WallTopic, { subject: string; intro: string; what: string; can: string[] }> = {
  search: {
    subject: "The company search you tried to open",
    intro: "You tried to use company search in your CompaniesIQ workspace.",
    what: "The full search is",
    can: ["See the full list of matches, not just the first few", "Filter by sector, place, age and filings", "Export the list to CSV", "Get new matches by email every day"],
  },
  reports: {
    subject: "The company report you were reading",
    intro: "You opened company reports on CompaniesIQ, and parts of them are locked on a free account.",
    what: "Full reports are",
    can: ["Read every report in full", "See the complete filing history", "Look up contact details a company publishes", "Save companies to a list and export it"],
  },
  markets: {
    subject: "The market figures you tried to open",
    intro: "You tried to open the market and industry figures on CompaniesIQ.",
    what: "They're",
    can: ["Compare sectors and regions by activity", "See how many new companies are forming", "Compare growth and survival rates", "Open the companies behind the figures"],
  },
  lists: {
    subject: "The list tools you tried to open",
    intro: "You tried to open the list tools on CompaniesIQ.",
    what: "They're",
    can: ["Save companies to a prospect list", "Paste in company numbers and get details for each", "See an opportunity score beside each company", "Export any list to CSV"],
  },
  watchlists: {
    subject: "The watchlist you tried to open",
    intro: "You tried to open watchlists on CompaniesIQ.",
    what: "They're",
    can: ["Follow up to 50 companies", "Get an email when one of them changes", "Read every report in full", "Export to CSV"],
  },
  alerts: {
    subject: "The company alerts you tried to open",
    intro: "You tried to open company alerts on CompaniesIQ.",
    what: "They're",
    can: ["Get new companies by sector, region or SIC code", "Hear when companies in your market are dissolved", "Receive them daily by email, Slack or webhook", "Follow as many companies as you like"],
  },
  saved_markets: {
    subject: "The search you tried to save",
    intro: "You tried to save a search on CompaniesIQ.",
    what: "Saved searches are",
    can: ["Save searches and come back to them", "Get new companies by email every day, for up to 10 markets", "See the full list of matches", "Export the list to CSV"],
  },
  export: {
    subject: "The list you tried to export",
    intro: "You tried to export a list from CompaniesIQ.",
    what: "Exports are",
    can: ["Export the full list to CSV", "Filter it by sector, place, age and filings", "Save companies to a prospect list", "Get new matches by email every day"],
  },
  general: {
    subject: "The features you tried to open",
    intro: "You tried to open some paid features on CompaniesIQ.",
    what: "They're",
    can: ["Read every report in full", "See the full list of matches in a search", "Export to CSV", "Get new companies by email every day"],
  },
};

function shell(inner: string, unsubToken: string): string {
  return `<div style="margin:0;padding:0;background:#F6F8FB">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F8FB;padding:32px 0"><tr><td align="center">
    <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="width:520px;max-width:92%">
      <tr><td style="padding:0 4px 20px;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:21px;font-weight:700;color:#0B1730">
        <span style="display:inline-block;width:26px;height:26px;background:#D9531F;border-radius:7px;vertical-align:middle;margin-right:8px"></span>CompaniesIQ
      </td></tr>
      <tr><td style="background:#fff;border:1px solid #E2E8F1;border-radius:16px;padding:32px;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#0B1730">
        ${inner}
        <p style="margin:22px 0 0;font-size:12px;color:#52617B">You're getting this because you have a CompaniesIQ account.
        <a href="${unsubscribeUrl(unsubToken)}" style="color:#52617B">Unsubscribe from these emails</a>.</p>
      </td></tr>
    </table>
  </td></tr></table></div>`;
}

export interface RenderInput {
  decision: Decision;
  name: string | null;
  token: string;
}

export function renderEmail({ decision, name, token }: RenderInput): { subject: string; html: string } {
  const plan = planById((decision.plan as PlanId) || "analyst");
  const hi = `Hi ${esc(name?.split(" ")[0] || "there")},`;
  // The yearly price is the amount the card is charged, so checkout is no surprise.
  const price = decision.billing === "annual" ? `£${(plan.annualTotal ?? 0).toLocaleString("en-GB")}/year` : `£${plan.monthly}/month`;
  const resume = utm(`/app/upgrade?plan=${plan.id}&interval=${decision.billing}`, decision.template);
  const monthly = utm(`/app/upgrade?plan=${plan.id}&interval=monthly`, decision.template);
  // "Everything in Free" tells the reader nothing about what they'd be buying.
  const feats = list(plan.features.filter((f) => !f.startsWith("Everything in")).slice(0, 5));

  const wall = WALL_COPY[decision.topic ?? "general"];
  const bodies: Record<Template, { subject: string; inner: string }> = {
    checkout_recovery: {
      subject: `Your ${plan.name} plan is ready when you are`,
      inner: `<p>${hi}</p>
        <p>You started upgrading to <strong>CompaniesIQ ${esc(plan.name)}</strong> but didn't finish checkout. This button takes you back to the plan you chose:</p>
        ${button(resume, `Finish upgrading: ${price}`)}
        <p>What you get straight away:</p>${feats}
        <p>You can cancel any time from Settings. If something got in the way, such as the price, a payment problem or a question about the data, just reply and tell us.</p>`,
    },
    checkout_recovery_2: {
      subject: decision.wasAnnual ? `${plan.name} is also available monthly` : `Any questions about ${plan.name}?`,
      inner: `<p>${hi}</p>
        ${
          decision.wasAnnual
            ? `<p>If paying for a year up front was the sticking point, <strong>${esc(plan.name)} is also £${plan.monthly}/month</strong>, and you can cancel any time from Settings.</p>`
            : `<p>You looked at <strong>${esc(plan.name)}</strong> recently and didn't go ahead. It's £${plan.monthly}/month, and you can cancel any time from Settings.</p>`
        }
        ${button(monthly, `Start ${plan.name} monthly`)}
        <p>Not the right fit? Reply and tell us what you were hoping to do.</p>`,
    },
    paywall_followup: {
      subject: wall.subject,
      inner: `<p>${hi}</p>
        <p>${wall.intro} ${wall.what} part of <strong>${esc(plan.name)}</strong>, at £${plan.monthly}/month. With it you can:</p>
        ${list(wall.can)}
        ${button(monthly, `Get ${plan.name}`)}
        <p>You pay monthly and can cancel any time from Settings. If you're not sure it does what you need, reply and ask.</p>`,
    },
    activation: {
      subject: "3 things to try in CompaniesIQ",
      inner: `<p>${hi}</p>
        <p>Thanks for joining CompaniesIQ. Here are three things you can do on your free account:</p>
        <ol style="padding-left:18px">
          <li><a href="${utm("/search", "activation")}" style="color:#2457D6">Look up any UK company</a>: its status, address and an opportunity score.</li>
          <li><a href="${utm("/free-alerts", "activation")}" style="color:#2457D6">Get new companies in your sector</a> by email each week.</li>
          <li><a href="${utm("/blog/newly-registered-companies-uk", "activation")}" style="color:#2457D6">Read how to find newly registered companies</a> to sell to.</li>
        </ol>
        <p>Full reports, exports and watchlists are in ${esc(plan.name)}, at £${plan.monthly}/month. Reply any time with questions.</p>`,
    },
  };

  const b = bodies[decision.template];
  return { subject: b.subject, html: shell(b.inner, token) };
}

/**
 * Send through the shared sender, which logs a refusal without the address.
 * Lifecycle emails pass their unsubscribe token so mail apps can show their own
 * unsubscribe button. The emails ask for replies, so there is always somewhere
 * for a reply to go.
 */
export async function sendEmail(to: string | string[], subject: string, html: string, unsubToken?: string): Promise<boolean> {
  const r = await sendProductEmail("autopilot", to, subject, html, {
    from: process.env.GROWTH_FROM_EMAIL,
    replyTo: process.env.GROWTH_REPLY_TO || SUPPORT_EMAIL,
    headers: unsubToken
      ? { "List-Unsubscribe": `<${unsubscribeUrl(unsubToken)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
      : undefined,
  });
  return r.ok;
}

export interface DigestLead {
  email: string;
  score: number;
  stage: string;
  signals: string[];
  action: string;
}

/** Internal hot-lead digest for the admins — people worth a personal note. */
export function renderDigest(leads: DigestLead[], summary: string): { subject: string; html: string } {
  const rows = leads
    .map(
      (l) => `<tr>
        <td style="padding:8px 6px;border-bottom:1px solid #E2E8F1"><a href="mailto:${esc(l.email)}" style="color:#0B1730">${esc(l.email)}</a><br><span style="color:#52617B;font-size:12px">${esc(l.signals.join(" · "))}</span></td>
        <td style="padding:8px 6px;border-bottom:1px solid #E2E8F1;text-align:right;font-weight:700">${l.score}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #E2E8F1;font-size:13px">${esc(l.stage)}<br><span style="color:#52617B">${esc(l.action)}</span></td>
      </tr>`,
    )
    .join("");
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0B1730;max-width:640px">
    <h2 style="font-family:'Plus Jakarta Sans',Arial,sans-serif;margin:0 0 6px">Revenue Autopilot — daily digest</h2>
    <p style="color:#52617B;margin:0 0 16px">${esc(summary)}</p>
    <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse">
      <tr><th align="left" style="padding:6px;font-size:11px;color:#52617B">ACCOUNT</th><th align="right" style="padding:6px;font-size:11px;color:#52617B">INTENT</th><th align="left" style="padding:6px;font-size:11px;color:#52617B">STAGE / ACTION</th></tr>
      ${rows}
    </table>
    <p style="margin-top:18px"><a href="${SITE_URL}/app/revenue" style="color:#2457D6">Open the Revenue screen →</a></p>
  </div>`;
  return { subject: `Autopilot: ${leads.length} hot lead${leads.length === 1 ? "" : "s"} worth a personal note`, html };
}
