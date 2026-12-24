// Public contract wins: the wrong company must never be credited, a shared total
// never shown as one firm's, and a failed day never ticked off.
// Runs the real code against fakes.   npm run test:contracts
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const { winnersOf } = await load("lib/contracts/parse.ts");
const { matchWinner, coreName } = await load("lib/contracts/match.ts");
const { valueText, dateText, covered } = await load("lib/contracts/display.ts");
const { readFilters, pageHref } = await load("lib/contracts/filters.ts");

const supplier = (over = {}) => ({ id: "s1", name: "Acme Ltd", roles: ["supplier"], address: { postalCode: "LS1 1AA" }, ...over });
const release = (over = {}) => ({
  ocid: "o1", id: "7fd5e636-3554-4ae3-a722-eca7348d5915-924870", date: "2026-12-16T18:00:00Z", buyer: { name: "LEEDS CITY COUNCIL" }, tender: { title: "Cleaning" },
  parties: [supplier()],
  awards: [{ id: "a1", status: "active", date: "2026-12-10T00:00:00Z", value: { amount: 50000, currency: "GBP" }, suppliers: [{ id: "s1" }] }],
  ...over,
});
const award = (over) => ({ ...release().awards[0], ...over });
const only = (r, s = "cf") => { const w = winnersOf(s, r); assert.equal(w.length, 1); return w[0]; };

// ---- reading notices -------------------------------------------------------------

test("a plain award is read in full, with a link to its notice", () => {
  const w = only(release());
  assert.deepEqual([w.name, w.postcode, w.valueGbp, w.winners, w.awardDate, w.publishedOn], ["Acme Ltd", "LS1 1AA", 50000, 1, "2026-12-10", "2026-12-16"]);
  assert.equal(w.noticeUrl, "https://www.contractsfinder.service.gov.uk/Notice/7fd5e636-3554-4ae3-a722-eca7348d5915");
  assert.equal(only(release({ id: "119466-2026" }), "fts").noticeUrl, "https://www.find-tender.service.gov.uk/Notice/119466-2026");
});

test("an award date after publication is treated as not given", () => {
  assert.equal(only(release({ awards: [award({ date: "2027-01-01T00:00:00Z" })] })).awardDate, null);
});

test("0, 1, foreign money and impossible sums are not values", () => {
  for (const value of [{ amount: 0, currency: "GBP" }, { amount: 1, currency: "GBP" }, { amount: 9000, currency: "EUR" }, { amount: 2e11, currency: "GBP" }, undefined])
    assert.equal(only(release({ awards: [award({ value })] })).valueGbp, null);
});

test("Find a Tender keeps the value and date on the contract", () => {
  const w = only(release({ awards: [award({ date: undefined, value: undefined })], contracts: [{ awardID: "a1", dateSigned: "2026-12-14T00:00:00Z", value: { amount: 800, currency: "GBP" } }] }), "fts");
  assert.deepEqual([w.valueGbp, w.awardDate], [800, "2026-12-14"]);
});

test("lots won by one firm are added; one unknown value makes the total unknown", () => {
  assert.equal(only(release({ awards: [award(), award({ id: "a2" })] })).valueGbp, 100000);
  assert.equal(only(release({ awards: [award(), award({ id: "a2", value: undefined })] })).valueGbp, null);
});

test("a cancelled award is not a win", () => assert.deepEqual(winnersOf("cf", release({ awards: [award({ status: "cancelled" })] })), []));

test("missing names and titles are skipped, not crashed on", () => {
  assert.deepEqual(winnersOf("cf", release({ parties: [supplier({ name: null })] })), []);
  assert.deepEqual(winnersOf("cf", release({ tender: {} })), []);
  assert.deepEqual(winnersOf("cf", { ocid: "x", id: "y", date: "2026-12-16T00:00:00Z" }), []);
});

// ---- matching --------------------------------------------------------------------

const winner = (over = {}) => ({ ...only(release()), ...over });
const co = (over = {}) => ({ number: "00000001", name: "ACME LIMITED", status: "active", postcode: "LS1 1AA", sicCodes: ["81210"], ...over });
const register = (...list) => ({ byNumber: async (n) => list.find((c) => c.number === n) ?? null, byName: async () => list });
const match = async (w, ...list) => { const m = await matchWinner(w, register(...list)); return m && [m.company.number, m.by]; };

test("names are compared without suffixes, punctuation or trading names", () => {
  assert.equal(coreName("The Acme & Sons Ltd. T/A Acme's"), "ACME AND SONS");
});

test("spacing in a name makes no difference", async () => {
  assert.deepEqual(await match(winner({ name: "JT Dove Ltd" }), co({ name: "J.T.DOVE,LIMITED" })), ["00000001", "name-postcode"]);
});

test("a given number counts when the name or postcode agrees", async () => {
  assert.deepEqual(await match(winner({ claimedNumber: "00000001", postcode: null }), co()), ["00000001", "number"]);
  assert.deepEqual(await match(winner({ claimedNumber: "00000001", name: "Old Trading Name" }), co()), ["00000001", "number"]);
});

test("a mistyped number is not believed: name and postcode decide", async () => {
  const wrong = co({ number: "00000009", name: "ASHINGTON ESTATES LIMITED", postcode: "NE1 1AA" });
  assert.deepEqual(await match(winner({ claimedNumber: "00000009" }), wrong, co()), ["00000001", "name-postcode"]);
  assert.equal(await match(winner({ claimedNumber: "00000009", postcode: null }), wrong, co()), null);
});

test("the name alone is never enough", async () => {
  assert.equal(await match(winner({ postcode: null }), co()), null);
  assert.equal(await match(winner(), co({ postcode: "M1 1AA" })), null);
});

test("two possible companies, or a dissolved one, is no match", async () => {
  assert.equal(await match(winner(), co(), co({ number: "00000002", name: "ACME LLP" })), null);
  assert.equal(await match(winner({ claimedNumber: "00000001" }), co({ status: "dissolved" })), null);
});

// ---- what the reader sees ----------------------------------------------------------

test("a shared total always says it is shared", () => {
  assert.deepEqual(valueText({ value_gbp: 800_000_000, winners: 12 }), { main: "£800m", note: "shared by 12 winners" });
  assert.deepEqual(valueText({ value_gbp: null, winners: 1 }), { main: "Not given", note: null });
  assert.deepEqual([999, 95_550, 999_600, 1_250_000, 2e9].map((v) => valueText({ value_gbp: v, winners: 1 }).main), ["£999", "£96k", "£1m", "£1.3m", "£2bn"]);
});

test("a publication date is never passed off as an award date", () => {
  assert.match(dateText({ award_date: null, published_on: "2026-12-16" }).note, /award date not given/);
});

test("unknown filters fall back, and page links keep the rest", () => {
  assert.deepEqual(readFilters({ sector: "Nope", days: "7", min: "5", page: "-2" }), { sector: null, region: null, min: null, days: 30, smaller: false, page: 1 });
  const f = readFilters({ sector: "Construction", days: "90", min: "100000", smaller: "1" });
  assert.equal(pageHref(f, 2), "/app/contracts?sector=Construction&min=100000&days=90&smaller=1&page=2");
});

// ---- the daily job -----------------------------------------------------------------

const realFetch = globalThis.fetch;
const log = console.error;
beforeEach(() => { console.error = () => {}; });
afterEach(() => { globalThis.fetch = realFetch; console.error = log; });

class CompaniesHouseError extends Error { constructor(kind) { super(kind); this.kind = kind; } }
const NOW = new Date("2026-12-17T05:35:00Z");
const DAY = "2026-12-16";

/** Every day but DAY is already collected. */
async function job({ answer, getCompany = async () => ({ ...co(), address: { postcode: "LS1 1AA" } }), waitForLow = async () => true, search, fail, tables = {} }) {
  tables.contract_wins ??= [];
  tables.contract_days ??= Array.from({ length: 90 }, (_, i) => new Date(NOW - (i + 1) * 864e5).toISOString().slice(0, 10)).filter((d) => d !== DAY).flatMap((day) => ["fts", "cf"].map((source) => ({ source, day })));
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return answer(url); };
  const { collectContractWins } = await load("lib/contracts/collect.ts", {
    "lib/supabase/server": { getSupabaseAdmin: () => fakeDb(tables, { fail: new Set(fail) }) },
    "lib/companies-house": { CompaniesHouseError, getCompany, waitForLow, searchCompanies: search ?? (async () => ({ total: 1, results: [{ ...co(), sicCodes: [] }] })) },
  });
  const run = await collectContractWins({ now: NOW });
  return { run, tables, asked, ticked: tables.contract_days.filter((d) => d.day === DAY).map((d) => d.source) };
}
const isFts = (u) => u.includes("find-tender");
const feed = (r) => () => Response.json({ releases: [r] });
const none = () => Response.json({ releases: [] });

test("a day is collected once: a win in both services is one row, and a second run asks for nothing", async () => {
  const first = await job({ answer: (u) => Response.json({ releases: [release({ ocid: isFts(u) ? "f" : "c", id: isFts(u) ? "1-2026" : release().id })] }) });
  assert.equal(first.tables.contract_wins.length, 1);
  const w = first.tables.contract_wins[0];
  assert.deepEqual([w.company_number, w.won_on, w.region, w.buyer, w.matched_by], ["00000001", "2026-12-10", "Yorkshire & the Humber", "Leeds City Council", "name-postcode"]);
  assert.ok(w.sector, "the sector comes from the company's profile");
  assert.deepEqual(first.ticked, ["fts", "cf"]);
  const again = await job({ answer: none, tables: first.tables });
  assert.equal(again.asked.length, 0);
});

test("every page of a day is read", async () => {
  const { tables } = await job({
    answer: (u) => (isFts(u) ? none() : u.includes("cursor=2") ? feed(release({ ocid: "o2", tender: { title: "Catering" } }))() : Response.json({ releases: [release()], links: { next: `${u}&cursor=2` } })),
  });
  assert.equal(tables.contract_wins.length, 2);
});

test("a next page on another site is refused", async () => {
  const { asked, ticked } = await job({ answer: (u) => (isFts(u) ? none() : Response.json({ releases: [], links: { next: "https://example.com/x" } })) });
  assert.ok(asked.every((u) => !u.includes("example.com")));
  assert.deepEqual(ticked, ["fts"]);
});

test("one service refusing leaves its day open and doesn't stop the other", async () => {
  const { run, ticked } = await job({ answer: (u) => (isFts(u) ? new Response("slow down", { status: 429 }) : feed(release())()) });
  assert.deepEqual([run.failed, run.left, ticked], [1, 1, ["cf"]]);
});

test("Companies House busy: the day stays open for the next run, and it isn't an error", async () => {
  for (const over of [{ waitForLow: async () => false }, { getCompany: async () => { throw new CompaniesHouseError("rate_limited"); } }]) {
    const { run, ticked } = await job({ answer: feed(release()), ...over });
    assert.deepEqual([run.failed, run.left, ticked], [0, 2, []]);
  }
});

test("a database failure never ticks the day off", async () => {
  const { run, ticked } = await job({ answer: feed(release()), fail: ["contract_wins.upsert"] });
  assert.equal(run.failed, 2);
  assert.deepEqual(ticked, []);
});

const NAMES = ["ACORN", "BIRCH", "CEDAR", "DOGWOOD", "ELDER", "FERN"];
const manyWins = () => Response.json({ releases: NAMES.map((n, i) => release({ ocid: `o${i}`, tender: { title: n }, parties: [supplier({ name: `${n} LTD` })] })) });

test("a day needing more lookups than one run may make is finished by later runs", async () => {
  let budget = 0;
  const lookups = [];
  const tables = {};
  const go = () =>
    job({
      tables,
      answer: (u) => (isFts(u) ? none() : manyWins()),
      waitForLow: async () => budget-- > 0,
      search: async (name) => { lookups.push(name); return { total: 1, results: [{ number: String(1 + NAMES.indexOf(name.split(" ")[0])).padStart(8, "0"), name, status: "active", postcode: "LS1 1AA", sicCodes: ["41201"] }] }; },
    });
  budget = 4;
  const first = await go();
  assert.deepEqual([first.run.failed, first.ticked, tables.contract_wins.length], [0, ["fts"], 4], "what was matched is kept");
  budget = 4;
  const second = await go();
  assert.deepEqual([second.ticked.sort(), tables.contract_wins.length], [["cf", "fts"], 6]);
  assert.equal(lookups.length, 6, "nothing is looked up twice");
  assert.equal(tables.contract_days.find((d) => d.source === "cf" && d.day === DAY).linked, 6);
});

test("the newest day comes first, and one bad day doesn't hold up the days behind it", async () => {
  const { run, asked, tables } = await job({ tables: { contract_days: [] }, answer: (u) => (u.includes(`From=${DAY}`) && !isFts(u) ? new Response("", { status: 500 }) : none()) });
  assert.ok(asked[0].includes(DAY) && asked[2].includes("2026-12-15"));
  assert.deepEqual([run.failed, run.left], [1, 1]);
  assert.equal(tables.contract_days.length, 179);
});

test("a service that keeps failing is left alone after two days", async () => {
  const { asked } = await job({ tables: { contract_days: [] }, answer: (u) => (isFts(u) ? new Response("", { status: 503 }) : none()) });
  assert.equal(asked.filter(isFts).length, 2);
});

test("the page only claims the unbroken days both services have", () => {
  const days = (source, ...d) => d.map((n) => ({ source, day: `2026-12-${n}` }));
  assert.deepEqual(covered([...days("fts", "23", "22", "21", "19"), ...days("cf", "22", "21", "20", "19")]), { from: "2026-12-21", to: "2026-12-22" });
  assert.equal(covered(days("fts", "23")), null);
});
