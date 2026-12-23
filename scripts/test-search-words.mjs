// Typed words become the right filters, and "newest" really is the newest.
// Runs the real code against a fake register.   npm run test:lists
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const { NextRequest } = await import("next/server.js");
const realFetch = globalThis.fetch;
const DAY = 86_400_000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
let register = [];
let asked = [];

beforeEach(() => {
  asked = [];
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  // Like Companies House: filters by date and place, never sorts, one page at a time.
  globalThis.fetch = async (url) => {
    const p = new URL(url).searchParams;
    asked.push(p);
    const [from, to, where] = [p.get("incorporated_from"), p.get("incorporated_to"), p.get("location")];
    const hits = register.filter((c) =>
      (!from || c.date_of_creation >= from) && (!to || c.date_of_creation <= to) && (!where || c.registered_office_address.locality === where));
    const start = Number(p.get("start_index") ?? 0);
    return Response.json({ hits: hits.length, items: hits.slice(start, start + Number(p.get("size"))) });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const company = (i, daysAgo, locality = "Manchester", postal_code = "M1 1AA") => ({
  company_number: String(10_000_000 + i), company_name: `CO ${i} LTD`, company_status: "active", date_of_creation: iso(daysAgo), sic_codes: ["56101"],
  registered_office_address: { address_line_1: "1 High Street", locality, postal_code },
});
/** n companies spread over `days`, in no useful order. */
const jumbled = (n, days, ...where) => Array.from({ length: n }, (_, i) => company(i, ((i * 7919) % n) * (days / n) | 0, ...where));
const stubs = { "lib/supabase/server": { getSupabaseAdmin: () => fakeDb({}), getSupabaseServer: async () => fakeDb({}), getCurrentUser: async () => null, isSupabaseConfigured: () => true } };
const page = async (qs) => {
  const { GET } = await load("app/api/search/route.ts", stubs);
  return (await GET(new NextRequest(`https://x.test/api/search?${qs}`))).json();
};
const read = async () => {
  const { textSearchParams } = await load("lib/search-query.ts");
  return (q) => decodeURIComponent(textSearchParams(q).toString()).replace(/\+/g, " ");
};

test("the review's search: trade, town and dates are all filters, nothing is left as a name", async () => {
  const r = await read();
  assert.equal(r("Restaurants in Manchester incorporated in the last 12 months"), "sic=56101&sic=56102&location=Manchester&status=active&incorporated=12m");
});

test("dates in many wordings", async () => {
  const r = await read();
  const when = (q) => new URLSearchParams(r(q)).get("incorporated");
  assert.equal(when("construction companies in Leeds formed in the past six months"), "6m");
  assert.equal(when("construction companies in Leeds registered last week"), "1w");
  assert.equal(when("companies incorporated in the last 7 days"), "7d");
  assert.equal(when("care companies in Leeds set up since 2021"), "since2021");
  assert.equal(when("care companies in Leeds incorporated in 2021"), "2021");
  assert.equal(when("plumbers in Leeds under 3 years old"), "3y");
  assert.equal(when("plumbers in Leeds over 10 years old"), "over10y");
  assert.equal(when("new plumbers in Leeds"), "30d");
  assert.equal(when("plumbers in Leeds"), null);
  for (const q of ["companies incorporated in the last 7 days", "plumbers in Leeds under 3 years old"]) assert.ok(!r(q).includes("q="), q);
});

test("a company's own name is still looked up by name", async () => {
  const r = await read();
  for (const q of ["Chandni Restaurants", "monzo", "Since 2010 Ltd", "Class of 2020 Ltd", "Bakery Ltd", "Last Minute", "The Plumbing Shop London Ltd"]) assert.ok(r(q).startsWith("q="), `${q} → ${r(q)}`);
  assert.equal(r("monzo bank"), "q=monzo bank&sector=Financial services");
});

test("every trade's codes are on the register's own list", async () => {
  const { allTradeCodes } = await load("lib/trades.ts");
  const { SIC_2007 } = await load("lib/sic-2007.ts");
  const known = new Set(SIC_2007.map(([code]) => code));
  assert.deepEqual(allTradeCodes().filter((c) => !known.has(c)), []);
});

test("windows: dates both ends, and nonsense is ignored", async () => {
  const { readWindow, windowLabel } = await load("lib/inc-window.ts");
  assert.deepEqual(readWindow("2021"), { from: "2021-01-01", to: "2021-12-31" });
  assert.deepEqual(readWindow("since2021"), { from: "2021-01-01" });
  assert.deepEqual(readWindow("30d"), { from: iso(30) });
  assert.ok(readWindow("over10y").to && !readWindow("over10y").from);
  for (const bad of ["any", "", null, "0d", "abc", "9999", "12 months"]) assert.equal(readWindow(bad), null);
  assert.equal(windowLabel("12m"), "last 12 months");
  assert.equal(windowLabel("1w"), "last week");
});

test("a saved market keeps its trade and drops its dates", async () => {
  const { marketParams, newestHref } = await load("lib/saved-market.ts");
  const q = { q: "Restaurants in Manchester incorporated in the last 12 months", sector: "Hospitality", region: "North West", place: "Manchester", status: [], incorporated: "12m" };
  assert.equal(marketParams(q).toString(), "sic=56101&sic=56102&location=Manchester&status=active");
  assert.match(newestHref(q), /sic=56101%2C56102/);
});

const newestDates = (n) => register.map((c) => c.date_of_creation).sort().reverse().slice(0, n);

test("newest first: the true newest across a big list, page after page", async () => {
  register = jumbled(20_000, 6000);
  const one = await page("status=active&sort=new");
  const two = await page("status=active&sort=new&start=40");
  assert.equal(one.total, 20_000);
  assert.deepEqual([...one.results, ...two.results].map((c) => c.incorporated), newestDates(80));
  assert.equal(new Set([...one.results, ...two.results].map((c) => c.number)).size, 80, "no company on two pages");
  assert.ok(asked.length <= 8, `${asked.length} requests for two pages`);
  assert.ok(one.scan <= 1000 && one.scan >= 80);
});

test("newest first: works for a quiet market, a short list and a very busy one", async () => {
  register = [...jumbled(5000, 9000).map((c, i) => ({ ...c, date_of_creation: iso(3000 + (i % 6000)) })), company(9999, 2)];
  assert.equal((await page("status=active&sort=new")).results[0].incorporated, iso(2));
  register = jumbled(300, 4000);
  assert.deepEqual((await page("status=active&sort=new")).results.map((c) => c.incorporated), newestDates(40));
  register = Array.from({ length: 9000 }, (_, i) => company(i, 1 + (i % 3))); // 3,000 a day, none yet today
  assert.ok((await page("status=active&sort=new")).results.every((c) => c.incorporated === iso(1)));
});

test("newest first in a town and a region, inside the dates asked for", async () => {
  register = [...jumbled(4000, 3000), ...jumbled(4000, 3000, "Leeds", "LS1 1AA").map((c) => ({ ...c, company_number: `2${c.company_number.slice(1)}` }))];
  const town = await page("sic=56101&location=Manchester&sort=new");
  assert.ok(town.results.every((c) => c.region === "North West"));
  assert.ok(town.results[0].incorporated >= iso(1) && town.results[39].incorporated >= iso(60));
  const region = await page("sic=56101&region=North+West&sort=new");
  assert.ok(region.results.length === 40 && region.results.every((c) => c.region === "North West" && c.incorporated >= iso(60)));
  const old = await page("sic=56101&location=Manchester&sort=new&incorporated=over5y");
  assert.ok(old.results.length && old.results.every((c) => c.incorporated <= iso(1825)));
});

// The fake register hands back its oldest companies first, as Companies House does.
const oldestFirst = (n, days, ...where) => Array.from({ length: n }, (_, i) => company(i, days - 1 - Math.floor((i * days) / n), ...where));
const explore = async (params) => (await load("lib/data.ts", stubs)).explore(params);

test("industry list: 20,000 companies in 120 days, and the newest come first in a few requests", async () => {
  register = oldestFirst(20_000, 120);
  const r = await explore({ sector: "Hospitality", sectorBySic: true, newest: true, incorporatedFrom: iso(120), incorporatedTo: iso(0), status: ["active"], size: 8 });
  assert.deepEqual(r.results.map((c) => c.incorporated), Array(8).fill(iso(0)));
  assert.equal(r.total, 20_000);
  assert.ok(asked.length <= 2, `${asked.length} requests`);
});

test("city, SIC code and quiet markets: newest first, one request when they fit in one", async () => {
  register = oldestFirst(9_000, 90);
  const city = await explore({ location: "Manchester", newest: true, incorporatedFrom: iso(90), incorporatedTo: iso(0), status: ["active"], size: 10 });
  assert.ok(city.results.every((c) => c.incorporated === iso(0)));
  register = oldestFirst(300, 300);
  asked = [];
  const sic = await explore({ sicCodes: ["56101"], newest: true, incorporatedFrom: iso(365), incorporatedTo: iso(0), status: ["active"], size: 12 });
  assert.equal(sic.results[0].incorporated, iso(0));
  assert.equal(asked.length, 1);
});

test("region list: a week of each town, newest first", async () => {
  register = [...oldestFirst(9_000, 90), ...oldestFirst(50, 90, "Liverpool", "L1 1AA").map((c) => ({ ...c, company_number: `2${c.company_number.slice(1)}` }))];
  const r = await explore({ region: "North West", newest: true, incorporatedFrom: iso(7), incorporatedTo: iso(0), status: ["active"], size: 8 });
  assert.equal(r.results.length, 8);
  assert.ok(r.results.every((c) => c.incorporated === iso(0)));
  assert.equal(asked.length, 6);
});

test("a day too big for one read: a quiet early morning is topped up from the day before", async () => {
  register = [...Array.from({ length: 3 }, (_, i) => company(i, 0)), ...Array.from({ length: 6_000 }, (_, i) => company(100 + i, 1 + (i % 2)))];
  const r = await explore({ newest: true, sectorBySic: true, incorporatedFrom: iso(7), incorporatedTo: iso(0), status: ["active"], size: 10 });
  assert.deepEqual(r.results.map((c) => c.incorporated), [...Array(3).fill(iso(0)), ...Array(7).fill(iso(1))]);
});

test("trade-and-town list: more than 100 new companies a year still shows the newest", async () => {
  register = oldestFirst(1_400, 365);
  const { getNewestInMarket } = await load("lib/market-summary.ts", { ...stubs, "next/cache": { unstable_cache: (fn) => fn } });
  const r = await getNewestInMarket({ sector: "Hospitality", place: "Manchester" });
  assert.equal(r.total, 1_400);
  assert.equal(r.results.length, 100);
  assert.equal(r.results[0].incorporated, iso(0));
});
