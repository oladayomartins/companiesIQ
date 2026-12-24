// The Revenue Autopilot's follow-up emails: who gets which one, whether it says
// something true, and whether unsubscribing works. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { load, fakeDb } from "./lib-loader.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 22, 9);
const TOKEN = "11111111-2222-4333-8444-555555555555";

const { assess, wallTopic } = await load("lib/growth/playbook.ts");
const { renderEmail } = await load("lib/growth/emails.ts");
const { PLANS } = await load("lib/subscription.ts");

const ev = (event, ref = null, ago = HOUR, extra = {}) => ({ event, ref, plan: null, billing: null, at: NOW - ago, ...extra });
const person = (over = {}) => ({ userId: "u", email: "u@example.com", name: "Sam Lee", signedUpAt: NOW - 10 * DAY, paid: false, comped: false, optOut: false, offeredChoice: true, events: [], activity: 0, lastActivityAt: null, emails: [], ...over });
const next = (over) => assess(person(over), NOW).next;
const render = (decision) => renderEmail({ decision: { ref: "", plan: "analyst", billing: "monthly", reason: "", ...decision }, name: "Sam Lee", token: TOKEN });
const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

test("the paywall email is about what stopped them", () => {
  for (const [ref, topic, says] of [
    ["Company search", "search", /search/],
    ["Company report", "reports", /report/],
    ["Market intelligence", "markets", /market/],
    ["Industry intelligence", "markets", /market/],
    ["Prospect lists", "lists", /list/],
    ["Watchlists", "watchlists", /watchlist/],
    ["Something new", "general", /features/],
  ]) {
    const d = next({ events: [ev("paywall_view", ref), ev("paywall_view", ref, 2 * HOUR)] });
    assert.equal(d.template, "paywall_followup");
    assert.equal(d.topic, topic, ref);
    const { subject, html } = render(d);
    assert.match(subject, says);
    if (topic !== "reports") assert.doesNotMatch(subject, /report/);
    assert.match(html, /Hi Sam,/);
  }
});

test("the most frequent wall wins, the latest breaks a tie, and old ones don't count", () => {
  const since = NOW - 14 * DAY;
  assert.equal(wallTopic([ev("paywall_view", "Watchlists"), ev("paywall_view", "Company search", 2 * HOUR), ev("search_capped", null, 3 * HOUR)], since), "search");
  assert.equal(wallTopic([ev("paywall_view", "Watchlists"), ev("paywall_view", "Company search", 2 * HOUR)], since), "watchlists");
  assert.equal(wallTopic([ev("gated_action", "export_market"), ev("paywall_view", "Company search", 20 * DAY)], since), "export");
  assert.equal(wallTopic([ev("pricing_view")], since), "general");
});

test("alerts are sold as Team, and nobody is quoted a plan without a price", () => {
  const alerts = next({ events: [ev("paywall_view", "Alerts"), ev("paywall_view", "Alerts", 2 * HOUR)] });
  assert.equal(alerts.plan, "team");
  assert.match(render(alerts).html, /£129\/month/);
  const ent = next({ events: [ev("paywall_view", "Watchlists"), ev("plan_select", null, 2 * HOUR, { plan: "enterprise" }), ev("paywall_view", "Watchlists", 3 * HOUR)] });
  assert.equal(ent.plan, "analyst");
});

test("the second checkout email only mentions yearly billing to people who chose it", () => {
  const after = (billing) =>
    next({ events: [ev("checkout_started", "cs_1", 5 * DAY, { plan: "analyst", billing })], emails: [{ template: "checkout_recovery", ref: "cs_1", at: NOW - 4 * DAY }] });
  assert.match(render(after("annual")).html, /for a year up front/);
  assert.doesNotMatch(render(after("monthly")).html, /year/);
});

test("customers, teammates, people who unsubscribed and people emailed yesterday get nothing", () => {
  const events = [ev("paywall_view", "Watchlists"), ev("paywall_view", "Watchlists", 2 * HOUR)];
  assert.ok(next({ events }));
  for (const over of [{ paid: true }, { comped: true }, { optOut: true }, { email: "" }, { emails: [{ template: "activation", ref: "", at: NOW - DAY }] }]) assert.equal(next({ events, ...over }), null);
});

const ALL = [
  { template: "checkout_recovery" }, { template: "checkout_recovery", plan: "team", billing: "annual" },
  { template: "checkout_recovery_2" }, { template: "checkout_recovery_2", wasAnnual: true }, { template: "activation" },
  ...["search", "reports", "markets", "lists", "watchlists", "saved_markets", "export", "general"].map((topic) => ({ template: "paywall_followup", topic })),
  { template: "paywall_followup", topic: "alerts", plan: "team" },
];

test("every email is complete: no gaps, a way out, one name, a real price", () => {
  for (const d of ALL) {
    const { subject, html } = render(d);
    const label = `${d.template} ${d.topic ?? ""}`;
    assert.ok(subject.length > 10 && subject.length < 60, label);
    assert.doesNotMatch(subject + html, /undefined|null|NaN|Everything in|\[object/, label);
    assert.match(html, new RegExp(`/api/growth/unsubscribe\\?token=${TOKEN}`), label);
    assert.match(words(html), /£(39\/month|129\/month|1,236\/year)/, label);
    assert.doesNotMatch(words(html), /—/, label);
  }
});

test("the limits quoted are the plan's own", () => {
  const analyst = PLANS.find((p) => p.id === "analyst");
  assert.ok(analyst.features.includes("1 watchlist · 50 companies"));
  assert.match(render({ template: "paywall_followup", topic: "watchlists" }).html, /up to 50 companies/);
  assert.match(render({ template: "paywall_followup", topic: "saved_markets" }).html, new RegExp(`up to ${analyst.caps.dailyMarkets} markets`));
});

const engine = async (tables, { fail, accept = true } = {}) => {
  const db = fakeDb(tables, { fail });
  const from = db.from;
  db.from = (n) => Object.assign(from(n), { gte() { return this; }, not() { return this; } });
  const sent = [];
  const stub = { sendProductEmail: async (kind, to, subject, html, opts) => (sent.push({ kind, to, subject, html, opts }), { ok: accept, detail: "" }) };
  const m = await load("lib/growth/engine.ts", { "lib/supabase/server": { getSupabaseAdmin: () => db }, "lib/send-email": stub });
  return { run: () => m.runAutopilot({ trigger: "test", now: NOW }), sent };
};
const iso = (ago) => new Date(NOW - ago).toISOString();
const world = (mode, emails = []) => ({
  growth_settings: [{ id: 1, mode }],
  profiles: ["a", "b"].map((id) => ({ id, email: `${id}@example.com`, full_name: null, created_at: iso(10 * DAY), marketing_opt_out: false, email_choice_at: iso(10 * DAY), growth_token: TOKEN })),
  growth_events: ["a", "b"].flatMap((id) => [1, 2].map((h) => ({ user_id: id, event: "paywall_view", ref: "Company search", plan: null, billing: null, meta: null, created_at: iso(h * HOUR) }))),
  growth_emails: emails,
});
const toCustomers = (sent) => sent.filter((m) => typeof m.to === "string");

test("practice mode sends no customer anything", async () => {
  const { run, sent } = await engine(world("dry_run"));
  assert.equal((await run()).dryRun, 2);
  assert.equal(toCustomers(sent).length, 0);
});

test("live emails can be replied to and unsubscribed from in the mail app", async () => {
  const t = world("live");
  const { run, sent } = await engine(t);
  assert.equal((await run()).sent, 2);
  const [m] = toCustomers(sent);
  assert.equal(m.opts.replyTo, "support@companiesiq.co.uk");
  assert.match(m.opts.headers["List-Unsubscribe"], new RegExp(`^<https://.+token=${TOKEN}>$`));
  assert.equal(m.opts.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal((await run()).sent, 0, "the next run doesn't repeat them");
});

test("an email repeated after a month is dated again, so it isn't sent daily from then on", async () => {
  const old = ["a", "b"].map((id) => ({ user_id: id, template: "paywall_followup", ref: "", status: "sent", created_at: iso(31 * DAY) }));
  const { run } = await engine(world("live", old));
  assert.equal((await run()).sent, 2);
  assert.equal((await run()).sent, 0);
});

test("only people offered the choice at sign-up, who didn't refuse, are emailed", async () => {
  const hits = { events: [ev("paywall_view", "Company search"), ev("paywall_view", "Company search", 2 * HOUR)] };
  assert.ok(next(hits));
  assert.equal(next({ ...hits, offeredChoice: false }), null);
  assert.equal(next({ ...hits, optOut: true }), null);
  assert.equal(next({ offeredChoice: false, events: [ev("checkout_started", "cs_1", 2 * HOUR)] }), null);
  const t = world("live");
  t.profiles[0].email_choice_at = null;
  t.profiles[1].marketing_opt_out = true;
  const { run, sent } = await engine(t);
  assert.equal((await run()).sent, 0);
  assert.equal(toCustomers(sent).length, 0);
});

test("the sign-up choice: a refusal always counts, silence only for a new account, and nothing turns emails back on", async () => {
  const choose = async (body, { ago = HOUR / 2, out = false, user = true, opts } = {}) => {
    const t = { profiles: [{ id: "a", marketing_opt_out: out }, { id: "b", marketing_opt_out: false }] };
    const { POST } = await load("app/api/growth/email-choice/route.ts", {
      "lib/supabase/server": { getSupabaseAdmin: () => fakeDb(t, opts), getCurrentUser: async () => (user ? { id: "a", created_at: new Date(Date.now() - ago).toISOString() } : null) },
    });
    const res = await POST(new NextRequest("https://x.test/api/growth/email-choice", { method: "POST", body: JSON.stringify(body) }));
    const [a, b] = t.profiles;
    assert.deepEqual(b, { id: "b", marketing_opt_out: false }, "nobody else changes");
    return [res.status, a.marketing_opt_out, !!a.email_choice_at];
  };
  assert.deepEqual(await choose({ refuse: false }), [204, false, true]);
  assert.deepEqual(await choose({ refuse: true }), [204, true, true]);
  assert.deepEqual(await choose({ refuse: false }, { ago: 5 * DAY }), [204, false, false]);
  assert.deepEqual(await choose({ refuse: true }, { ago: 5 * DAY }), [204, true, false]);
  assert.deepEqual(await choose({ refuse: false }, { out: true }), [204, true, true]);
  assert.deepEqual(await choose({}), [400, false, false]);
  assert.deepEqual(await choose({ refuse: true }, { user: false }), [401, false, false]);
  const quiet = console.error;
  console.error = () => {};
  assert.deepEqual(await choose({ refuse: true }, { opts: { fail: new Set(["profiles.update"]) } }), [500, false, false]);
  console.error = quiet;
});

test("the run stops if a sent email can't be recorded", async () => {
  const { run, sent } = await engine(world("live"), { fail: new Set(["growth_emails.upsert"]) });
  await assert.rejects(run(), /not recorded/);
  assert.equal(toCustomers(sent).length, 1);
});

test("opening the unsubscribe link changes nothing; confirming does", async () => {
  const t = { profiles: [{ id: "a", growth_token: TOKEN, marketing_opt_out: false }, { id: "b", growth_token: "other", marketing_opt_out: false }] };
  const { GET, POST } = await load("app/api/growth/unsubscribe/route.ts", { "lib/supabase/server": { getSupabaseAdmin: () => fakeDb(t) } });
  const req = (token) => new NextRequest(`https://x.test/api/growth/unsubscribe?token=${encodeURIComponent(token)}`, { method: "POST" });
  const asked = await GET(req(TOKEN));
  assert.equal(asked.status, 200);
  assert.match(await asked.text(), /<form method="post"/);
  assert.equal(t.profiles[0].marketing_opt_out, false);
  assert.equal((await POST(req(TOKEN))).status, 200);
  assert.deepEqual(t.profiles.map((p) => p.marketing_opt_out), [true, false]);
  for (const bad of ["", "nope", '"><script>', "99999999-2222-4333-8444-555555555555"]) assert.equal((await POST(req(bad))).status, 400);
  const down = await load("app/api/growth/unsubscribe/route.ts", { "lib/supabase/server": { getSupabaseAdmin: () => null } });
  assert.equal((await down.POST(req(TOKEN))).status, 500);
});

test("the plan chosen in an email survives having to sign in", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://db.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "anon";
  const { middleware } = await load("middleware.ts", { "@supabase/ssr": { createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) } });
  const res = await middleware(new NextRequest("https://x.test/app/upgrade?plan=analyst&interval=annual"));
  const to = new URL(res.headers.get("location"));
  assert.equal(to.pathname, "/sign-in");
  assert.deepEqual([...to.searchParams], [["next", "/app/upgrade?plan=analyst&interval=annual"]]);
});
