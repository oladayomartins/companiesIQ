// The dashboard's rankings and "newest" list count every company registered in
// the window. Runs the real code against a fake register.   npm run test:dashboard
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

const realFetch = globalThis.fetch;
let perDay, failing, asked;
const DAY = 86_400_000;
const iso = (n) => new Date(Date.parse("2026-12-21") - n * DAY).toISOString().slice(0, 10);

beforeEach(() => {
  asked = [];
  failing = new Set();
  perDay = () => [];
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  globalThis.fetch = async (url) => {
    const p = new URL(url).searchParams;
    const [from, to, size, start] = [p.get("incorporated_from"), p.get("incorporated_to"), Number(p.get("size")), Number(p.get("start_index") ?? 0)];
    asked.push({ from, to, size, start });
    if (failing.has(from)) return new Response("{}", { status: 500 });
    const items = [];
    for (let d = from; d <= to; d = new Date(Date.parse(d) + DAY).toISOString().slice(0, 10)) items.push(...perDay(d));
    return Response.json({ hits: items.length, items: items.slice(start, start + size) });
  };
});
afterEach(() => (globalThis.fetch = realFetch));

const co = (number, date, sic = "41202", postal_code = "M1 1AA", over = {}) => ({
  company_number: String(number), company_name: `CO ${number} LTD`, company_status: "active", date_of_creation: date, sic_codes: [sic],
  registered_office_address: { locality: "MANCHESTER", postal_code }, ...over,
});
/** Unique ascending numbers by date, returned oldest number first, as a register might. */
const numbered = (date, n, sic, pc) => Array.from({ length: n }, (_, i) => co((Date.parse(date) / DAY) * 1000 + 10_000_000 + i, date, sic, pc));
const stats = () => load("lib/live-stats.ts", { "next/cache": { unstable_cache: (fn) => fn } });

test("newest: the latest day first, then the day before, highest number first", async () => {
  perDay = (d) => numbered(d, d === iso(0) ? 4 : 20);
  const { newest } = await (await stats()).getRadarData(30, iso(0));
  assert.equal(newest.length, 10);
  assert.deepEqual(newest.map((c) => c.incorporated), [...Array(4).fill(iso(0)), ...Array(6).fill(iso(1))]);
  assert.ok(newest[0].number > newest[1].number);
});

test("newest: never an older company because the latest day failed", async () => {
  perDay = (d) => numbered(d, 20);
  failing.add(iso(0));
  const r = await (await stats()).getRadarData(30, iso(0));
  assert.equal(r.newest, null);
  assert.match(r.basis, /30 of 31 days/);
});

test("newest: closed companies are left out, and Scottish numbers don't jump the queue", async () => {
  perDay = (d) => (d === iso(0) ? [co("SC900000", d), co("17000001", d), co("17000002", d, "41202", "M1 1AA", { company_status: "dissolved" })] : []);
  const { newest } = await (await stats()).getRadarData(7, iso(0));
  assert.deepEqual(newest.map((c) => c.number), ["17000001", "SC900000"]);
});

test("rankings count every company in the window, not the first few hundred", async () => {
  perDay = (d) => [...numbered(d, 300, "41202", "M1 1AA"), ...numbered(d, 700, "62012", "EC1A 1BB")];
  const r = await (await stats()).getRadarData(30, iso(0));
  assert.deepEqual(r.industries.map((b) => b.count), [31 * 700, 31 * 300]);
  assert.deepEqual(r.regions.map((b) => [b.key, b.count]), [["London", 21700], ["North West", 9300]]);
  assert.equal(r.activities[0].key, "62012");
  assert.equal(r.basis, null);
  assert.equal(asked.length, 31, "one request a day");
});

test("a day over 5,000 is read to the end", async () => {
  perDay = (d) => (d === iso(0) ? numbered(d, 6200) : []);
  const r = await (await stats()).getRadarData(1, iso(0));
  assert.equal(r.industries[0].count, 6200);
});

test("too few days read: no ranking rather than a wrong one", async () => {
  perDay = (d) => numbered(d, 5);
  for (let i = 5; i < 31; i++) failing.add(iso(i));
  const s = await stats();
  const r = await s.getRadarData(30, iso(0));
  assert.deepEqual([r.industries, r.regions, r.activities], [[], [], []]);
  assert.match(r.basis, /busy/);
  assert.equal(r.newest.length, 10, "the newest list only needs the latest days");
});

test("a long range is estimated from four whole weeks, scaled to the real total", async () => {
  perDay = (d) => numbered(d, 10);
  const r = await (await stats()).getRadarData(199, iso(0));
  assert.equal(asked.filter((a) => a.from === a.to).length, 28);
  assert.equal(r.industries[0].count, 2000);
  assert.match(r.basis, /estimated/);
  assert.equal(r.newest[0].incorporated, iso(0));
});

test("the trend and rankings share the same day reads", async () => {
  perDay = (d) => numbered(d, 10);
  const s = await stats();
  const [trend] = await Promise.all([s.getFormationTrend(30, iso(0)), s.getRadarData(30, iso(0))]);
  assert.equal(trend.length, 30);
  assert.deepEqual(trend.at(-1), { month: "21 Dec", value: 10 });
  assert.equal(asked.length, 31);
});

test("the 15-minute job keeps the month ready, and a failed day doesn't stop it", async () => {
  perDay = () => [];
  failing.add(new Date().toISOString().slice(0, 10));
  const { warmDayTallies } = await load("lib/register-days.ts", { "next/cache": { unstable_cache: (fn) => fn } });
  assert.equal(await warmDayTallies(), 34);
  assert.equal(asked.length, 35);
});
