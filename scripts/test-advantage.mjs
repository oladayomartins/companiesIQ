// Advantage: learning from results, companies similar to clients and the
// territory view. Runs the real code against fakes; no network.   npm run test:advantage
import { test } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const DAY = 86_400_000;
const iso = (ago) => new Date(Date.now() - ago * DAY).toISOString();
const supabase = (db, user = { id: "u", email: "u@example.com" }) => ({
  getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true,
});
class CompaniesHouseError extends Error {
  constructor(m, status, kind) { super(m); Object.assign(this, { status, kind }); }
}
const house = (over = {}) => ({ CompaniesHouseError, canAffordLow: () => true, waitForLow: async () => true, isoDaysAgo: (n) => iso(n).slice(0, 10), getCompany: async () => { throw new Error("not expected"); }, ...over });

// ---- learning from results ------------------------------------------------------
const rules = await load("lib/outcome-rules.ts");
const result = (status, over = {}, ago = 1) => ({ status, changedAt: iso(ago), traits: { trade: "Bakeries", region: "Wales", age: "Under 2 years old", reason: { id: "new-owner", title: "New owner" }, ...over } });
const many = (n, make) => Array.from({ length: n }, make);

test("nothing is learned from too few results, or from one sort only", () => {
  assert.equal(rules.learnFrom([]).kinds, null);
  assert.equal(rules.learnFrom([...many(4, () => result("won")), ...many(5, () => result("bad_fit"))]).kinds, null, "nine");
  assert.equal(rules.learnFrom([...many(20, () => result("won")), ...many(2, () => result("bad_fit"))]).kinds, null, "two that failed");
  assert.ok(rules.learnFrom([...many(7, () => result("won")), ...many(3, () => result("bad_fit"))]).kinds);
});

test("contacted counts as no only after three weeks of silence", () => {
  const l = rules.learnFrom([result("contacted", {}, 5), result("contacted", {}, 22), result("replied")]);
  assert.deepEqual([l.decided, l.good, l.counts.contacted], [2, 1, 2]);
});

test("kinds that did better move up, worse move down, within limits, and rare ones are left out", () => {
  const { kinds } = rules.learnFrom([
    ...many(8, () => result("won", { trade: "Dentists", region: "Scotland" })), ...many(8, () => result("bad_fit", { trade: "Pubs", region: "Scotland" })),
    result("won", { trade: "Gyms" }), result("won", { trade: "Gyms" }), // two: not compared
  ]);
  const of = (label) => kinds.find((k) => k.label === label);
  assert.ok(of("Dentists").points > 5 && of("Pubs").points < -5);
  assert.equal(of("Gyms"), undefined);
  assert.ok(Math.abs(of("Scotland").points) <= 2, "close to average barely moves");
  assert.ok(kinds.every((k) => Math.abs(k.points) <= 12));
  const up = rules.fitFor({ trade: "Dentists", region: "Scotland", age: null, reason: null }, kinds);
  assert.ok(up.points > 0);
  assert.equal(up.note, "8 of your 8 leads in Dentists replied or became customers.");
  assert.equal(rules.fitFor({ trade: "Pubs", region: null, age: null, reason: null }, kinds).note, null, "a poor match is not announced");
  assert.deepEqual(rules.fitFor({ trade: "Dentists", region: null, age: null, reason: null }, null), { points: 0, note: null });
});

test("a status change is recorded once per company, with the company as it was, and New forgets it", async () => {
  const tables = { lead_outcomes: [], company_traits: [], company_signals: [], profiles: [{ id: "u", lens_profile: "accountancy" }] };
  const db = fakeDb(tables);
  const reads = [];
  const { recordOutcome, fillOutcomes, outcomesOf } = await load("lib/outcomes.ts", {
    "lib/supabase/server": supabase(db),
    "lib/companies-house": house({ getCompany: async (n, p) => (reads.push([n, p]), { number: n, name: "Acme", status: "active", sicCodes: ["86230"], address: { postcode: "LS1 1AA", locality: "Leeds" }, geo: { region: "Yorkshire & the Humber" }, incorporated: iso(200).slice(0, 10) }) }),
    "lib/lead-signals": {
      chunksOf: (xs) => [xs], storedSignals: async () => new Map(), saveSignals: async () => {},
      readSignals: async () => ({ trading: "Trading", tradingNote: "", checkedAt: iso(0), reasons: [{ id: "new-owner", date: iso(9), title: "New owner", detail: "", clause: "", source: "", rank: 78 }] }),
    },
  });
  await recordOutcome("u", "01234567", "contacted");
  await recordOutcome("u", "01234567", "won");
  await fillOutcomes("u");
  assert.equal(tables.lead_outcomes.length, 1);
  assert.deepEqual(reads, [["01234567", "low"]], "one low-priority look-up");
  const [o] = await outcomesOf(db, "u");
  assert.equal(o.status, "won");
  assert.equal(o.traits.region, "Yorkshire & the Humber");
  assert.equal(o.traits.age, "Under 2 years old");
  assert.equal(o.traits.reason.id, "new-owner");
  assert.match(o.traits.trade, /dental/i, "the trade itself, not its wide division");
  assert.equal(tables.lead_outcomes[0].lens, "accountancy");
  await recordOutcome("u", "01234567", "new");
  assert.equal(tables.lead_outcomes.length, 0);
});

// ---- similar to clients ---------------------------------------------------------
const look = await load("lib/lookalike-rules.ts");
const client = (over = {}) => ({ sicCodes: ["86230"], area: "LS", town: "LEEDS", formed: "2015-01-01", ...over });
const row = (number, over = {}) => ({ number, name: `Co ${number}`, status: "active", sicCodes: ["86230"], postcode: "M1 1AA", locality: "Manchester", region: "North West", incorporated: "1990-01-01", ...over });

test("clients are compared by real trades, area, town and age", () => {
  const s = look.sharedBy([client(), client({ town: "Leeds" }), client({ sicCodes: ["99999", "56101"], area: "M", town: null, formed: null })]);
  assert.deepEqual(s.trades.map((t) => [t.code, t.n]), [["86230", 2], ["56101", 1]], "dormant is not a trade");
  assert.deepEqual([s.areas[0], s.towns], [{ area: "LS", n: 2 }, ["Leeds"]]);
  assert.deepEqual(s.formed, { from: 2015, to: 2015 });
});

test("closest matches first, each saying why, without known or closed companies", () => {
  const s = look.sharedBy([client(), client(), client({ sicCodes: ["56101"], area: "M" })]);
  const out = look.rankLookalikes(s, [
    row("far", { postcode: "EH1 1AA" }), row("near", { postcode: "LS2 2BB", incorporated: "2015-06-01" }), row("near", {}), row("known"), row("shut", { status: "liquidation" }),
    row("food", { sicCodes: ["56101"], postcode: "L1 1AA" }), row("other", { sicCodes: ["01110"] }),
  ], new Set(["known"]));
  assert.deepEqual(out.map((o) => o.number), ["near", "far", "food"]);
  assert.deepEqual(out[0].why, ["Same trade as 2 of your clients", "Same postcode area as 2 of your clients", "Similar age"]);
  assert.deepEqual(out[1].why, ["Same trade as 2 of your clients"]);
  assert.ok(!("value" in out[0]), "no second score");
  assert.equal(look.rankLookalikes(s, many(500, (_, i) => row(String(i))), new Set()).length, 200);
});

const lookalikes = (tables, over = {}, find = async () => ({ total: 2, results: [row("hit"), row("mine")] })) =>
  load("lib/lookalikes.ts", {
    "lib/supabase/server": supabase(fakeDb(tables)), "lib/companies-house": house({ getCompany: async (n) => ({ number: n, name: n, status: "active", sicCodes: ["86230"], address: { postcode: "LS1 1AA", locality: "Leeds" }, incorporated: "2015-01-01" }), ...over }),
    "lib/data": { explore: find }, "lib/lead-signals": { chunksOf: (xs) => [xs], storedSignals: async () => new Map() },
  });
const base = () => ({
  watchlists: [{ id: "w", user_id: "u" }, { id: "x", user_id: "someone" }], prospect_lists: [{ id: "l", user_id: "u" }],
  watchlist_companies: [{ watchlist_id: "w", company_number: "c1", is_client: true }, { watchlist_id: "w", company_number: "seen", is_client: false }, { watchlist_id: "x", company_number: "theirs", is_client: true }],
  prospect_list_items: [{ list_id: "l", company_number: "c2", status: "won" }, { list_id: "l", company_number: "mine", status: "new" }], company_traits: [], lookalikes: [],
});

test("clients are marked clients and won leads, never another customer's", async () => {
  const m = await lookalikes(base());
  const { clients, known } = await m.clientsOf("u");
  assert.deepEqual([clients.sort(), [...known].sort()], [["c1", "c2"], ["c1", "c2", "mine", "seen"]]);
  assert.deepEqual(await m.makeLookalikes("u"), { ok: false, reason: "few-clients" });
});

test("pasted clients count for one list, are left out of it, and are not saved as clients", async () => {
  const tables = base();
  const m = await lookalikes(tables);
  const r = await m.makeLookalikes("u", ["p1", "p2"]);
  assert.deepEqual(r.list.companies.map((c) => c.number), ["hit"]);
  assert.equal(r.list.basis.clients, 4);
  assert.equal(tables.watchlist_companies.length, 3);
  assert.equal((await m.savedLookalikes("u")).companies.length, 1);
  assert.equal(await m.savedLookalikes("someone"), null);
});

test("a trade too big for one read is searched in the clients' towns, as work a customer is waiting for", async () => {
  const asked = [];
  const m = await lookalikes(base(), {}, async (p) => (asked.push(p), { total: p.location ? 10 : 9000, results: [row(p.location ?? "uk")] }));
  await m.makeLookalikes("u", ["p1"]);
  assert.deepEqual(asked.map((p) => p.location), [undefined, "Leeds"]);
  assert.ok(asked.every((p) => p.priority === "member" && p.status[0] === "active"));
});

test("a busy register is reported as busy, and nothing is overwritten", async () => {
  const tables = base();
  // Full before the clients are read, and full before the search.
  const none = async () => false;
  const room = async (_ms, _p, cost = 1) => cost === 1;
  for (const over of [{ waitForLow: none, canAffordLow: () => false }, { waitForLow: room }]) {
    const m = await lookalikes(tables, over);
    await assert.rejects(m.makeLookalikes("u", ["p1"]), (e) => e.kind === "deferred");
  }
  // Room, but the numbers are wrong: that is not called busy.
  const wrong = await lookalikes(tables, { getCompany: async () => { throw new CompaniesHouseError("no", 404, "not_found"); } });
  tables.company_traits.length = 0;
  assert.deepEqual(await wrong.makeLookalikes("u", ["p1"]), { ok: false, reason: "unread" });
  assert.equal(tables.lookalikes.length, 0);
});

// ---- territory ------------------------------------------------------------------
const terr = await load("lib/territory-rules.ts");

test("every trade code is a real one, and every seller type points at a trade", async () => {
  const { SIC_2007 } = await load("lib/sic-2007.ts");
  const real = new Set(SIC_2007.map(([c]) => c));
  for (const t of terr.TRADE_OPTIONS) for (const c of t.codes) assert.ok(real.has(c), `${t.key} ${c}`);
  const { PROFILE_BY_KEY } = await load("lib/lens.ts");
  for (const [profile, trade] of Object.entries(terr.SELLS)) assert.ok(PROFILE_BY_KEY[profile] && terr.tradeFor(trade), profile);
});

test("ten different towns for every region the app knows", async () => {
  const { ALL_REGIONS } = await load("lib/geography.ts");
  assert.deepEqual(Object.keys(terr.TOWNS).sort(), [...ALL_REGIONS].sort());
  for (const [r, towns] of Object.entries(terr.TOWNS)) assert.equal(new Set(towns).size, 10, r);
});

test("towns run from most new customers for each seller to fewest, unknown last", () => {
  const c = (n) => ({ n, about: false });
  const out = terr.rankTowns([
    { town: "Even", fresh: c(10), sellers: c(10) }, { town: "Waiting", fresh: c(500), sellers: null }, { town: "Open", fresh: c(30), sellers: c(10) },
    { town: "Nobody", fresh: c(5), sellers: c(0) }, { town: "Empty", fresh: c(0), sellers: c(0) },
  ]);
  assert.deepEqual(out.map((r) => [r.town, r.each]), [["Nobody", null], ["Open", 3], ["Even", 1], ["Empty", null], ["Waiting", null]]);
});

test("choices are checked, not trusted", () => {
  assert.equal(terr.readChoice("constructor", "accountants", "all"), null);
  assert.equal(terr.readChoice("Wales", "all", "cafes"), null);
  assert.equal(terr.readChoice("Wales", "accountants", "x"), null);
  assert.equal(terr.readChoice("Wales", "accountants", "all").to.key, "all");
});

test("a region is counted once, 20 requests, then read from storage", async () => {
  const tables = { territory_counts: [] };
  const asked = [];
  const m = await load("lib/territory.ts", {
    "lib/supabase/server": supabase(fakeDb(tables)), "lib/companies-house": house(),
    "lib/data": { explore: async (p) => (asked.push(p), { total: p.incorporatedFrom ? 12 : 4, results: [], about: false }) },
  });
  const choice = terr.readChoice("North West", "accountants", "cafes");
  assert.equal((await m.readTerritory(choice)).missing, 20);
  assert.deepEqual(await m.fillTerritory(choice), { left: 0 });
  assert.equal(asked.length, 20);
  assert.ok(asked.every((p) => p.priority === "member" && p.regions[0] === "North West" && p.status[0] === "active"));
  await m.fillTerritory(choice);
  assert.equal(asked.length, 20);
  const { rows, missing } = await m.readTerritory(choice);
  assert.deepEqual([missing, rows[0].each], [0, 3]);
  tables.territory_counts[0].read_at = iso(31);
  assert.equal((await m.readTerritory(choice)).missing, 1, "a month old is counted again");
});

test("when the register gets busy, what was counted is kept and the rest is left", async () => {
  const tables = { territory_counts: [] };
  let n = 0;
  const stubs = (over) => ({ "lib/supabase/server": supabase(fakeDb(tables)), "lib/companies-house": house(over), "lib/data": { explore: async () => { if (++n > 6) throw new CompaniesHouseError("busy", 429, "deferred"); return { total: 1, results: [] }; } } });
  const choice = terr.readChoice("Wales", "law", "all");
  const m = await load("lib/territory.ts", stubs({}));
  assert.deepEqual(await m.fillTerritory(choice), { left: 14 });
  assert.equal(tables.territory_counts.length, 6);
  const full = await load("lib/territory.ts", stubs({ waitForLow: async () => false }));
  assert.deepEqual(await full.fillTerritory(choice), { left: 14 });
});

test("both pages' actions need a sign-in and a paid plan", async () => {
  for (const [route, stub] of [["app/api/territory/route.ts", { "lib/territory": { fillTerritory: async () => assert.fail("ran") } }], ["app/api/lookalikes/route.ts", { "lib/lookalikes": { makeLookalikes: async () => assert.fail("ran") } }]]) {
    for (const [user, status] of [[null, 401], [{ id: "u" }, 403]]) {
      const { POST } = await load(route, { ...stub, "lib/supabase/server": supabase(fakeDb({}), user), "lib/access": { hasProAccess: async () => false }, "lib/companies-house": house() });
      assert.equal((await POST(new Request("https://x.test", { method: "POST", body: "{}" }))).status, status, route);
    }
  }
});
