// Unit tests for lib/agent-telemetry.ts.   npm run test:quota (runs all CH test files)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { NextRequest } from "next/server.js";
import { load } from "./lib-loader.mjs";

const src = readFileSync(new URL("../lib/agent-telemetry.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const file = join(mkdtempSync(join(tmpdir(), "agent-tel-")), "agent-telemetry.mjs");
writeFileSync(file, js);
const { classifyAgent, AgentCounter, classifyVisitor, mustWait, CRAWLER_RESERVE, COLD_RESERVE, SEARCH_RESERVE, AHREFS_GAP_MS, isAhrefs, Pace } = await import(file);

test("known crawlers by name", () => {
  const cases = {
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)": "Googlebot",
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.126 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)": "Googlebot",
    "Googlebot-Image/1.0": "Googlebot-Image",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)": "Bingbot",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)": "GPTBot",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)": "ClaudeBot",
    "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)": "AhrefsBot",
    "Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)": "SemrushBot",
    "Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)": "Bytespider",
    "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)": "Meta",
    "Mozilla/5.0 (compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)": "Amazonbot",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)": "PerplexityBot",
  };
  for (const [ua, name] of Object.entries(cases)) assert.equal(classifyAgent(ua), name, ua);
});

test("unknown bots by their own token, tools, browsers, empty", () => {
  assert.equal(classifyAgent("Mozilla/5.0 (compatible; MegaIndexbot/1.0)"), "bot:MegaIndexbot");
  assert.equal(classifyAgent("python-requests/2.31.0"), "tool:python-requests");
  assert.equal(classifyAgent("curl/8.4.0"), "tool:curl");
  assert.equal(classifyAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"), "browser");
  assert.equal(classifyAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36"), "tool:HeadlessChrome");
  assert.equal(classifyAgent(""), "none");
  assert.equal(classifyAgent(null), "none");
});

test("one line a minute with counts per agent", () => {
  let t = 0;
  const lines = [];
  const c = new AgentCounter({ instance: "x" }, (l) => lines.push(JSON.parse(l.replace("[ch-agents] ", ""))), () => t);
  for (let i = 0; i < 5; i++) c.record(classifyAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"));
  c.record(classifyAgent("Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)"));
  assert.equal(lines.length, 0);
  t += 61_000;
  c.record(classifyAgent("curl/8.4.0"));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].requests, 6);
  assert.equal(lines[0].held, 0);
  assert.deepEqual(lines[0].agents, { Googlebot: 5, AhrefsBot: 1 });
});

const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const SAFARI15 = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Safari/605.1.15";
const IN_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0";
const visit = (h, o = {}) => classifyVisitor((n) => h[n] ?? null, { signedIn: false, returning: false, ...o });
const nav = { "sec-fetch-mode": "navigate", "accept-language": "en-GB" };

test("customers and people never wait, even with nothing left", () => {
  const people = [
    visit({ "user-agent": CHROME }, { signedIn: true }),
    visit({ "user-agent": CHROME, ...nav, referer: "https://www.google.com/" }),
    visit({ "user-agent": CHROME, ...nav }, { returning: true }),
    visit({ "user-agent": SAFARI15, "accept-language": "en-GB", referer: "https://www.google.com/" }),
    visit({ "user-agent": IN_APP, referer: "https://l.instagram.com/" }),
  ];
  assert.deepEqual(people.map((v) => v.tier), ["customer", "person", "person", "person", "person"]);
  for (const v of people) assert.equal(mustWait(v.tier, 0), false);
});

test("search engines wait after other crawlers, and leave the end of the allowance for people", () => {
  for (const ua of ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Mozilla/5.0 (compatible; bingbot/2.0)"]) {
    const v = visit({ "user-agent": ua });
    assert.equal(v.tier, "search", ua);
    assert.equal(mustWait(v.tier, CRAWLER_RESERVE), false);
    assert.equal(mustWait(v.tier, SEARCH_RESERVE + 1), false);
    assert.equal(mustWait(v.tier, SEARCH_RESERVE), true);
    assert.equal(mustWait(v.tier, null), false);
  }
  assert.ok(CRAWLER_RESERVE > SEARCH_RESERVE && SEARCH_RESERVE > COLD_RESERVE);
});

test("a page someone asked ChatGPT to open never waits", () => {
  const v = visit({ "user-agent": "ChatGPT-User/1.0" });
  assert.deepEqual(v, { tier: "person", label: "ChatGPT-User" });
  assert.equal(mustWait(v.tier, 0), false);
});

test("a script wearing a browser's user agent is treated as a crawler", () => {
  assert.deepEqual(visit({ "user-agent": CHROME, "accept-language": "en" }), { tier: "crawler", label: "browser:disguised" });
  assert.equal(visit({ "user-agent": SAFARI15 }).tier, "crawler");
  // A referer or cookie doesn't excuse missing browser headers.
  assert.equal(visit({ "user-agent": CHROME, referer: "https://www.google.com/" }, { returning: true }).tier, "crawler");
  // An older Safari is a real browser without Sec-Fetch.
  assert.equal(visit({ "user-agent": SAFARI15, "accept-language": "en-GB" }).tier, "cold");
});

test("crawlers wait first, then anonymous one-off visits", () => {
  const crawler = visit({ "user-agent": "Mozilla/5.0 (compatible; SERankingBacklinksBot/1.0)" });
  const cold = visit({ "user-agent": CHROME, ...nav });
  assert.equal(crawler.tier, "crawler");
  assert.equal(visit({ "user-agent": "python-requests/2.31.0" }).tier, "crawler");
  assert.equal(visit({}).tier, "crawler");
  assert.deepEqual(cold, { tier: "cold", label: "browser:cold" });
  assert.equal(visit({ "user-agent": "Slackbot-LinkExpanding 1.0" }).tier, "cold");
  assert.equal(mustWait("crawler", CRAWLER_RESERVE + 1), false);
  assert.equal(mustWait("crawler", CRAWLER_RESERVE), true);
  assert.equal(mustWait("cold", CRAWLER_RESERVE), false);
  assert.equal(mustWait("cold", COLD_RESERVE), true);
  assert.equal(mustWait("crawler", null), false);
});

test("crawlers wait before the dashboard's background work does", async () => {
  const q = readFileSync(new URL("../lib/ch-quota.ts", import.meta.url), "utf8");
  const low = Number(q.match(/v <= 600 \? v : (\d+)/)[1]);
  assert.ok(CRAWLER_RESERVE > low && low > COLD_RESERVE);
});

const AHREFS = "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)";

test("30 requests a minute become 6, and knocking early doesn't extend the wait", () => {
  let t = 1_000_000;
  const pace = new Pace(AHREFS_GAP_MS, () => t);
  let allowed = 0;
  for (let i = 0; i < 30; i++, t += 2_000) if (pace.take() === 0) allowed++;
  assert.equal(allowed, 6);
  // A crawler that keeps to the delay is never refused.
  const polite = new Pace(AHREFS_GAP_MS, () => t);
  for (let i = 0; i < 10; i++, t += AHREFS_GAP_MS) assert.equal(polite.take(), 0);
});

test("the pace matches robots.txt", async () => {
  const { default: robots } = await load("app/robots.ts");
  const rule = robots().rules.find((r) => r.userAgent === "AhrefsBot");
  assert.equal(rule.crawlDelay * 1000, AHREFS_GAP_MS);
});

test("only Ahrefs, only on company pages, is told to slow down", async () => {
  const { middleware } = await load("middleware.ts", {
    "@supabase/ssr": { createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) },
  });
  const get = (path, ua, method = "GET") => middleware(new NextRequest(`https://x.test${path}`, { method, headers: { "user-agent": ua } }));
  assert.equal((await get("/company/00000001", AHREFS)).status, 200);
  const refused = await get("/company/00000002", AHREFS);
  assert.equal(refused.status, 429);
  const wait = Number(refused.headers.get("retry-after"));
  assert.ok(wait >= 1 && wait <= 10);
  assert.equal(refused.headers.get("cache-control"), "no-store");
  assert.equal((await get("/company/00000003", "Mozilla/5.0 (compatible; AhrefsSiteAudit/6.1; +http://ahrefs.com/robot/site-audit)")).status, 429);
  // Everyone else, and Ahrefs everywhere else, is untouched.
  for (const ua of [CHROME, "Mozilla/5.0 (compatible; Googlebot/2.1)", "Mozilla/5.0 (compatible; bingbot/2.0)", "GPTBot/1.2", ""])
    assert.equal((await get("/company/00000004", ua)).status, 200, ua);
  for (const path of ["/", "/pricing", "/company", "/blog/company/x"]) assert.equal((await get(path, AHREFS)).status, 200, path);
  assert.equal((await get("/company/00000005", AHREFS, "HEAD")).status, 200);
  assert.equal(isAhrefs(CHROME), false);
});
