// What paying customers depend on: alerts, digests, watchlist changes, billing
// and the API. Runs the real code against fakes.   npm run test:subscribers
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const realFetch = globalThis.fetch;
const realError = console.error;
let mail, pushes, register, mailStatus, pushStatus;

/** Fakes for the three services the jobs call. */
beforeEach(() => {
  mail = [];
  pushes = [];
  mailStatus = 200;
  pushStatus = 200;
  register = () => ({ hits: 0, items: [] });
  console.error = () => {}; // failures below are deliberate
  Object.assign(process.env, {
    CRON_SECRET: "s", RESEND_API_KEY: "k", ALERTS_FROM_EMAIL: "a@example.com", COMPANIES_HOUSE_API_KEY: "ch",
    STRIPE_SECRET_KEY: "sk", STRIPE_WEBHOOK_SECRET: "wh", STRIPE_PRICE_ANALYST_MONTHLY: "p_analyst", STRIPE_PRICE_TEAM_MONTHLY: "p_team",
  });
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.host === "api.resend.com") {
      mail.push(JSON.parse(init.body));
      return Response.json(mailStatus === 200 ? { id: "1" } : { message: "API key is invalid for me@example.com" }, { status: mailStatus });
    }
    if (u.host === "api.company-information.service.gov.uk") {
      const body = register(u, init);
      return body === 404 ? new Response("{}", { status: 404 }) : Response.json(body);
    }
    pushes.push({ url: String(url), body: JSON.parse(init.body), redirect: init.redirect });
    return new Response("", { status: pushStatus });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

const company = (i, over = {}) => ({
  company_number: String(10_000_000 + i), company_name: `CO ${i} LTD`, company_status: "active", date_of_creation: day(1),
  sic_codes: ["62012"], registered_office_address: { postal_code: "SW1A 1AA", locality: "London" }, ...over,
});
const { NextRequest } = await import("next/server.js");
const req = (path, init = {}) => new NextRequest(`https://x.test${path}`, { headers: { authorization: "Bearer s" }, ...init });
const supabase = (db, user = null) => ({
  getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true,
});

// ---- paid alerts ------------------------------------------------------------
const TEAM = { user_id: "team", plan: "team", status: "active" };
const alert = (over = {}) => ({
  id: "a1", user_id: "team", name: "Tech in London", sector: "Technology", region: "London", status: ["active"], channel: "email", destination: "me@example.com", active: true, ...over,
});
const runAlerts = async (db) => {
  const { GET } = await load("app/api/alerts/run/route.ts", { "lib/supabase/server": supabase(db) });
  const res = await GET(req("/api/alerts/run"));
  return { status: res.status, body: await res.json() };
};

test("alerts: each rule asks the register its own question, and each company is sent once", async () => {
  const asked = [];
  register = (u) => (asked.push(u.searchParams), { hits: 2, items: [company(1), company(2)] });
  const db = { alerts: [alert()], subscriptions: [TEAM] };
  const first = await runAlerts(fakeDb(db));
  assert.equal(first.status, 200);
  assert.equal(asked[0].get("location"), "London");
  assert.ok(asked[0].getAll("sic_codes").includes("62012"));
  assert.equal(mail.length, 1);
  assert.match(mail[0].html, /Co 1 Ltd/i);
  assert.equal(db.alert_hits.length, 2);
  await runAlerts(fakeDb(db));
  assert.equal(mail.length, 1, "nothing new, so no second email");
});

test("alerts: a busy rule is read past the first page", async () => {
  register = (u) => {
    const start = Number(u.searchParams.get("start_index") ?? 0);
    return { hits: 1500, items: Array.from({ length: Math.min(1000, 1500 - start) }, (_, i) => company(start + i)) };
  };
  const db = { alerts: [alert()], subscriptions: [TEAM] };
  await runAlerts(fakeDb(db));
  assert.equal(db.alert_hits.length, 1500);
  assert.match(mail[0].html, /1,500 new companies/);
  assert.equal(mail[0].html.split("/company/").length - 1, 3, "names a few, not all 1,500");
  assert.match(mail[0].html, /href="[^"]*\/app\/companies\?sector=Technology&amp;region=London&amp;inc=30d&amp;utm_source=alerts/);
});

test("alerts: a rejected email is not recorded, shows as a failed run, and is retried", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  const db = { alerts: [alert()], subscriptions: [TEAM] };
  mailStatus = 401;
  assert.equal((await runAlerts(fakeDb(db))).status, 502);
  assert.equal((db.alert_hits ?? []).length, 0);
  mailStatus = 200;
  assert.equal((await runAlerts(fakeDb(db))).status, 200);
  assert.equal(db.alert_hits.length, 1);
});

test("alerts: missing email settings are a failure, not a quiet success", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  delete process.env.RESEND_API_KEY;
  assert.equal((await runAlerts(fakeDb({ alerts: [alert()], subscriptions: [TEAM] }))).status, 502);
});

test("alerts: nothing runs for an account whose plan has no alerts", async () => {
  let asked = 0;
  register = () => (asked++, { hits: 1, items: [company(1)] });
  const subscriptions = [{ user_id: "team", plan: "team", status: "canceled" }, { user_id: "b", plan: "analyst", status: "active" }];
  const r = await runAlerts(fakeDb({ alerts: [alert(), alert({ id: "a2", user_id: "b" }), alert({ id: "a3", user_id: "none" })], subscriptions }));
  assert.equal(r.status, 200);
  assert.equal(asked + mail.length, 0);
});

test("alerts: unreadable delivery history never causes a re-send", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  const r = await runAlerts(fakeDb({ alerts: [alert()], subscriptions: [TEAM] }, { fail: new Set(["alert_hits.select"]) }));
  assert.equal(r.status, 502);
  assert.equal(mail.length, 0);
});

test("alerts: a 'dissolved' rule looks for dissolutions; a webhook never follows redirects", async () => {
  let asked;
  register = (u) => ((asked = u.searchParams), { hits: 1, items: [company(1, { company_status: "dissolved", date_of_creation: "2001-01-01" })] });
  const rule = alert({ status: ["dissolved"], region: null, sector: null, channel: "webhook", destination: "https://hooks.example.com/x" });
  const db = { alerts: [rule], subscriptions: [TEAM] };
  assert.equal((await runAlerts(fakeDb(db))).status, 200);
  assert.ok(asked.get("dissolved_from") && !asked.get("incorporated_from"));
  assert.equal(pushes[0].body.count, 1);
  assert.equal(pushes[0].redirect, "manual");
  assert.equal(db.alert_hits.length, 1);
});

const A1 = "aaaaaaaa-2222-4333-8444-555555555555";
const A2 = "bbbbbbbb-2222-4333-8444-555555555555";
const STOP = "https://www.companiesiq.co.uk/api/alerts/stop?id=";

test("alerts: every alert in an email can be stopped from it", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  await runAlerts(fakeDb({ alerts: [alert({ id: A1 }), alert({ id: A2, name: "Other" })], subscriptions: [TEAM] }));
  assert.equal(mail.length, 1);
  for (const id of [A1, A2]) assert.ok(mail[0].html.includes(`href="${STOP}${id}"`));
  assert.equal(mail[0].headers["List-Unsubscribe"], `<${STOP}${A1},${A2}>`, "the mail app's button stops the whole email");
  const { stopHeaders } = await load("lib/alerts.ts");
  assert.equal(stopHeaders("https://x.test", Array(21).fill(A1)), undefined, "never offers a button that would stop only some");
});

test("alerts: opening the stop link changes nothing; confirming stops that alert only", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  const db = { alerts: [alert({ id: A1 }), alert({ id: A2, channel: "webhook", destination: "https://hooks.example.com/x" })], subscriptions: [TEAM] };
  const route = (admin) => load("app/api/alerts/stop/route.ts", { "lib/supabase/server": supabase(admin) });
  const { GET, POST } = await route(fakeDb(db));
  const link = (id, method) => new NextRequest(`https://x.test/api/alerts/stop?id=${encodeURIComponent(id)}`, { method });
  const asked = await GET(link(A1, "GET"));
  assert.equal(asked.status, 200);
  assert.match(await asked.text(), /<form method="post"/);
  assert.equal(db.alerts[0].active, true);
  for (const bad of ["", "nope", '"><script>', `${A1},x`, `${A1},`, Array(21).fill(A1).join(",")]) {
    assert.equal((await GET(link(bad, "GET"))).status, 400, bad);
    assert.equal((await POST(link(bad, "POST"))).status, 400, bad);
  }
  assert.equal((await POST(link("cccccccc-2222-4333-8444-555555555555", "POST"))).status, 404);
  assert.equal((await POST(link(A2, "POST"))).status, 404, "a webhook alert has no email to stop");
  for (const admin of [null, fakeDb(db, { fail: new Set(["alerts.update"]) })]) assert.equal((await (await route(admin)).POST(link(A1, "POST"))).status, 500);
  assert.deepEqual(db.alerts.map((a) => a.active), [true, true]);
  assert.equal((await POST(link(A1, "POST"))).status, 200);
  assert.deepEqual(db.alerts.map((a) => a.active), [false, true]);
  await runAlerts(fakeDb(db));
  assert.equal(mail.length, 0);
});

test("alerts: the endpoint refuses callers without the cron secret", async () => {
  const { GET } = await load("app/api/alerts/run/route.ts", { "lib/supabase/server": supabase(fakeDb({})) });
  assert.equal((await GET(new NextRequest("https://x.test/api/alerts/run"))).status, 401);
});

test("alert input: undeliverable or impossible rules are refused", async () => {
  const { parseAlertInput, isSafeWebhookUrl } = await load("lib/alerts.ts");
  const base = { name: "x", channel: "email", destination: "a@b.co" };
  assert.equal(parseAlertInput(base).ok, true);
  for (const bad of [null, { ...base, destination: "" }, { ...base, channel: "sms" }, { ...base, sic: "abc" }, { ...base, channel: "webhook", destination: "http://x.com" }])
    assert.equal(parseAlertInput(bad).ok, false, JSON.stringify(bad));
  for (const bad of ["https://localhost/x", "https://10.0.0.1/", "https://169.254.169.254/", "https://[::1]/", "https://172.20.0.1/", "https://a.internal/", "https://2130706433/"])
    assert.equal(isSafeWebhookUrl(bad), false, bad);
  assert.equal(isSafeWebhookUrl("https://fcbarcelona.com/hook"), true);
  assert.equal(isSafeWebhookUrl("https://hooks.slack.com/services/x"), true);
});

// ---- free weekly digest -------------------------------------------------------
const subscriber = (over = {}) => ({ id: "s1", email: "me@example.com", sector: "", region: "", token: "t", status: "active", last_sent_at: null, ...over });

test("free digest: real total, newest first, and a failed send is reported", async () => {
  register = () => ({ hits: 15_224, items: [company(1, { date_of_creation: day(7) }), company(2, { date_of_creation: day(1) })] });
  const db = { alert_subscribers: [subscriber()] };
  const { GET } = await load("app/api/free-alerts/run/route.ts", { "lib/supabase/server": supabase(fakeDb(db)) });
  mailStatus = 400;
  const bad = await GET(req("/x"));
  assert.equal(bad.status, 502);
  assert.equal((await bad.json()).failed, 1);
  assert.equal(db.alert_subscribers[0].last_sent_at, null);
  mailStatus = 200;
  assert.equal((await GET(req("/x"))).status, 200);
  assert.equal(mail[1].subject, "15,224 new companies across the UK this week");
  assert.ok(mail[1].html.indexOf("Co 2") < mail[1].html.indexOf("Co 1"));
  assert.ok(db.alert_subscribers[0].last_sent_at);
  await GET(req("/x"));
  assert.equal(mail.length, 2, "a re-run in the same week does not repeat the email");
});

const SUB_TOKEN = "11111111-2222-4333-8444-555555555555";
const unsubLink = `https://www.companiesiq.co.uk/api/free-alerts/unsubscribe?token=${SUB_TOKEN}`;

test("free alert: the welcome and weekly emails both offer a way out", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  const db = { alert_subscribers: [subscriber({ token: SUB_TOKEN, status: "unsubscribed" })] };
  const { subscribeFreeAlert, runFreeAlertDigest } = await load("lib/free-alerts.ts", { "lib/supabase/server": supabase(fakeDb(db)) });
  assert.deepEqual(await subscribeFreeAlert({ email: "me@example.com" }), { ok: true });
  assert.equal((await runFreeAlertDigest()).sent, 1);
  assert.equal(mail.length, 2);
  for (const m of mail) {
    assert.ok(m.html.includes(`href="${unsubLink}"`), m.subject);
    assert.deepEqual(m.headers, { "List-Unsubscribe": `<${unsubLink}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  }
});

test("free alert: signing up again and again does not email the same person again and again", async () => {
  const db = { alert_subscribers: [subscriber({ created_at: day(30) })] };
  const start = async (opts) => (await load("lib/free-alerts.ts", { "lib/supabase/server": supabase(fakeDb(db, opts)) })).subscribeFreeAlert;
  const subscribe = await start();
  assert.equal((await subscribe({ email: "ME@example.com" })).ok, true);
  assert.equal(mail.length, 0, "already subscribed");
  for (const region of ["London", "Wales", "Scotland", "North West"]) {
    assert.equal((await subscribe({ email: "me@example.com", region })).ok, true);
    db.alert_subscribers.at(-1).created_at ??= new Date().toISOString(); // the database's default
  }
  assert.equal(mail.length, 1, "one welcome a day, however many markets");
  assert.equal((await subscribe({ email: "me@example.com", region: "East Midlands" })).ok, false, "five weekly emails at most");
  assert.equal(db.alert_subscribers.length, 5);
  assert.equal((await subscribe({ email: "other@example.com" })).ok, true);
  assert.equal(mail.length, 2, "other people are unaffected");
  const unreadable = await start({ fail: new Set(["alert_subscribers.select"]) });
  assert.equal((await unreadable({ email: "third@example.com" })).ok, false);
  assert.equal(mail.length, 2);
});

test("free alert: coming back after unsubscribing gets a welcome", async () => {
  const db = { alert_subscribers: [subscriber({ created_at: day(30), status: "unsubscribed" })] };
  const { subscribeFreeAlert } = await load("lib/free-alerts.ts", { "lib/supabase/server": supabase(fakeDb(db)) });
  await subscribeFreeAlert({ email: "me@example.com" });
  assert.equal(db.alert_subscribers[0].status, "active");
  assert.equal(mail.length, 1);
});

test("growth report: one confirmation per company a day, three per address, and none if it wasn't saved", async () => {
  const db = { leads: [] };
  const start = async (opts) => (await load("lib/leads.ts", { "lib/supabase/server": supabase(fakeDb(db, opts)) })).createLead;
  const create = await start();
  const ask = async (companyNumber, email = "me@example.com", fn = create) => {
    const r = await fn({ companyNumber, email }, "https://x.test");
    if (r.stored) db.leads.at(-1).created_at = new Date().toISOString();
    return r;
  };
  assert.equal((await ask("1")).emailed, true);
  const again = await ask("1", "ME@example.com");
  assert.deepEqual([again.ok, again.stored, again.emailed], [true, true, false], "still saved as a lead");
  assert.equal((await ask("2")).emailed, true);
  assert.equal((await ask("3")).emailed, false);
  assert.equal((await ask("3", "other@example.com")).emailed, true);
  db.leads.forEach((l) => (l.created_at = day(2)));
  assert.equal((await ask("1")).emailed, true, "allowed again the next day");
  for (const op of ["leads.select", "leads.insert"]) assert.equal((await ask("9", "new@example.com", await start({ fail: new Set([op]) }))).emailed, false, op);
  assert.equal(mail.length, 4);
});

test("free alert: opening the unsubscribe link changes nothing; confirming does", async () => {
  const db = { alert_subscribers: [subscriber({ token: SUB_TOKEN }), subscriber({ id: "s2", token: "other" })] };
  const route = (admin) => load("app/api/free-alerts/unsubscribe/route.ts", { "lib/supabase/server": supabase(admin) });
  const { GET, POST } = await route(fakeDb(db));
  const link = (token, method) => new NextRequest(`https://x.test/api/free-alerts/unsubscribe?token=${encodeURIComponent(token)}`, { method });
  const asked = await GET(link(SUB_TOKEN, "GET"));
  assert.equal(asked.status, 200);
  assert.match(await asked.text(), /<form method="post"/);
  assert.equal(db.alert_subscribers[0].status, "active");
  assert.equal((await POST(link(SUB_TOKEN, "POST"))).status, 200);
  assert.deepEqual(db.alert_subscribers.map((s) => s.status), ["unsubscribed", "active"]);
  assert.equal((await POST(link(SUB_TOKEN, "POST"))).status, 200, "pressing it twice is fine");
  for (const bad of ["", "nope", '"><script>', "99999999-2222-4333-8444-555555555555"]) assert.equal((await POST(link(bad, "POST"))).status, 400);
  assert.equal((await GET(link('"><script>', "GET"))).status, 400);
  for (const admin of [null, fakeDb(db, { fail: new Set(["alert_subscribers.update"]) })]) assert.equal((await (await route(admin)).POST(link(SUB_TOKEN, "POST"))).status, 500);
});

// ---- watchlist changes --------------------------------------------------------
const filing = (id, ago, description = "appoint-person-director-company") => ({ transaction_id: id, date: day(ago), type: "AP01", category: "officers", description });

test("watchlist: emails new filings once, ignores history from before the company was watched", async () => {
  let items = [filing("f2", 0), filing("f1", 400)];
  let init;
  register = (_u, i) => ((init = i), { items });
  const db = {
    watchlists: [{ id: "w", user_id: "team" }, { id: "w2", user_id: "free" }],
    watchlist_companies: [{ watchlist_id: "w", company_number: "1", added_at: new Date().toISOString() }, { watchlist_id: "w2", company_number: "2", added_at: day(30) }],
    subscriptions: [TEAM], watchlist_checks: [], companies: [{ number: "1", name: "Acme Ltd" }],
  };
  const { runWatchMonitor } = await load("lib/watch-monitor.ts", { "lib/supabase/server": supabase(fakeDb(db)) });
  mailStatus = 500;
  assert.equal((await runWatchMonitor()).failed, 1);
  assert.equal(db.watchlist_checks.length, 0, "not marked as seen until the email is accepted");
  mailStatus = 200;
  const run = await runWatchMonitor();
  assert.deepEqual([run.watched, run.checked, run.changed, run.sent, run.failed], [1, 1, 1, 1, 0]);
  assert.equal(mail[1].to, "team@example.com");
  assert.match(mail[1].subject, /^Acme Ltd: director appointed$/);
  assert.equal(mail[1].html.split("Director appointed</strong>").length - 1, 1, "only the filing made since it was watched");
  assert.equal(init.next.revalidate, 0, "read live, not from the shared cache");
  await runWatchMonitor();
  assert.equal(mail.length, 2);
  items = [filing("f3", 0, "create-charge"), ...items];
  await runWatchMonitor();
  assert.equal(mail.length, 3);
});

test("watchlist: an old filing that moves into view is not announced", async () => {
  const { newFilings } = await load("lib/watch-changes.ts");
  const last = { checkedAt: new Date().toISOString(), seen: ["a"] };
  const f = (id, ago) => ({ id, date: day(ago), type: "X", label: "x" });
  assert.deepEqual(newFilings([f("a", 1), f("late", 5), f("old", 300)], day(900), last).map((x) => x.id), ["late"]);
});

test("watchlist: without its table the job fails loudly and emails nobody", async () => {
  const db = fakeDb({ watchlists: [], watchlist_companies: [] }, { fail: new Set(["watchlist_checks.select"]) });
  const { GET } = await load("app/api/cron/watchlist/route.ts", { "lib/supabase/server": supabase(db) });
  assert.equal((await GET(req("/x"))).status, 502);
  assert.equal(mail.length, 0);
});

// ---- billing --------------------------------------------------------------------
const sub = (id, status, price = "p_analyst") => ({
  id, status, customer: "cus", metadata: { user_id: "u" }, cancel_at_period_end: false, items: { data: [{ id: `it_${id}`, quantity: 1, price: { id: price }, current_period_end: 1_900_000_000 }] },
});
function fakeStripe({ subs = [], event = null, portalError = false } = {}) {
  const calls = { checkout: [], portal: [] };
  class Stripe {
    webhooks = { constructEvent: () => event };
    subscriptions = { list: async () => ({ data: subs }), retrieve: async (id) => { const s = subs.find((x) => x.id === id); if (!s) throw new Error("none"); return s; } };
    checkout = { sessions: { create: async (a) => (calls.checkout.push(a), { id: "cs", url: "https://pay", amount_total: 3900 }) } };
    billingPortal = { sessions: { create: async (a) => { if (portalError) throw new Error("not enabled"); calls.portal.push(a); return { url: "https://portal" }; } } };
  }
  return { mod: { default: Stripe }, calls };
}
const billing = (db, stripe) => ({
  "lib/supabase/server": supabase(db, { id: "u", email: "u@example.com" }), stripe: stripe.mod,
  "lib/growth/events": { recordGrowthEvent: async () => {} }, "lib/leads": { markPurchased: async () => {}, recordFunnelEvent: async () => {} },
  "lib/profile": { setProfileNameIfEmpty: async () => {} }, "lib/ga-mp": { sendGa4Purchase: async () => {}, isGaServerPurchaseEnabled: () => false },
});
const subscribe = async (db, stripe, plan = "team") => {
  const { POST } = await load("app/api/subscribe/route.ts", billing(db, stripe));
  const res = await POST(req("/api/subscribe", { method: "POST", body: JSON.stringify({ plan, interval: "monthly" }) }));
  return { status: res.status, body: await res.json() };
};
const ROW = { user_id: "u", plan: "analyst", status: "active", stripe_customer_id: "cus", stripe_subscription_id: "s1" };

test("billing: upgrading changes the subscription instead of starting a second", async () => {
  const stripe = fakeStripe({ subs: [sub("s1", "active")] });
  const r = await subscribe(fakeDb({ subscriptions: [{ ...ROW }] }), stripe);
  assert.equal(r.body.planChange, true);
  assert.equal(stripe.calls.checkout.length, 0);
  assert.deepEqual(stripe.calls.portal[0].flow_data.subscription_update_confirm, { subscription: "s1", items: [{ id: "it_s1", price: "p_team", quantity: 1 }] });
});

test("billing: no second subscription when the same plan, the portal, or our own read fails", async () => {
  const same = fakeStripe({ subs: [sub("s1", "active")] });
  assert.equal((await subscribe(fakeDb({ subscriptions: [{ ...ROW }] }), same, "analyst")).status, 409);
  const noPortal = fakeStripe({ subs: [sub("s1", "active")], portalError: true });
  assert.equal((await subscribe(fakeDb({ subscriptions: [{ ...ROW }] }), noPortal)).status, 502);
  const noRead = fakeStripe();
  assert.equal((await subscribe(fakeDb({}, { fail: new Set(["subscriptions.select"]) }), noRead)).status, 502);
  assert.equal(same.calls.checkout.length + noPortal.calls.checkout.length + noRead.calls.checkout.length, 0);
});

test("billing: new and returning customers still reach checkout", async () => {
  const fresh = fakeStripe();
  assert.equal((await subscribe(fakeDb({}), fresh)).body.url, "https://pay");
  const back = fakeStripe({ subs: [sub("s1", "canceled")] });
  assert.equal((await subscribe(fakeDb({ subscriptions: [{ ...ROW, status: "canceled" }] }), back)).body.url, "https://pay");
  assert.equal(back.calls.checkout[0].customer, "cus");
});

const webhook = async (db, stripe) => {
  const { POST } = await load("app/api/webhooks/stripe/route.ts", billing(db, stripe));
  return (await POST(req("/api/webhooks/stripe", { method: "POST", body: "{}" }))).status;
};

test("billing: a failed save answers 500, so Stripe retries the payment event", async () => {
  const event = { id: "e", type: "checkout.session.completed", data: { object: { id: "cs", mode: "subscription", client_reference_id: "u", metadata: { plan: "analyst" }, customer: "cus", subscription: "s1" } } };
  const stripe = fakeStripe({ subs: [sub("s1", "active")], event });
  assert.equal(await webhook(fakeDb({}, { fail: new Set(["subscriptions.upsert"]) }), stripe), 500);
  const db = {};
  assert.equal(await webhook(fakeDb(db), stripe), 200);
  assert.equal(db.subscriptions[0].status, "active");
});

test("billing: an old subscription ending never removes access from the new one", async () => {
  const old = sub("s0", "canceled");
  const event = { id: "e", type: "customer.subscription.deleted", data: { object: old } };
  const db = { subscriptions: [{ ...ROW }] };
  assert.equal(await webhook(fakeDb(db), fakeStripe({ subs: [old], event })), 200);
  assert.deepEqual([db.subscriptions[0].status, db.subscriptions[0].stripe_subscription_id], ["active", "s1"]);
});

test("billing: the current subscription's upgrade and cancellation both apply", async () => {
  const db = { subscriptions: [{ ...ROW }] };
  const up = sub("s1", "active", "p_team");
  await webhook(fakeDb(db), fakeStripe({ subs: [up], event: { id: "e", type: "customer.subscription.updated", data: { object: up } } }));
  assert.equal(db.subscriptions[0].plan, "team");
  const gone = sub("s1", "canceled", "p_team");
  await webhook(fakeDb(db), fakeStripe({ subs: [gone], event: { id: "e", type: "customer.subscription.deleted", data: { object: gone } } }));
  assert.equal(db.subscriptions[0].status, "canceled");
});

// ---- public API -------------------------------------------------------------------
test("API: sector search uses real totals, size is honoured, usage is recorded, reset is next month", async () => {
  const { createHash } = await import("node:crypto");
  const db = { api_keys: [{ id: "k", user_id: "team", key_hash: createHash("sha256").update("ciq_live_x").digest("hex") }], subscriptions: [TEAM] };
  const { GET } = await load("app/api/v1/search/route.ts", { "lib/supabase/server": supabase(fakeDb(db)) });
  const call = (qs) => GET(new Request(`https://x.test/api/v1/search?${qs}`, { headers: { "x-api-key": "ciq_live_x" } }));
  let asked;
  register = (u) => ((asked = u.searchParams), { hits: 4321, total_results: 4321, items: [company(1)] });
  const res = await call("sector=Technology&size=100");
  assert.equal((await res.json()).total, 4321);
  assert.ok(asked.getAll("sic_codes").length > 1);
  await call("q=acme&size=100");
  assert.equal(asked.get("items_per_page"), "100");
  assert.ok(db.api_keys[0].last_used_at);
  const reset = res.headers.get("x-ratelimit-reset");
  assert.ok(reset > new Date().toISOString().slice(0, 10) && reset.endsWith("-01"), reset);
});
