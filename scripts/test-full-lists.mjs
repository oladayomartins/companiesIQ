// What a paid search delivers: the whole list, a CSV worth having, a prospect
// list that keeps everything, and the same words finding the same companies in
// every search box. Runs the real code against fakes.   npm run test:lists
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const { NextRequest } = await import("next/server.js");
const realFetch = globalThis.fetch;
const realError = console.error;
const realWarn = console.warn;
let register, asked, headers;

beforeEach(() => {
  asked = [];
  headers = {};
  register = () => ({ hits: 0, items: [] });
  console.error = console.warn = () => {};
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    asked.push(u);
    const body = register(u);
    return typeof body === "number" ? new Response("{}", { status: body }) : Response.json(body, { headers });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  console.warn = realWarn;
});

const company = (i, over = {}) => ({
  company_number: String(10_000_000 + i), company_name: `CO ${i} LTD`, company_status: "active", date_of_creation: "2020-01-01", sic_codes: ["41202"],
  registered_office_address: { address_line_1: `${i} High Street`, locality: "Manchester", postal_code: "M1 1AA" }, ...over,
});
const many = (n, from = 0) => Array.from({ length: n }, (_, i) => company(from + i));
const USER = { id: "u1", email: "u1@example.com" };
const stubs = (db, user = USER) => ({
  "lib/supabase/server": { getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true },
});
const PAID = { subscriptions: [{ user_id: "u1", plan: "analyst", status: "active" }] };
const exportList = async (qs, { tables = PAID, user = USER } = {}) => {
  const { GET } = await load("app/api/search/export/route.ts", stubs(fakeDb({ ...tables }), user));
  const res = await GET(new NextRequest(`https://x.test/api/search/export?${qs}`));
  return { status: res.status, body: await res.json() };
};
const details = async (numbers, tables, opts) => {
  const { POST } = await load("app/api/companies/list-details/route.ts", stubs(fakeDb({ ...PAID, ...tables }, opts)));
  const res = await POST(new NextRequest("https://x.test/x", { method: "POST", body: JSON.stringify({ numbers }) }));
  return { status: res.status, body: await res.json() };
};

// ---- one reading of the words --------------------------------------------------

test("words: a trade in a town is a sector and a location, not a company name", async () => {
  const { textSearchParams } = await load("lib/search-query.ts");
  const read = (q) => textSearchParams(q).toString();
  assert.equal(read("construction companies in Manchester"), "sector=Construction&location=Manchester&status=active");
  assert.equal(read("new construction companies in Birmingham"), "sector=Construction&location=Birmingham&status=active&incorporated=30d");
  assert.equal(read("construction companies in the North West"), "sector=Construction&region=North+West&status=active");
  assert.equal(read("monzo"), "q=monzo");
  assert.equal(read("New Look"), "q=new+look");
  assert.equal(read(""), "");
});

test("export: refuses filters it can't apply instead of ignoring them", async () => {
  register = () => ({ hits: 1, items: [company(1)] });
  for (const f of ["accountsOverdue=1", "nationality=French", "minTurnover=1000", "hasAccounts=1"]) {
    assert.equal((await exportList(`sector=Construction&${f}`)).status, 400, f);
  }
  assert.equal((await exportList("sector=Construction&minTurnover=0")).status, 200);
});

// ---- the town itself -----------------------------------------------------------

test("towns: same-named places elsewhere and street names are not the town", async () => {
  const { inTown } = await load("lib/town.ts");
  const is = (town, address, region) => inTown(town)({ address, region });
  assert.ok(is("Newport", "1 Commercial Street, Newport, NP20 1AA", "Wales"));
  assert.ok(!is("Newport", "10a St John Street, Newport Pagnell, MK16 8HJ", "South East"));
  assert.ok(!is("Newport", "137 Carisbrooke Road, Newport, Isle Of Wight, PO30 1DD", "South East"));
  assert.ok(!is("Newport", "389 Newport Road, Cardiff, CF24 1TP", "Wales"));
  assert.ok(is("Newport", "1 Newport Road, Newport, NP20 1AA", "Wales"));
  assert.ok(!is("Manchester", "Mansion House, Manchester Road, Altrincham, WA14 4RW", "North West"));
  assert.ok(is("London", "Flat 1, 51 Morland Road, London, CR0 6HA", "South East"));
  assert.ok(!is("London", "23a London Road, Peterborough, PE2 8AN", "East of England"));
  for (const a of ["Newcastle-Upon-Tyne", "Newcastle, Upon Tyne"]) assert.ok(is("Newcastle upon Tyne", `8 Blackthorn Close, ${a}, NE5 3QY`, "North East"));
  assert.ok(is("Newport", undefined, "Unknown"), "can't tell, so kept");
  assert.ok(inTown("Newport", ["South East"])({ address: "Newport, Isle Of Wight", region: "South East" }), "a region ticked by hand wins");
});

test("towns: Milton Keynes is one place, not a company name in Milton", async () => {
  const { textSearchParams } = await load("lib/search-query.ts");
  assert.equal(textSearchParams("care companies in Milton Keynes").get("location"), "Milton Keynes");
  assert.equal(textSearchParams("construction in Newcastle upon Tyne").get("q"), null);
});

const pagnell = (i) => company(i, { registered_office_address: { address_line_1: "1 High Street", locality: "Newport Pagnell", postal_code: "MK16 8HJ" } });
const newport = (i) => company(i, { registered_office_address: { address_line_1: "1 High Street", locality: "Newport", postal_code: "NP20 1AA" } });
const page = async (qs) => {
  const { GET } = await load("app/api/search/route.ts", stubs(fakeDb({ ...PAID })));
  return (await GET(new NextRequest(`https://x.test/api/search?${qs}`))).json();
};

test("towns: count, pages and export agree", async () => {
  const all = Array.from({ length: 200 }, (_, i) => (i % 4 ? newport(i) : pagnell(i)));
  register = () => ({ hits: 200, items: all });
  const one = await page("location=Newport&sector=Construction");
  const four = await page("location=Newport&sector=Construction&start=120");
  assert.deepEqual([one.total, one.results.length, four.results.length], [150, 40, 30]);
  assert.equal((await exportList("location=Newport&sector=Construction")).body.results.length, 150);
});

test("towns: past 1,000 matches the total is an estimate, and says so", async () => {
  register = (u) => {
    const start = Number(u.searchParams.get("start_index") ?? 0);
    const n = Math.min(Number(u.searchParams.get("size")), 4000 - start);
    return { hits: 4000, items: Array.from({ length: n }, (_, i) => ((start + i) % 4 ? newport(start + i) : pagnell(start + i))) };
  };
  const first = await page("location=Newport");
  assert.deepEqual([first.total, first.about, first.scan, first.results.length], [3000, true, 4000, 30]);
  assert.equal((await page("location=Newport&start=1200")).results.length, 30);
  const { body } = await exportList("location=Newport"); // reads all 4,000, so it's exact
  assert.deepEqual([body.total, body.results.length, body.capped], [3000, 3000, false]);
});

// ---- the whole list ------------------------------------------------------------

test("export: 876 matches come back as 876 companies, in one register request", async () => {
  register = (u) => ({ hits: 876, items: many(Math.min(876, Number(u.searchParams.get("size")))) });
  const { status, body } = await exportList("sector=Construction&location=Manchester&status=active");
  assert.equal(status, 200);
  assert.equal(body.results.length, 876);
  assert.equal(body.capped, false);
  assert.equal(asked.length, 1);
  assert.equal(body.results[0].address, "0 High Street, Manchester, M1 1AA");
});

test("export: more matches than a list can hold is said, not hidden", async () => {
  register = (u) => ({ hits: 9466, items: many(Number(u.searchParams.get("size"))) });
  const { body } = await exportList("sector=Construction&location=Manchester");
  assert.deepEqual([body.total, body.results.length, body.capped], [9466, 5000, true]);
});

test("export: a town with its region, or a SIC code with its sector, is not cut to a sample", async () => {
  register = (u) => ({ hits: 300, items: many(Math.min(300, Number(u.searchParams.get("size")))) });
  assert.equal((await exportList("location=Manchester&region=North+West")).body.results.length, 300);
  const r = await exportList("sector=Construction&sic=41202&location=Manchester");
  assert.equal(r.body.results.length, 300);
  assert.deepEqual(asked.at(-1).searchParams.getAll("sic_codes"), ["41202"]);
  assert.equal((await exportList("sector=Technology&sic=41202")).body.total, 0);
});

test("export: a region list missing one town fails rather than arriving short", async () => {
  register = (u) => (u.searchParams.get("location") === "Cumbria" ? 500 : { hits: 5, items: many(5) });
  assert.equal((await exportList("region=North+West&sector=Construction")).status, 502);
});

test("export: name searches page through, without repeats", async () => {
  register = (u) => {
    const start = Number(u.searchParams.get("start_index"));
    return { total_results: 10_000, items: Array.from({ length: 100 }, (_, i) => ({ company_number: String(20_000_000 + Math.max(0, start - 1) + i), title: "DIGITAL", company_status: "active" })) };
  };
  const { body } = await exportList("q=digital");
  assert.equal(asked.length, 5);
  assert.equal(new Set(body.results.map((r) => r.number)).size, body.results.length);
  assert.equal(body.capped, true);
});

test("export: refused while the shared Companies House budget is low", async () => {
  headers = { "x-ratelimit-remain": "100", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 200) };
  register = () => ({ total_results: 400, items: [] });
  const r = await exportList("q=digital"); // the first answer reveals the budget
  assert.equal(r.status, 503);
  assert.equal(asked.length, 1);
});

test("export: paid plans only", async () => {
  assert.equal((await exportList("q=x", { user: null })).status, 401);
  assert.equal((await exportList("q=x", { tables: {} })).status, 403);
  assert.equal((await exportList("")).status, 400);
  assert.equal(asked.length, 0);
});

// ---- directors and contacts ----------------------------------------------------

const officers = { items: [
  { name: "SMITH, Jane", officer_role: "director" },
  { name: "OLD, Bob", officer_role: "director", resigned_on: "2020-01-01" },
  { name: "PAPER, Sec", officer_role: "secretary" },
] };

test("details: current directors only, and only for lists of 100 or fewer", async () => {
  register = () => officers;
  const small = await details(["10000001"], {});
  assert.equal(small.body.directors, true);
  assert.equal(small.body.details["10000001"].directors.length, 1);
  assert.match(small.body.details["10000001"].directors[0], /Jane/i);
  asked = [];
  const big = await details(many(101).map((c) => c.company_number), {});
  assert.equal(big.body.directors, false);
  assert.equal(asked.length, 0);
});

test("details: half a list of directors is no list of directors", async () => {
  register = (u) => (u.pathname.includes("10000002") ? 500 : officers);
  const r = await details(["10000001", "10000002"], {});
  assert.equal(r.status, 200);
  assert.equal(r.body.directors, false);
});

const contact = (n, email) => ({ company_number: n, website: { url: `https://${n}.example` }, emails: [{ value: email }], phones: [] });

test("details: contacts are only those this customer looked up, minus opt-outs", async () => {
  register = () => 404;
  const tables = {
    contact_lookups: [{ user_id: "u1", company_number: "10000001" }, { user_id: "u1", company_number: "10000002" }, { user_id: "other", company_number: "10000003" }],
    company_contacts: [contact("10000001", "hi@one.example"), contact("10000002", "stop@two.example"), contact("10000003", "no@three.example")],
    contact_suppressions: [{ value: "stop@two.example" }],
  };
  const { body } = await details(["10000001", "10000002", "10000003"], tables);
  assert.equal(body.details["10000001"].email, "hi@one.example");
  assert.equal(body.details["10000002"].email, undefined);
  assert.equal(body.details["10000003"], undefined);
  const unsure = await details(["10000001"], tables, { fail: new Set(["contact_suppressions.select"]) });
  assert.equal(unsure.body.details["10000001"]?.email, undefined, "opt-outs unreadable, so nothing is shown");
});

// ---- the file ------------------------------------------------------------------

test("csv: address in, empty columns out, and names can't run as formulas", async () => {
  const { listCsv } = await load("lib/list-export.ts");
  const row = { number: "01", name: "=HYPERLINK(1)", status: "active", address: "1 High St, Leeds", sicCodes: ["41202", "43210"] };
  const [head, line] = listCsv([row], { directors: true, details: { "01": { directors: ["A B", "C D"], phone: "+44 161 000 0000" } } }).split("\n");
  assert.ok(head.includes("Registered address") && head.includes("Directors") && head.includes("Phone"));
  assert.ok(!head.includes("Email") && !head.includes("Website"));
  assert.ok(line.startsWith("'=HYPERLINK") && line.includes('"1 High St, Leeds"') && line.includes("A B; C D") && line.endsWith("+44 161 000 0000"));
});

// ---- prospect lists --------------------------------------------------------------

test("prospect lists: a 1,000-company save keeps every company, and long lists read back whole", async () => {
  const tables = { prospect_lists: [{ id: "l1", user_id: "u1", name: "L", created_at: "2026-01-01" }], prospect_list_items: many(700, 5000).map((c) => ({ list_id: "l1", company_number: c.company_number })) };
  const { addProspectsBulk, getProspectList } = await load("lib/prospects.ts", stubs(fakeDb(tables)));
  const r = await addProspectsBulk({ listId: "l1", companies: many(1000).map((c) => ({ number: c.company_number })) });
  assert.equal(r.added, 1000);
  assert.equal((await getProspectList("l1")).items.length, 1700);
});
