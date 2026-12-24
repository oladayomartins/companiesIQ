// The daily saved-market emails: who gets them, what is in them, and that a
// company is sent once. Runs the real code against fakes.   npm run test:subscribers
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const { NextRequest } = await import("next/server.js");
const realFetch = globalThis.fetch;
const real = { error: console.error, warn: console.warn };
const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
let mail, asked, register, mailStatus;

beforeEach(() => {
  mail = [];
  asked = [];
  mailStatus = 200;
  register = () => [];
  console.error = console.warn = () => {}; // failures below are deliberate
  Object.assign(process.env, { CRON_SECRET: "s", RESEND_API_KEY: "k", ALERTS_FROM_EMAIL: "a@example.com", COMPANIES_HOUSE_API_KEY: "ch" });
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.host === "api.resend.com") {
      mail.push(JSON.parse(init.body));
      return Response.json({}, { status: mailStatus });
    }
    asked.push(u.searchParams);
    const items = register(u.searchParams);
    if (items === 500) return new Response("{}", { status: 500 });
    return Response.json({ hits: items.length, items });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, real);
});

const company = (i, over = {}) => ({
  company_number: String(10_000_000 + i), company_name: `CO ${i} LTD`, company_status: "active", date_of_creation: day(1), sic_codes: ["41202"],
  registered_office_address: { address_line_1: "1 High Street", postal_code: "LS1 1AA", locality: "Leeds" }, ...over,
});
const LEEDS = { q: "construction companies in Leeds", sector: "Construction", region: "Yorkshire & the Humber", place: "Leeds", status: ["active"] };
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** One saved market with daily emails on. */
const market = (n, user, query = LEEDS, over = {}) => ({
  search: { id: uuid(n), user_id: user, label: `Market ${n}`, query, created_at: day(n) },
  email: { saved_search_id: uuid(n), user_id: user, token: uuid(900 + n), enabled_at: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, checked_at: null, seen: [], ...over },
});
const tables = (markets, plans = { ana: "analyst" }) => ({
  saved_searches: markets.map((m) => m.search), market_emails: markets.map((m) => m.email),
  subscriptions: Object.entries(plans).map(([user_id, plan]) => ({ user_id, plan, status: "active" })),
});
const stubs = (db, user = null) => ({
  "lib/supabase/server": { getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true },
});
const run = async (db, options) => (await load("lib/market-emails.ts", stubs(fakeDb(db, options)))).runMarketEmails();

test("market emails: asks for that market's last week, and sends each company once", async () => {
  register = () => [company(1), company(2, { date_of_creation: day(3) })];
  const db = tables([market(1, "ana")]);
  assert.deepEqual(await run(db), { markets: 1, checked: 1, waiting: 0, newCompanies: 2, sent: 1, failed: 0 });
  assert.equal(asked[0].get("location"), "Leeds");
  assert.ok(asked[0].getAll("sic_codes").includes("41202"));
  assert.equal(asked[0].get("incorporated_from"), day(7));
  assert.equal(mail[0].to, "ana@example.com");
  assert.equal(mail[0].subject, "Market 1: 2 new companies");
  assert.match(mail[0].html, new RegExp(`stop\\?token=${uuid(901)}`));
  assert.ok(db.market_emails[0].checked_at);

  await run(db);
  assert.equal(mail.length, 1, "nothing new, so no email");
  register = () => [company(1), company(3)];
  await run(db);
  assert.equal(mail[1].subject, "Market 1: 1 new company");
  assert.deepEqual(db.market_emails[0].seen, ["10000001", "10000003"], "numbers past the window are dropped");
});

test("market emails: a rejected email is retried, not lost", async () => {
  register = () => [company(1)];
  const db = tables([market(1, "ana")]);
  mailStatus = 500;
  assert.equal((await run(db)).failed, 1);
  assert.deepEqual([db.market_emails[0].seen, db.market_emails[0].checked_at], [[], null]);
  mailStatus = 200;
  assert.equal((await run(db)).sent, 1);
});

test("market emails: one email per person; the same market is searched once", async () => {
  register = (p) => (p.get("location") === "Leeds" ? [company(1)] : []);
  const typed = { ...LEEDS, q: "Construction firms in leeds" };
  const db = tables([market(1, "ana"), market(2, "ana", { sector: "Technology", region: "London" }), market(3, "ben", typed)], { ana: "analyst", ben: "team" });
  const r = await run(db);
  assert.equal(r.sent, 2);
  assert.equal(asked.filter((p) => p.get("location") === "Leeds").length, 1);
  assert.deepEqual(mail.map((m) => m.to).sort(), ["ana@example.com", "ben@example.com"]);
});

test("market emails: only for current plans, and within the plan's limit", async () => {
  register = () => [company(1)];
  const many = Array.from({ length: 12 }, (_, i) => market(i + 1, "ana"));
  const db = tables([...many, market(20, "free"), market(21, "gone")]);
  db.subscriptions.push({ user_id: "gone", plan: "analyst", status: "canceled" });
  const r = await run(db);
  assert.equal(r.markets, 10);
  assert.equal(mail.length, 1);
  assert.match(mail[0].html, /Market 10</);
  assert.doesNotMatch(mail[0].html, /Market 11</);
});

test("market emails: a failed search is reported and leaves other markets alone", async () => {
  register = (p) => (p.get("location") === "Leeds" ? 500 : [company(1, { registered_office_address: { locality: "London", postal_code: "SW1A 1AA" } })]);
  const db = tables([market(1, "ana"), market(2, "ana", { sector: "Construction", region: "London" })]);
  const r = await run(db);
  assert.deepEqual([r.failed, r.checked, r.sent], [1, 1, 1]);
  assert.equal(db.market_emails[0].checked_at, null);
});

test("market emails: unreadable plans or lists never send or pass as a quiet day", async () => {
  register = () => [company(1)];
  assert.equal((await run(tables([market(1, "ana")]), { fail: new Set(["subscriptions.select"]) })).failed, 1);
  await assert.rejects(run(tables([market(1, "ana")]), { fail: new Set(["market_emails.select"]) }), /market-emails\.sql/);
  await assert.rejects(run(tables([market(1, "ana")]), { fail: new Set(["saved_searches.select"]) }));
  assert.equal(mail.length, 0);
});

test("market emails: names and labels can't inject HTML; long lists are cut and say so", async () => {
  register = () => Array.from({ length: 40 }, (_, i) => company(i, { company_name: "<b>X</b> LTD" }));
  const m = market(1, "ana");
  m.search.label = '<img src=x onerror="1">';
  await run(tables([m]));
  assert.doesNotMatch(mail[0].html, /<img src=x|<b>/i);
  assert.match(mail[0].html, /40 new companies/);
  assert.match(mail[0].html, /3 to start with/);
  assert.equal(mail[0].html.split("/company/").length - 1, 3, "a start, not the whole list");
  assert.match(mail[0].html, /\/app\/companies\?sector=Construction&amp;place=Leeds&amp;inc=30d&amp;utm_source=alerts/, "the button opens the same list in the app");
});

test("market emails: the job refuses callers without the cron secret", async () => {
  const { GET } = await load("app/api/cron/markets/route.ts", stubs(fakeDb({})));
  assert.equal((await GET(new NextRequest("https://x.test/api/cron/markets"))).status, 401);
});

test("saved markets: what can be watched, and where it opens", async () => {
  const { marketParams, marketKey, newestHref } = await load("lib/saved-market.ts");
  for (const no of [null, "x", {}, { q: "monzo" }, { q: "dissolved construction companies in Leeds", sector: "Construction", place: "Leeds", region: "Yorkshire & the Humber" }, { sector: "Made up" }, { sic: "drop table" }])
    assert.equal(marketParams(no), null, JSON.stringify(no));
  const recent = { ...LEEDS, q: "new construction companies in Leeds" };
  assert.equal(marketKey(recent), marketKey(LEEDS), "the recency words are the job's to decide");
  assert.equal(marketParams(recent).get("incorporated"), null);
  assert.deepEqual(marketParams({ q: "Accountancy firms", sic: "69201,69202", place: "Hull" }).getAll("sic"), ["69201", "69202"]);
  assert.match(newestHref(LEEDS), /sector=Construction&place=Leeds&inc=30d/);
});

// ---- the switches ---------------------------------------------------------------
const api = async (db, method, body, user = { id: "ana", email: "ana@example.com" }) => {
  const route = await load("app/api/saved-searches/route.ts", { ...stubs(fakeDb(db), user), "lib/audit": { audit: async () => {} } });
  const res = await route[method](new Request("https://x.test/api/saved-searches", { method, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

test("switch: on, off, and only for your own markets on a paid plan", async () => {
  const db = tables([market(1, "ana"), market(2, "ben")], { ana: "analyst" });
  db.market_emails = [];
  assert.equal((await api(db, "PATCH", { id: uuid(1), daily: true })).status, 200);
  assert.equal((await api(db, "PATCH", { id: uuid(1), daily: true })).status, 200);
  assert.deepEqual(db.market_emails, [{ saved_search_id: uuid(1), user_id: "ana" }]);
  assert.equal((await api(db, "PATCH", { id: uuid(2), daily: true })).status, 404);
  assert.equal((await api(db, "PATCH", { id: uuid(2), daily: true }, { id: "ben", email: "ben@example.com" })).status, 403);
  assert.equal((await api(db, "PATCH", { id: uuid(1), daily: "yes" })).status, 400);
  assert.equal((await api(db, "PATCH", { id: uuid(1), daily: false }, { id: "ben", email: "ben@example.com" })).status, 200);
  assert.equal(db.market_emails.length, 1, "switching off someone else's does nothing");
  assert.equal((await api(db, "PATCH", { id: uuid(1), daily: false })).status, 200);
  assert.equal(db.market_emails.length, 0);
  assert.equal((await api(db, "PATCH", { id: uuid(1), daily: true }, null)).status, 401);
});

test("switch: the eleventh Analyst market, and a search with no market, are refused with a reason", async () => {
  const db = tables(Array.from({ length: 11 }, (_, i) => market(i + 1, "ana")));
  db.market_emails.pop();
  const r = await api(db, "PATCH", { id: uuid(11), daily: true });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /up to 10 markets/);
  const name = tables([market(1, "ana", { q: "monzo" })]);
  name.market_emails = [];
  assert.equal((await api(name, "PATCH", { id: uuid(1), daily: true })).status, 400);
});

test("stop link: opening it changes nothing, pressing the button stops that market", async () => {
  const db = tables([market(1, "ana"), market(2, "ana")]);
  const { GET, POST } = await load("app/api/saved-searches/stop/route.ts", stubs(fakeDb(db)));
  const url = `https://x.test/api/saved-searches/stop?token=${uuid(901)}`;
  assert.match(await (await GET(new NextRequest(url))).text(), /<form method="post"/);
  assert.equal(db.market_emails.length, 2);
  assert.equal((await POST(new NextRequest(url, { method: "POST" }))).status, 200);
  assert.deepEqual(db.market_emails.map((m) => m.saved_search_id), [uuid(2)]);
  assert.equal((await GET(new NextRequest("https://x.test/api/saved-searches/stop?token=%22%3E%3Cscript%3E"))).status, 400);
});
