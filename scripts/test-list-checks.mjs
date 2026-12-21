// Filing, accounts and owner filters work through the whole list, not the first
// 60 matches. Runs the real code against a fake register.   npm run test:lists
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const { NextRequest } = await import("next/server.js");
const real = { fetch: globalThis.fetch, error: console.error, warn: console.warn };
const iso = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const PAID = [{ user_id: "u1", plan: "analyst", status: "active" }];
let total, make, profile, owners, left, asked, tables;

beforeEach(() => {
  asked = { search: 0, profile: [], owners: [], filings: [] };
  total = 300;
  left = null;
  tables = { subscriptions: PAID, companies: [] };
  make = () => ({});
  profile = (i) => ({ accounts: { next_accounts: { due_on: iso(i % 10 ? 200 : -30).slice(0, 10), overdue: i % 10 === 0 }, overdue: i % 10 === 0 } });
  owners = () => ["French"];
  console.error = console.warn = () => {};
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const headers = left == null ? {} : { "x-ratelimit-remain": String(Math.max(0, --left)), "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 200) };
    const send = (b) => (typeof b === "number" ? new Response("{}", { status: b, headers }) : Response.json(b, { headers }));
    if (left != null && left <= 0) return send(429);
    if (u.pathname.startsWith("/advanced-search")) {
      asked.search++;
      const start = Number(u.searchParams.get("start_index") ?? 0);
      const n = Math.max(0, Math.min(Number(u.searchParams.get("size")), total - start));
      return send({ hits: total, items: Array.from({ length: n }, (_, k) => item(start + k)) });
    }
    const [, , num, what] = u.pathname.split("/");
    const i = Number(num) - 10_000_000;
    if (what === "persons-with-significant-control") {
      asked.owners.push(i);
      const o = owners(i);
      return send(typeof o === "number" ? o : { items: o.map((nationality) => ({ name: "A B", kind: "individual-person-with-significant-control", nationality })) });
    }
    if (what === "filing-history") {
      asked.filings.push(i);
      return send({ items: [] });
    }
    asked.profile.push(i);
    const p = profile(i);
    return send(typeof p === "number" ? p : { company_number: num, company_name: `CO ${i}`, company_status: "active", ...p });
  };
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  console.error = real.error;
  console.warn = real.warn;
});

const num = (i) => String(10_000_000 + i);
const item = (i) => ({
  company_number: num(i), company_name: `CO ${i} LTD`, company_status: "active", date_of_creation: "2015-01-01", sic_codes: ["41202"],
  registered_office_address: { address_line_1: "1 High Street", locality: "Manchester", postal_code: "M1 1AA" }, ...make(i),
});
const server = async (user = { id: "u1" }) => {
  const db = fakeDb(tables);
  const { GET } = await load("app/api/search/route.ts", {
    "lib/supabase/server": { getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true },
  });
  return async (qs) => {
    const res = await GET(new NextRequest(`https://x.test/api/search?${qs}`));
    return { status: res.status, body: await res.json() };
  };
};
/** Every step until the list is finished or paused, as the screens do it. */
const walk = async (get, qs) => {
  const out = { numbers: [], checked: 0, failed: 0, steps: 0 };
  let cursor = null;
  do {
    const { status, body } = await get(cursor ? `${qs}&cursor=${cursor}` : qs);
    assert.equal(status, 200);
    out.numbers.push(...body.results.map((r) => r.number));
    out.checked += body.check.checked;
    out.failed += body.check.failed;
    out.steps++;
    Object.assign(out, { last: body.check });
    cursor = body.check.busy ? null : body.check.next;
  } while (cursor && out.steps < 200);
  return out;
};
const Q = "sector=Construction&accountsOverdue=1";

test("every match in the list is found, and each company is looked up once", async () => {
  const get = await server();
  const first = (await get(Q)).body;
  assert.deepEqual([first.check.checked, first.check.of, first.check.next, first.results.length], [60, 300, "0.60", 6]);
  asked.profile = [];
  tables.companies.length = 0;
  const all = await walk(get, Q);
  assert.deepEqual([all.checked, all.numbers.length, new Set(all.numbers).size, all.steps, all.last.next], [300, 30, 30, 5, null]);
  assert.equal(asked.profile.length, 300);
  assert.equal(new Set(asked.profile).size, 300);
});

test("a second search answers from what the first one stored", async () => {
  const get = await server();
  await walk(get, Q);
  asked.profile = [];
  const again = await walk(get, Q);
  assert.deepEqual([again.steps, again.numbers.length, asked.profile.length], [1, 30, 0]);
});

test("companies too young for the filter cost no lookups", async () => {
  const c = await load("lib/checked-list.ts", { "lib/supabase/server": { getSupabaseAdmin: () => null } });
  const young = (days, f) => c.tooYoung(iso(-days).slice(0, 10), f);
  assert.deepEqual([young(300, { accountsOverdue: true }), young(400, { accountsOverdue: true })], [true, false]);
  assert.deepEqual([young(300, { accountsDueDays: 60 }), young(320, { accountsDueDays: 60 })], [true, false]);
  assert.deepEqual([young(320, { confirmationDue: true }), young(350, { confirmationDue: true })], [true, false]);
  assert.deepEqual([young(100, { hasAccounts: true }), young(200, { minTurnover: 1 }), young(1, { ownerNationality: "French" })], [true, false, false]);
  assert.equal(c.tooYoung(undefined, { accountsOverdue: true }), false);

  total = 2500;
  make = () => ({ date_of_creation: iso(-90).slice(0, 10) });
  const all = await walk(await server(), Q);
  assert.deepEqual([all.steps, all.checked, all.numbers.length, asked.profile.length], [1, 2500, 0, 0]);
});

test("near the Companies House limit it pauses, keeps its place and carries on", async () => {
  const get = await server();
  left = 175;
  const paused = await walk(get, Q);
  assert.equal(paused.last.busy, true);
  assert.ok(paused.checked > 0 && paused.checked < 60, `checked ${paused.checked}`);
  assert.ok(left >= 140, `left ${left}`);
  left = 100_000;
  let { next } = paused.last;
  const found = [...paused.numbers];
  let checked = paused.checked;
  // The guard keeps a window's lowest reading, so a new instance stands in for the reset.
  const later = await server();
  while (next) {
    const { body } = await later(`${Q}&cursor=${next}`);
    found.push(...body.results.map((r) => r.number));
    checked += body.check.checked;
    next = body.check.next;
  }
  assert.deepEqual([checked, new Set(found).size], [300, 30]);
});

test("a refusal part-way loses no company", async () => {
  let n = 0;
  const normal = profile;
  profile = (i) => (++n > 25 ? 429 : normal(i));
  const { body } = await (await server())(Q);
  assert.equal(body.check.busy, true);
  assert.ok(body.check.checked <= 25);
  assert.equal(body.check.next, `0.${body.check.checked}`);
  assert.equal(body.check.failed, 0);
  assert.equal(body.results.length, Math.ceil(body.check.checked / 10));
});

test("a company that can't be checked is counted, not called a non-match", async () => {
  const normal = profile;
  profile = (i) => (i === 20 ? 500 : normal(i));
  const all = await walk(await server(), Q);
  assert.deepEqual([all.checked, all.failed, all.numbers.length], [300, 1, 29]);
  assert.ok(!tables.companies.some((c) => c.number === num(20)));
});

test("two filters: the second is only asked about companies that pass the first", async () => {
  total = 40;
  owners = (i) => (i === 10 ? ["French"] : ["Irish"]);
  const all = await walk(await server(), `${Q}&nationality=french`);
  assert.deepEqual([all.numbers, asked.owners.sort((a, b) => a - b)], [[num(10)], [0, 10, 20, 30]]);
});

test("saving owners never blanks filing dates, and the other way round", async () => {
  total = 20;
  const saves = [];
  const db = fakeDb(tables);
  const spy = { ...db, from: (t) => { const q = db.from(t); const up = q.upsert; q.upsert = (p, o) => (saves.push([p].flat()), up(p, o)); return q; } };
  const c = await load("lib/checked-list.ts", { "lib/supabase/server": { getSupabaseAdmin: () => spy } });
  await c.checkStep({ sector: "Construction" }, { accountsOverdue: true, ownerNationality: "French" }, null);
  assert.equal(saves.length, 2);
  for (const rows of saves) assert.equal(new Set(rows.map((r) => Object.keys(r).sort().join())).size, 1);
});

test("accounts filters use stored figures, and an unknown figure is not a match", async () => {
  total = 1500;
  tables.companies = Array.from({ length: 1500 }, (_, i) => ({ number: num(i), name: "x", fin_checked_at: iso(-30), fin_net_assets: i % 3 ? null : i * 1000, fin_accounts_type: "small" }));
  const all = await walk(await server(), "sector=Construction&minNetWorth=600000");
  assert.deepEqual([all.steps, all.checked, all.numbers.length, asked.filings.length], [1, 1500, 300, 0]);
});

test("lists stop at 5,000 and say so", async () => {
  total = 7000;
  make = () => ({ date_of_creation: iso(-90).slice(0, 10) });
  const all = await walk(await server(), Q);
  assert.deepEqual([all.checked, all.last.of, all.last.capped, all.last.next], [5000, 5000, true, null]);
});

test("a big town is covered without skipping or repeating companies", async () => {
  total = 1300;
  make = (i) => (i % 4 ? {} : { registered_office_address: { address_line_1: "1 Manchester Road", locality: "Altrincham", postal_code: "WA14 4RW" } });
  profile = () => ({ accounts: { next_accounts: { due_on: "2020-01-01", overdue: true }, overdue: true } });
  const all = await walk(await server(), "location=Manchester&accountsOverdue=1");
  assert.deepEqual([all.checked, all.numbers.length, new Set(all.numbers).size, all.last.next], [975, 975, 975, null]);
});

test("going past the first step is for paid plans, with a cursor we issued", async () => {
  const free = await server(null);
  assert.equal((await free(Q)).status, 200);
  assert.equal((await free(`${Q}&cursor=0.60`)).status, 403);
  const paid = await server();
  for (const bad of ["", "x", "60", "7.1", "9000.0", "0.9999"]) assert.equal((await paid(`${Q}&cursor=${bad}`)).status, 400, bad);
});

test("the progress line says what was and wasn't checked", async () => {
  const { describeCheck, addStep } = await load("lib/list-check.ts");
  const c = { checked: 60, of: 3420, failed: 0, next: "0.60", busy: false, capped: false, about: false };
  assert.equal(describeCheck(c, 4), "Checked 60 of 3,420 companies. 4 match so far.");
  assert.equal(describeCheck({ ...c, checked: 3420, next: null }, 1), "Checked all 3,420 companies. 1 matches.");
  assert.match(describeCheck({ ...c, busy: true, failed: 1 }, 0), /None match so far\. 1 company couldn’t be checked just now\. Paused/);
  assert.match(describeCheck({ ...c, checked: 5000, of: 5000, next: null, capped: true }, 9), /all 5,000 companies one search covers\. 9 match\. More than 5,000/);
  assert.deepEqual(addStep(c, { ...c, checked: 60, failed: 2, next: null }), { ...c, checked: 120, failed: 2, next: null });
  const { exportMessage } = await load("lib/list-export.ts");
  assert.equal(exportMessage(4, true, c), "Exported 4 companies to CSV, the matches so far: 60 of 3,420 checked");
  assert.equal(exportMessage(4, true, { ...c, next: null }), "Exported 4 companies to CSV");
});
