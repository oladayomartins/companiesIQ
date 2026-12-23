// Trading check, buying triggers, contactable filter and Daily Top 10, run
// through the real code against a fake register.   npm run test:leads
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const { NextRequest } = await import("next/server.js");
const R = await load("lib/report-brief.ts");
const T = await load("lib/triggers.ts");
const rules = await load("lib/daily-lead-rules.ts");
const real = { fetch: globalThis.fetch, error: console.error, warn: console.warn };
const DAY = 86_400_000;
const iso = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
const num = (i) => String(10_000_000 + i);
const aa = (ago, type, end = ago + 200) => ({ transaction_id: `a${ago}`, date: iso(ago), type: "AA", category: "accounts", description: `accounts-with-accounts-type-${type}`, description_values: { made_up_date: iso(end) } });
const small = [aa(100, "micro-entity"), aa(465, "micro-entity")];

let total, kinds, tables, asked, left;
// What each kind of company looks like at Companies House.
const KIND = {
  plain: { filings: small },
  woke: { filings: [aa(60, "micro-entity"), aa(425, "dormant")] },
  bigger: { filings: [aa(60, "total-exemption-full"), aa(425, "micro-entity")] },
  owner: { filings: [{ transaction_id: "p", date: iso(20), type: "PSC01", category: "persons-with-significant-control", description: "notification-of-a-person-with-significant-control" }, ...small], pscs: [{ name: "Mr New Owner", kind: "individual-person-with-significant-control", notified_on: iso(20), natures_of_control: ["ownership-of-shares-75-to-100-percent"] }] },
  directorOwner: { filings: [{ transaction_id: "p", date: iso(20), type: "PSC01", category: "persons-with-significant-control", description: "notification-of-a-person-with-significant-control" }, ...small], pscs: [{ name: "Mrs Amina Khan", kind: "individual-person-with-significant-control", notified_on: iso(20), natures_of_control: ["ownership-of-shares-75-to-100-percent"] }] },
  borrower: { hasCharges: true, filings: [{ transaction_id: "m", date: iso(30), type: "MR01", category: "mortgage", description: "mortgage-create-with-deed-with-charge-number" }, ...small], charges: [{ status: "outstanding", created_on: iso(35), delivered_on: iso(30), persons_entitled: [{ name: "Bank PLC" }], classification: { description: "A registered charge" } }] },
  borrowedBefore: { hasCharges: true, filings: [{ transaction_id: "m", date: iso(30), type: "MR01", category: "mortgage", description: "mortgage-create-with-deed-with-charge-number" }, ...small], charges: [{ status: "outstanding", created_on: iso(35), delivered_on: iso(30) }, { status: "outstanding", created_on: iso(2000), delivered_on: iso(1995) }] },
  dueSoon: { filings: small, due: -20 },
  dormant: { filings: [aa(100, "dormant"), aa(465, "dormant")] },
  abandoned: { filings: [aa(3300, "micro-entity")], due: 3285 },
};
const kind = (i) => KIND[kinds[i] ?? "plain"];

beforeEach(() => {
  total = 20;
  kinds = {};
  left = null;
  asked = [];
  tables = { subscriptions: [{ user_id: "ana", plan: "analyst", status: "active" }, { user_id: "ben", plan: "team", status: "active" }], companies: [], company_signals: [], company_groups: [], company_contacts: [], contact_suppressions: [], daily_leads: [], profiles: [], saved_searches: [] };
  console.error = console.warn = () => {};
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    asked.push(u.pathname + u.search);
    const headers = left == null ? {} : { "x-ratelimit-remain": String(Math.max(0, --left)), "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 200) };
    const send = (b) => Response.json(b, { headers });
    if (u.pathname.startsWith("/advanced-search")) {
      const start = Number(u.searchParams.get("start_index") ?? 0);
      const n = Math.max(0, Math.min(Number(u.searchParams.get("size")), total - start));
      return send({ hits: total, items: Array.from({ length: n }, (_, k) => ({ company_number: num(start + k), company_name: `CO ${start + k} LTD`, company_status: "active", date_of_creation: "2015-01-01", sic_codes: ["41202"], registered_office_address: { locality: "Leeds", postal_code: "LS1 1AA" } })) });
    }
    if (u.pathname.startsWith("/officers/")) {
      const other = u.pathname.split("/")[2] === "dirOther";
      return send({ total_results: 2, items: [{ appointed_on: iso(40), officer_role: "director", appointed_to: { company_number: other ? "90000002" : "90000001", company_name: "NEW CO LTD", company_status: "active" } }] });
    }
    const [, , n, what] = u.pathname.split("/");
    if (n.startsWith("9")) return send({ company_number: n, company_name: "NEW CO LTD", company_status: "active", date_of_creation: iso(40), sic_codes: [n === "90000001" ? "41201" : "96020"] });
    const k = kind(Number(n) - 10_000_000);
    if (what === "filing-history") return send({ total_count: k.filings.length, items: k.filings });
    if (what === "persons-with-significant-control") return send({ items: k.pscs ?? [] });
    if (what === "charges") return send({ items: k.charges ?? [] });
    if (what === "officers") return send({ items: [{ name: "KHAN, Amina", officer_role: "director", appointed_on: iso(2000), links: { officer: { appointments: `/officers/${n === num(3) ? "dirSame" : "dirOther"}/appointments` } } }] });
    const last = k.filings[0].description_values?.made_up_date ?? small[0].description_values.made_up_date;
    return send({ company_number: n, company_name: `CO ${n}`, company_status: "active", date_of_creation: "2015-01-01", sic_codes: ["41202"], has_charges: !!k.hasCharges, accounts: { last_accounts: { made_up_to: last }, next_accounts: { due_on: iso(k.due ?? -200), overdue: k.due > 0 } }, confirmation_statement: { next_due: iso(k.due ?? -150) } });
  };
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  console.error = real.error;
  console.warn = real.warn;
});

const stubs = (db, user = { id: "ana" }) => ({ "lib/supabase/server": { getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true } });
const server = async (user) => {
  const { GET } = await load("app/api/search/route.ts", stubs(fakeDb(tables), user));
  return async (qs) => (await GET(new NextRequest(`https://x.test/api/search?sector=Construction&${qs}`))).json();
};
const live = () => asked.filter((p) => p.startsWith("/company/")).length;
const names = (body) => body.results.map((r) => Number(r.number) - 10_000_000).sort((a, b) => a - b);

// ---- Trading check ----------------------------------------------------------

const base = { number: "1", name: "X LTD", status: "active", incorporated: iso(5000), sicCodes: [], classifications: [], hasCharges: false };
const co = (over = {}) => ({ ...base, accounts: { nextDue: iso(-100), lastMadeUpTo: iso(250) }, confirmationStatement: { nextDue: iso(-100) }, ...over });
const filed = (type, ago = 100) => [{ id: "a", date: iso(ago), type: "AA", label: "Accounts", accounts: { type, madeUpTo: iso(ago + 150) } }];

test("trading check: the review's example, nine years overdue with no website, is probably inactive", () => {
  const t = R.tradingCheck({ company: co({ accounts: { nextDue: iso(3290), lastMadeUpTo: iso(3900) } }), filings: filed("micro-entity", 3700) }, null, { status: "no_website", website: null, pagesCrawled: [] });
  assert.equal(t.label, "Probably inactive");
  const against = t.against.map((e) => e.text).join("\n");
  assert.match(against, /Accounts overdue by 9 yrs/);
  assert.match(against, /No website/);
});

test("trading check: the label follows the evidence, and 'active' alone settles nothing", () => {
  const label = (c, f, fin = null) => R.tradingCheck({ company: c, filings: f }, fin, null).label;
  assert.equal(label(co(), filed("micro-entity"), { periodEnd: iso(250), employees: 6, turnover: null, accountsType: "micro-entity" }), "Trading");
  assert.equal(label(co(), filed("micro-entity")), "Probably trading");
  assert.equal(label(co(), filed("full")), "Trading");
  assert.equal(label(co({ accounts: { nextDue: iso(-300) } }), []), "Unclear");
  assert.equal(label(co(), filed("dormant")), "Probably inactive");
  assert.equal(label(co({ status: "liquidation" }), filed("full")), "Unclear");
  assert.equal(label(co({ status: "dissolved" }), filed("full")), "Closed");
});

test("every trigger names a real reason and says who it suits", () => {
  assert.deepEqual(T.TRIGGERS.map((t) => t.name), ["Woke from dormancy", "New owner", "First borrowing", "Outgrowing small accounts", "Expanding group", "Trading without a website"]);
  for (const t of T.TRIGGERS) {
    assert.ok(t.rule && t.suits);
    assert.ok(R.rankReasons([{ id: t.id }], "general")[0].rank > 0, t.id);
  }
});

// ---- Filters ----------------------------------------------------------------

test("trigger filters find exactly the companies with that event", async () => {
  kinds = { 1: "woke", 2: "bigger", 4: "owner", 5: "borrower", 6: "borrowedBefore", 7: "dormant" };
  const get = await server();
  for (const [id, want] of [["woke", [1]], ["stepped-up", [2]], ["new-owner", [4]], ["first-charge", [5]]]) {
    const body = await get(`trigger=${id}`);
    assert.deepEqual(names(body), want, id);
    assert.equal(body.results[0].trigger.name, T.triggerFor(id).name);
    assert.ok(body.results[0].trigger.date, id);
  }
});

test("a director who takes the shares is not a new owner, and only possible ones cost a request", async () => {
  total = 10;
  kinds = { 4: "owner", 8: "directorOwner" };
  assert.deepEqual(names(await (await server())("trigger=new-owner")), [4]);
  assert.deepEqual(asked.filter((p) => /\/officers/.test(p)).map((p) => p.split("/")[2]).sort(), [num(4), num(8)]);
  const kept = tables.company_signals.find((r) => r.company_number === num(8));
  assert.equal(kept.reasons.find((r) => r.id === "director-owner").title, "Existing director took control");
});

test("the trading filter drops dormant and abandoned companies; the next search is free", async () => {
  total = 5;
  kinds = { 1: "dormant", 2: "abandoned" };
  const get = await server();
  const body = await get("trading=1");
  assert.deepEqual(names(body), [0, 3, 4]);
  assert.equal(body.results[0].trading, "Probably trading");
  assert.ok(body.results[0].tradingNote);
  assert.equal(live(), 10, "two requests a company");
  asked = [];
  assert.deepEqual(names(await get("trading=1")), [0, 3, 4]);
  assert.equal(live(), 0);
  tables.company_signals.forEach((r) => (r.checked_at = new Date(Date.now() - 8 * DAY).toISOString()));
  await get("trading=1");
  assert.equal(live(), 10, "a week-old answer is asked again");
});

test("a step's share is counted in requests, not companies", async () => {
  total = 300;
  const body = await (await server())("trading=1");
  assert.ok(live() <= 60 + 20, `${live()} requests`);
  assert.ok(body.check.checked >= 25 && body.check.checked <= 40);
  assert.ok(body.check.next);
});

test("expanding group: a new company in the same trade counts, one in another trade doesn't", async () => {
  total = 5;
  const get = await server();
  const body = await get("trigger=group");
  assert.deepEqual(names(body), [3]);
  assert.match(body.results[0].trigger.detail, /Amina Khan is also a director of/i);
  asked = [];
  assert.deepEqual(names(await get("trigger=group")), [3]);
  assert.equal(live(), 0, "'none' is remembered too");
});

const found = (i, over = {}) => ({ company_number: num(i), status: "measured", website: { host: "x.test", url: "https://x.test" }, emails: [], phones: [], checked_at: new Date().toISOString(), ...over });
const point = (value, over = {}) => ({ value, display: value, confidence: "high", sources: ["mailto-link"], ...over });

test("contactable: only usable details we hold, never Google's or a removed one, and no live requests", async () => {
  tables.company_contacts = [
    found(1, { emails: [point("a@x.test")] }),
    found(2, { emails: [point("gone@x.test")], website: null }),
    found(3, { phones: [point("0113 1", { sources: ["google-places"] })], website: null }),
    found(4, { emails: [point("guess@x.test", { confidence: "low" })] }),
    found(5, { emails: [point("old@x.test")], checked_at: new Date(Date.now() - 100 * DAY).toISOString() }),
    found(6, { status: "no_website", website: null }),
  ];
  tables.contact_suppressions = [{ value: "gone@x.test" }];
  const get = await server();
  const email = await get("contact=email");
  assert.deepEqual(names(email), [1]);
  assert.equal(email.results[0].onFile, "Email and website on file");
  assert.doesNotMatch(JSON.stringify(email), /a@x\.test/, "says a detail exists, never what it is");
  assert.deepEqual(names(await get("contact=any")), [1, 4]);
  assert.deepEqual(names(await get("contact=phone")), []);
  assert.equal(live(), 0);
  assert.equal(email.check.unlooked, 15);
  assert.equal(email.check.lookNext.length, 10);
  const { describeCheck } = await load("lib/list-check.ts");
  assert.match(describeCheck(email.check, 1), /never been looked up for 15 of them/);
});

test("trading without a website needs both: our own search found none, and it looks alive", async () => {
  kinds = { 2: "dormant" };
  tables.company_contacts = [found(1, { status: "no_website", website: null }), found(2, { status: "no_website", website: null }), found(3)];
  const body = await (await server())("trigger=no-website");
  assert.deepEqual(names(body), [1]);
  assert.equal(live(), 4, "only the two with no website are checked");
});

test("a free account can't use the lead filters or see their labels", async () => {
  tables.company_signals = [{ company_number: num(1), trading: "Trading", trading_note: "x", reasons: [], checked_at: new Date().toISOString() }];
  const body = await (await server({ id: "free" }))("trading=1&trigger=woke&contact=email");
  assert.equal(body.check ?? null, null);
  assert.doesNotMatch(JSON.stringify(body), /tradingNote/);
  assert.equal(live(), 0);
});

test("a full export refuses the lead filters rather than ignoring them", async () => {
  const { hasCheckedFilters } = await load("lib/register-search.ts", stubs(null));
  for (const q of ["trading=1", "trigger=woke", "contact=any"]) assert.ok(hasCheckedFilters(new URLSearchParams(q)), q);
});

// ---- Daily Top 10 -----------------------------------------------------------

const saved = (user, query, label = "Leeds builders") => ({ id: `${user}-${label}`, user_id: user, label, query, created_at: iso(5) });
const LEEDS = { sector: "Construction", place: "Leeds" };
const daily = async (opts = {}) => load("lib/daily-leads.ts", stubs(fakeDb(tables, opts)));

test("daily: ten leads with a dated reason, best first, and none repeated next day", async () => {
  total = 40;
  kinds = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i, ["woke", "owner", "borrower", "bigger"][i % 4]]));
  kinds[20] = "abandoned";
  tables.saved_searches = [saved("ana", LEEDS)];
  tables.profiles = [{ id: "ana", lens_profile: "accountant" }];
  const d = await daily();
  const now = Date.now();
  assert.deepEqual(await d.runDailyLeads(() => now), { customers: 1, built: 1, waiting: 0, failed: 0 });
  const list = await d.todaysList("ana", now);
  assert.equal(list.basis, "Leeds builders");
  assert.equal(list.leads.length, 10);
  assert.ok(list.leads.every((l) => l.reason.date && l.reason.detail && l.town === "Leeds" && l.trade));
  asked = [];
  assert.equal((await d.runDailyLeads(() => now)).built, 0, "a second run the same day changes nothing");
  assert.equal(asked.length, 0);
  await d.runDailyLeads(() => now + DAY);
  const second = await d.todaysList("ana", now + DAY);
  assert.equal(second.leads.length, 4);
  assert.ok(!second.leads.some((l) => list.leads.some((x) => x.number === l.number)));
  assert.equal(asked.filter((p) => p.startsWith("/company/")).length, 0, "yesterday's checks are reused");
});

test("daily: the customer's own results reorder the list, and it says so; a failed read changes nothing", async () => {
  total = 40;
  kinds = { 1: "woke", 2: "borrower" };
  const order = async (outcomes, opts) => {
    Object.assign(tables, { saved_searches: [saved("ana", LEEDS)], profiles: [], daily_leads: [], lead_outcomes: outcomes });
    return (await (await daily(opts)).buildNow("ana")).leads;
  };
  const before = await order([]);
  assert.equal(before.length, 2);
  const [first, last] = before.map((l) => l.reason);
  const said = (status, reason, i) => ({ user_id: "ana", company_number: `${status}${i}`, status, changed_at: iso(1), traits: { trade: null, region: null, age: null, reason: { id: reason.id, title: reason.title } } });
  const results = Array.from({ length: 7 }, (_, i) => [said("won", last, i), said("bad_fit", first, i)]).flat();
  const after = await order(results);
  assert.deepEqual(after.map((l) => l.reason.id), [last.id, first.id]);
  assert.match(after[0].learned, /^7 of your 7 leads/);
  assert.equal(after[1].learned, undefined);
  assert.deepEqual((await order(results, { fail: new Set(["lead_outcomes.select"]) })).map((l) => l.reason.id), [first.id, last.id]);
  tables.lead_outcomes = [];
});

test("daily: one market shared by two customers is read once; no plan, no list", async () => {
  kinds = { 1: "woke" };
  tables.saved_searches = [saved("ana", LEEDS), saved("ben", LEEDS), saved("free", LEEDS)];
  const d = await daily();
  const run = await d.runDailyLeads();
  assert.deepEqual([run.customers, run.built], [2, 2]);
  const searches = asked.filter((p) => p.startsWith("/advanced")).length;
  assert.equal(new Set(asked.filter((p) => p.startsWith("/advanced"))).size, searches, "no search made twice");
  assert.ok(!tables.daily_leads.some((r) => r.user_id === "free"));
});

test("daily: a visit builds a small list without waiting, and leaves a busy register alone", async () => {
  total = 100;
  kinds = { 1: "woke" };
  tables.saved_searches = [saved("ana", LEEDS)];
  await (await daily()).buildNow("ana");
  assert.ok(live() <= 230, `${live()} requests`);
  // Background share used up: the job checks nothing, a waiting customer gets a few checks.
  const again = (n) => ((tables.company_signals = []), (tables.daily_leads = []), (asked = []), (left = n));
  again(200);
  const d = await daily();
  await d.buildList(fakeDb(tables), "ana", { day: iso(0), maxWaitMs: () => 0 });
  assert.equal(live(), 0, "the job leaves the customers' share alone");
  again(200);
  await (await daily()).buildNow("ana");
  assert.equal(tables.company_signals.length, 20);
  assert.ok(live() >= 40 && live() <= 80, `${live()} requests`);
  // Down to the part kept for company pages: check nothing, keep nothing.
  again(62);
  assert.deepEqual((await (await daily()).buildNow("ana")).leads, []);
  assert.equal(live(), 0);
  assert.equal(tables.daily_leads.length, 0, "an empty list isn't kept, so the next try can do better");
  left = null;
  const { POST } = await load("app/api/daily-leads/route.ts", stubs(fakeDb(tables), { id: "free" }));
  assert.equal((await POST(new Request("https://x.test/api/daily-leads", { method: "POST" }))).status, 403);
});

test("daily: something that happened comes before any routine deadline, and checking stops once there is enough", async () => {
  total = 100;
  for (let i = 0; i < 100; i++) kinds[i] = "dueSoon";
  for (const i of [3, 50, 97]) kinds[i] = "owner";
  tables.saved_searches = [saved("ana", LEEDS)];
  tables.profiles = [{ id: "ana", lens_profile: "accountant" }];
  let list = await (await daily()).buildNow("ana");
  assert.deepEqual(list.leads.map((l) => l.reason.id), ["new-owner", "new-owner", "new-owner", ...Array(7).fill("due")]);
  tables.company_signals = [];
  tables.daily_leads = [];
  for (let i = 0; i < 100; i++) kinds[i] = "woke";
  list = await (await daily()).buildNow("ana");
  assert.ok(list.leads.every((l) => l.reason.id === "woke"));
  assert.ok(tables.company_signals.length < 25, `${tables.company_signals.length} checked`);
});

test("daily: the whole-UK list starts with companies old enough to have changed", async () => {
  const d = await daily();
  const now = Date.now();
  for (let i = 0; i < 9; i++) {
    tables.company_signals = [];
    await d.buildNow("ana", now + i * DAY);
  }
  const from = asked.filter((p) => p.startsWith("/advanced")).map((p) => new URLSearchParams(p.split("?")[1]).get("incorporated_to"));
  assert.ok(from.length && from.every((t) => t && Date.parse(t) <= now + 9 * DAY - 2 * 365 * DAY), from.join(" "));
});

test("daily: a missing table is an error, never an empty day", async () => {
  const d = await daily({ fail: new Set(["daily_leads.select"]) });
  await assert.rejects(d.todaysList("ana"), /lead-signals\.sql/);
  await assert.rejects(d.runDailyLeads());
  const { GET } = await load("app/api/cron/daily-leads/route.ts", stubs(fakeDb(tables)));
  process.env.CRON_SECRET = "s";
  assert.equal((await GET(new NextRequest("https://x.test/api/cron/daily-leads"))).status, 401);
});

test("daily rules: what is never a lead, and what beats what", () => {
  const r = (id, ago = 30, caution = false) => ({ id, date: iso(ago), rank: R.rankReasons([{ id }], "general")[0].rank, caution });
  const v = (label, reasons, lens = "general") => rules.leadValue(label, reasons, lens);
  assert.equal(v("Probably inactive", [r("new-owner")]), null);
  assert.equal(v("Trading", [r("strike-off", 5, true), r("new-owner")]), null);
  assert.equal(v("Trading", [r("worth-down", 5, true)]), null);
  assert.equal(v("Trading", []), null);
  assert.equal(v("Trading", [r("overdue", 20, true)]), null);
  assert.ok(v("Trading", [r("overdue", 20, true)], "accountancy"));
  assert.equal(v("Unclear", [r("new-owner"), r("overdue", 324, true)], "accountancy"), null, "long given up, not late");
  // A real change, however weak, beats a deadline, even for those who sell deadlines.
  assert.ok(v("Unclear", [r("director-left", 300)], "accountancy") > v("Trading", [r("due", -5)], "accountancy"));
  assert.equal(rules.leadReason(R.rankReasons([r("due", -5), r("new-office")], "accountancy"), "accountancy").id, "new-office");
  assert.ok(v("Trading", [r("new-owner", 5)]) > v("Trading", [r("new-owner", 300)]));
  assert.ok(v("Probably trading", [r("new-owner")]) > v("Unclear", [r("new-owner")]));
  assert.equal(rules.leadDay(Date.parse("2026-12-24T05:00:00Z")), "2026-12-23");
  assert.equal(rules.leadDay(Date.parse("2026-12-24T05:31:00Z")), "2026-12-24");
});
