// ============================================================
// Who is requesting company pages — counted by user-agent class.
//
// Telemetry (#60) showed crawler bursts on /company/[number] that drain the
// shared Companies House key, but Vercel's runtime logs carry no user agent.
// The company page records each request's agent here, and every instance
// prints one "[ch-agents]" JSON line a minute. Search the Vercel logs for it.
//
// Classification only: a known crawler's name, otherwise the product token of
// an unknown bot (letters/digits only, truncated), otherwise "browser" or
// "other". No IPs, no full user-agent strings. A user agent can be spoofed, so
// "Googlebot" here means "claims to be Googlebot".
// Pure apart from the console, with an injectable clock for tests.
// ============================================================

export const AGENT_FLUSH_MS = 60_000;

// Order matters: the first match wins (e.g. "Googlebot-Image" before "Googlebot").
const KNOWN: [RegExp, string][] = [
  [/Googlebot-Image/i, "Googlebot-Image"],
  [/Google-InspectionTool/i, "Google-InspectionTool"],
  [/Storebot-Google/i, "Storebot-Google"],
  [/Google-Extended|GoogleOther/i, "GoogleOther"],
  [/AdsBot-Google/i, "AdsBot-Google"],
  [/Googlebot/i, "Googlebot"],
  [/bingbot|BingPreview/i, "Bingbot"],
  [/GPTBot/i, "GPTBot"],
  [/OAI-SearchBot/i, "OAI-SearchBot"],
  [/ChatGPT-User/i, "ChatGPT-User"],
  [/ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai/i, "ClaudeBot"],
  [/PerplexityBot|Perplexity-User/i, "PerplexityBot"],
  [/Amazonbot/i, "Amazonbot"],
  [/Applebot/i, "Applebot"],
  [/Bytespider/i, "Bytespider"],
  [/meta-externalagent|facebookexternalhit|meta-externalfetcher/i, "Meta"],
  [/CCBot/i, "CCBot"],
  [/AhrefsBot|AhrefsSiteAudit/i, "AhrefsBot"],
  [/SemrushBot|SiteAuditBot/i, "SemrushBot"],
  [/MJ12bot/i, "MJ12bot"],
  [/DotBot/i, "DotBot"],
  [/DataForSeoBot/i, "DataForSeoBot"],
  [/YandexBot|YandexImages/i, "YandexBot"],
  [/Baiduspider/i, "Baiduspider"],
  [/DuckDuckBot|DuckAssistBot/i, "DuckDuckBot"],
  [/PetalBot/i, "PetalBot"],
  [/SeznamBot/i, "SeznamBot"],
  [/Twitterbot/i, "Twitterbot"],
  [/LinkedInBot/i, "LinkedInBot"],
  [/Slackbot/i, "Slackbot"],
  [/Discordbot/i, "Discordbot"],
  [/WhatsApp/i, "WhatsApp"],
  [/vercel-screenshot|vercel-favicon|Vercelbot/i, "Vercel"],
];

/** A short, non-identifying label for a user agent. */
export function classifyAgent(ua: string | null | undefined): string {
  if (!ua || !ua.trim()) return "none";
  for (const [re, name] of KNOWN) if (re.test(ua)) return name;
  const bot = ua.match(/([A-Za-z][A-Za-z0-9._-]{1,40}(?:bot|crawler|spider|scraper|fetcher))/i);
  if (bot) return `bot:${bot[1].replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32)}`;
  if (/python-requests|aiohttp|httpx|curl\/|wget\/|Go-http-client|node-fetch|axios|okhttp|Java\/|libwww|Scrapy|HeadlessChrome|PhantomJS/i.test(ua)) {
    const tool = ua.match(/(python-requests|aiohttp|httpx|curl|wget|Go-http-client|node-fetch|axios|okhttp|Java|libwww-perl|Scrapy|HeadlessChrome|PhantomJS)/i);
    return `tool:${tool ? tool[1] : "unknown"}`;
  }
  if (/Mozilla\/5\.0/.test(ua) && /(Chrome|Firefox|Safari|Edg)\//.test(ua)) return "browser";
  return "other";
}

// ---- Who gives way when the Companies House budget runs low --------------
//
// One uncached page costs ~6 calls on a key everyone shares (600 / 5 min). In
// the hour to 23:09 UTC on 2026-12-21 most company-page requests, and all 39 in
// the minute that emptied the key, had an ordinary browser's user agent. A name
// alone therefore can't decide who waits, so a request is also judged on what
// real browsers send, and signed-in customers never wait.

/** Declared crawlers and disguised scripts wait at or below this. Above
 *  LOW_RESERVE (lib/ch-quota.ts), so the work that keeps the dashboard's
 *  figures ready still runs while they wait. */
export const CRAWLER_RESERVE = 300;
/** Anonymous visits with no sign of a person wait at or below this; what is
 *  left is for customers, returning visitors and people following a link. */
export const COLD_RESERVE = 100;
/** Search engines wait at or below this. What is left is for people and for work
 *  a paying customer started, which stops at MEMBER_RESERVE (lib/ch-quota.ts).
 *  At 60, the same as that, Bingbot opened 73 pages in a minute on 2026-12-23
 *  and left customers nothing until the next window. Search engines still get
 *  about 75 company pages every 5 minutes; refused for days, they would start
 *  dropping pages. */
export const SEARCH_RESERVE = 150;

export type VisitorTier = "customer" | "person" | "search" | "cold" | "crawler";
export interface Visitor {
  tier: VisitorTier;
  /** Label for the [ch-agents] counts. */
  label: string;
}

// Search engines bring the visitors, so they wait after other crawlers, but before
// anyone who might be a person.
const SEARCH = new Set([
  "Googlebot", "Googlebot-Image", "Google-InspectionTool", "Bingbot", "DuckDuckBot", "Applebot",
]);
// A person asked ChatGPT to open the page and is waiting for the answer.
const ON_REQUEST = new Set(["ChatGPT-User"]);
// Fetched because a person shared a link: treated like any other one-off visit.
const LINK_PREVIEW = new Set(["Twitterbot", "LinkedInBot", "Slackbot", "Discordbot", "WhatsApp"]);

/**
 * Does a request with a browser's user agent lack what that browser always
 * sends? Chrome/Edge 80+ and Firefox 90+ send Sec-Fetch-Mode on every https
 * request. Safari only does from 16.4, so for the rest the test is
 * Accept-Language, which every browser sends.
 */
function isDisguised(ua: string, get: (name: string) => string | null): boolean {
  if (get("sec-fetch-mode")) return false;
  const chrome = Number(ua.match(/Chrome\/(\d+)/)?.[1] ?? 0);
  const firefox = Number(ua.match(/Firefox\/(\d+)/)?.[1] ?? 0);
  if (chrome >= 80 || firefox >= 90) return true;
  return !get("accept-language");
}

/**
 * Sort a company-page request. `signedIn` must come from the verified session,
 * not from the request. Everything else here can be faked; a scraper that does
 * so lands in "person", which is no worse than having no check at all.
 */
export function classifyVisitor(
  get: (name: string) => string | null,
  opts: { signedIn: boolean; returning: boolean }
): Visitor {
  if (opts.signedIn) return { tier: "customer", label: "customer" };
  const ua = get("user-agent");
  const agent = classifyAgent(ua);
  if (SEARCH.has(agent)) return { tier: "search", label: agent };
  if (ON_REQUEST.has(agent)) return { tier: "person", label: agent };
  if (LINK_PREVIEW.has(agent)) return { tier: "cold", label: agent };
  // "other" includes in-app browsers, whose user agent lacks the usual tokens.
  if (agent !== "browser" && agent !== "other") return { tier: "crawler", label: agent };
  if (agent === "browser" && isDisguised(ua ?? "", get)) return { tier: "crawler", label: "browser:disguised" };
  if (opts.returning || get("referer")) return { tier: "person", label: agent };
  return { tier: "cold", label: `${agent}:cold` };
}

/** Should this request give way? `remaining` is null when unknown: allow. */
export function mustWait(tier: VisitorTier, remaining: number | null): boolean {
  if (remaining == null) return false;
  if (tier === "crawler") return remaining <= CRAWLER_RESERVE;
  if (tier === "cold") return remaining <= COLD_RESERVE;
  if (tier === "search") return remaining <= SEARCH_RESERVE;
  return false;
}

// ---- A steady pace for Ahrefs --------------------------------------------
//
// robots.txt asks AhrefsBot for one page every 10 seconds. From 20:10 UTC on
// 2026-12-22 it (or Ahrefs' Site Audit, which shares the label) opened 30
// company pages a minute for hours. That held the shared key near
// CRAWLER_RESERVE and cut the overnight accounts job to 28 of 120 companies.
// The reserve only stops a crawler emptying the key; this stops it living there.

/** The Crawl-delay given to AhrefsBot in app/robots.ts. */
export const AHREFS_GAP_MS = 10_000;

export function isAhrefs(ua: string | null | undefined): boolean {
  return classifyAgent(ua) === "AhrefsBot";
}

/**
 * Lets one request through per gap. Refused requests don't extend the wait, so
 * a crawler that keeps knocking still gets its page every gap. The memory is
 * per server instance: with several running, slightly more gets through.
 */
export class Pace {
  private next = 0;
  constructor(
    private readonly gapMs: number,
    private readonly now: () => number = Date.now
  ) {}

  /** 0 when allowed, otherwise the seconds to wait. */
  take(): number {
    const t = this.now();
    if (t < this.next) return Math.ceil((this.next - t) / 1000);
    this.next = t + this.gapMs;
    return 0;
  }
}

export class AgentCounter {
  private started: number;
  private counts: Record<string, number> = {};
  private total = 0;
  private held = 0;

  constructor(
    private readonly meta: Record<string, string | undefined>,
    private readonly log: (line: string) => void = (l) => console.info(l),
    private readonly now: () => number = Date.now
  ) {
    this.started = now();
  }

  record(label: string, held = false): void {
    if (this.now() - this.started >= AGENT_FLUSH_MS) this.flush();
    this.counts[label] = (this.counts[label] ?? 0) + 1;
    this.total++;
    if (held) this.held++;
  }

  flush(): void {
    if (this.total > 0) {
      const top = Object.fromEntries(Object.entries(this.counts).sort((x, y) => y[1] - x[1]).slice(0, 12));
      this.log(
        "[ch-agents] " +
          JSON.stringify({
            route: "/company/[number]",
            ...this.meta,
            windowSec: Math.round((this.now() - this.started) / 1000),
            requests: this.total,
            held: this.held,
            agents: top,
          })
      );
    }
    this.started = this.now();
    this.counts = {};
    this.total = 0;
    this.held = 0;
  }
}

export const companyPageAgents = new AgentCounter({
  deployment: typeof process !== "undefined" ? process.env.VERCEL_DEPLOYMENT_ID?.slice(-8) : undefined,
  instance: Math.random().toString(36).slice(2, 8),
});
