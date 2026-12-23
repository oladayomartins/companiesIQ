// Daily use: lead tracking, opening messages and client risk alerts. Runs the
// real code against fakes; no network.   npm run test:daily
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const DAY = 86_400_000;
const iso = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
const { NextRequest, NextResponse } = await import("next/server.js");
const req = (path, method, body) => new NextRequest(`https://x.test${path}`, { method, body: JSON.stringify(body) });
const supabase = (db, user = { id: "u", email: "u@example.com" }) => ({
  getSupabaseAdmin: () => db, getSupabaseServer: async () => db, getCurrentUser: async () => user, isSupabaseConfigured: () => true,
});
const access = (over = {}) => ({ hasProAccess: async () => true, watchlistLimit: async () => 1, WATCHLIST_COMPANY_LIMIT: 50, ...over });

// ---- lead tracking ------------------------------------------------------------
const lead = (over = {}) => ({ list_id: "l1", company_number: "01234567", company_name: "Acme", sector: null, region: null, score: 40, note: null, status: "new", follow_up_on: null, added_at: iso(3), ...over });

test("a lead's status, date and note are each saved on their own", async () => {
  const db = { prospect_list_items: [lead({ note: "keep me" })] };
  const later = [];
  const { PATCH } = await load("app/api/prospects/items/route.ts", { "next/server": { NextRequest, NextResponse, after: (fn) => later.push(fn) }, "lib/supabase/server": supabase(fakeDb(db)), "lib/access": access() });
  const patch = async (b) => (await PATCH(req("/x", "PATCH", { listId: "l1", companyNumber: "01234567", ...b }))).status;
  assert.equal(await patch({ status: "contacted" }), 200);
  const row = db.prospect_list_items[0];
  assert.deepEqual([row.status, row.note, row.follow_up_on], ["contacted", "keep me", null]);
  assert.ok(row.status_at, "when it changed is kept, for learning what worked");
  assert.deepEqual(db.lead_outcomes.map((o) => [o.user_id, o.company_number, o.status]), [["u", "01234567", "contacted"]]);
  assert.equal(await patch({ followUpOn: "2027-01-05" }), 200);
  assert.equal(await patch({ note: "  Ask for Sam " }), 200);
  assert.deepEqual([row.status, row.note, row.follow_up_on], ["contacted", "Ask for Sam", "2027-01-05"]);
  assert.equal(await patch({ followUpOn: null, note: "" }), 200);
  assert.deepEqual([row.note, row.follow_up_on], [null, null]);
  for (const bad of [{ status: "maybe" }, { followUpOn: "0202-01-05" }, { followUpOn: "2027-02-30" }, { note: "x".repeat(2001) }, {}]) assert.equal(await patch(bad), 400, JSON.stringify(bad).slice(0, 40));
  assert.equal(await patch({ companyNumber: "99999999", status: "won" }), 400, "nothing saved is not reported as saved");
  assert.deepEqual([later.length, db.lead_outcomes.length], [1, 1], "only a saved status change is learned from");
});

test("tracking needs a paid plan and a sign-in", async () => {
  const go = async (user, paid) => {
    const db = { prospect_list_items: [lead()] };
    const { PATCH } = await load("app/api/prospects/items/route.ts", { "lib/supabase/server": supabase(fakeDb(db), user), "lib/access": access({ hasProAccess: async () => paid }) });
    const { status } = await PATCH(req("/x", "PATCH", { listId: "l1", companyNumber: "01234567", status: "won" }));
    assert.equal(db.prospect_list_items[0].status, "new");
    return status;
  };
  assert.equal(await go(null, false), 401);
  assert.equal(await go({ id: "u" }, false), 403);
});

test("follow-ups: due today or earlier, from every list, never a bad fit", async () => {
  const today = "2027-03-10";
  const db = { prospect_list_items: [
    lead({ company_number: "a", follow_up_on: "2027-03-10" }), lead({ company_number: "b", list_id: "l2", follow_up_on: "2027-03-01", status: "replied" }),
    lead({ company_number: "c", follow_up_on: "2027-03-11" }), lead({ company_number: "d", follow_up_on: "2027-03-01", status: "bad_fit" }), lead({ company_number: "e" }),
  ] };
  const { getDueProspects } = await load("lib/prospects.ts", { "lib/supabase/server": supabase(fakeDb(db)) });
  const due = await getDueProspects([{ id: "l1", name: "One" }, { id: "l2", name: "Two" }], today);
  assert.deepEqual(due.map((d) => `${d.companyNumber}:${d.listName}`).sort(), ["a:One", "b:Two"]);
});

test("today is the date in the UK, not in UTC", async () => {
  const { ukToday } = await load("lib/lead-status.ts");
  assert.equal(ukToday(new Date("2027-06-30T23:30:00Z")), "2027-07-01");
  assert.equal(ukToday(new Date("2027-01-31T23:30:00Z")), "2027-01-31");
});

test("the CSV carries tracking, and a note cannot run as a formula", async () => {
  const { itemsToCsv } = await load("lib/prospects.ts", { "lib/supabase/server": supabase(null) });
  const [head, row] = itemsToCsv([{ companyNumber: "01234567", companyName: "Acme", sector: null, region: null, score: 4, note: "=HYPERLINK(1)", status: "bad_fit", followUpOn: "2027-01-05", addedAt: "2026-12-01T00:00:00Z" }]).split("\n");
  assert.match(head, /^Company name,Company number,Status,Follow up,Note,/);
  assert.equal(row, "Acme,01234567,Bad fit,2027-01-05,'=HYPERLINK(1),,,4,2026-12-01");
});

// ---- opening message ----------------------------------------------------------
const R = await load("lib/report-brief.ts");
const company = (over = {}) => ({ number: "1", name: "Acme Ltd", status: "active", incorporated: iso(500), sicCodes: [], classifications: [], address: { locality: "Leeds" }, accounts: { nextDue: iso(-40), overdue: false }, ...over });
const person = { name: "Sam Lee", first: "Sam", role: "The only director", since: iso(500), why: "" };
const open = (c, over = {}) => {
  const reasons = R.buildReasons({ company: c, officers: [], filings: [], charges: [], pscs: [] }, null, "accountancy");
  return R.suggestOpening({ company: c, reasons, people: [person], profileKey: "accountancy", warning: null, ...over });
};

test("the review's example: first accounts due, asked about plainly, with its source", () => {
  const o = open(company());
  assert.match(o.message, /^Hello Sam,/);
  assert.match(o.message, /Acme Ltd has its first accounts due by /);
  assert.match(o.call, /Do you have someone preparing them\?$/);
  assert.deepEqual(o.facts.map((f) => f.source), ["Companies House", "Companies House"]);
  assert.match(o.facts[0].text, /Due by /);
  assert.doesNotMatch(open(company({ accounts: { nextDue: iso(-40), overdue: false, lastMadeUpTo: iso(300) } })).message, /first accounts/);
});

test("no message for a company that is closed, inactive or in difficulty, and never opens with bad news", () => {
  assert.equal(open(company({ status: "dissolved" })), null);
  assert.equal(open(company({ status: "liquidation" })), null);
  assert.equal(open(company(), { warning: "Filings are years late" }), null);
  const late = open(company({ accounts: { nextDue: iso(20), overdue: true } }));
  assert.doesNotMatch(late.message + late.call, /overdue|late/i);
  assert.match(late.facts[0].text, /Leeds/, "the town is the fact it relies on instead");
});

// ---- client risk --------------------------------------------------------------
const C = await load("lib/client-risk.ts");
const notice = (ago) => ({ id: `g${ago}`, date: iso(ago), type: "GAZ1", label: "Gazette notice compulsory" });
const profile = (over = {}) => ({ name: "Acme Ltd", status: "active", closedOn: null, accountsDue: iso(-100), accountsLate: false, statementDue: iso(-50), statementLate: false, checkedOn: iso(1), ...over });

test("the review's example reads as one sentence", () => {
  const w = C.clientWarnings([notice(3)], profile({ accountsLate: true, accountsDue: iso(5) }));
  assert.match(C.warningSentence("Acme Ltd", w), /^Acme Ltd has received a strike-off notice \(.+\) and is late filing its accounts \(due .+\)\.$/);
});

test("a stopped strike-off is not a warning; a closed company says only that", () => {
  assert.deepEqual(C.clientWarnings([{ id: "d", date: iso(1), type: "DISS40", label: "Compulsory strike-off action has been discontinued" }, notice(20)], profile()), []);
  assert.deepEqual(C.clientWarnings([notice(20)], profile({ status: "dissolved", accountsLate: true })).map((w) => w.id), ["closed"]);
  assert.deepEqual(C.clientWarnings([], profile({ status: "liquidation" })).map((w) => w.id), ["insolvent"]);
});

test("a warning is told once, and again only if it comes back", () => {
  const late = C.clientWarnings([], profile({ accountsLate: true, accountsDue: "2026-01-01" }));
  assert.equal(C.newWarnings(late, []).length, 1);
  assert.equal(C.newWarnings(late, late).length, 0);
  assert.equal(C.newWarnings(C.clientWarnings([], profile({ accountsLate: true, accountsDue: "2027-01-01" })), late).length, 1);
});

test("the profile is read only when it could have changed", () => {
  const today = iso(0);
  assert.equal(C.needsProfile(null, false, today), true);
  assert.equal(C.needsProfile(profile(), false, today), false);
  assert.equal(C.needsProfile(profile(), true, today), true);
  assert.equal(C.needsProfile(profile({ checkedOn: iso(7) }), false, today), true);
  assert.equal(C.needsProfile(profile({ accountsDue: iso(1) }), false, today), true, "a deadline has passed since");
  assert.equal(C.needsProfile(profile({ accountsDue: iso(30), accountsLate: true }), false, today), false, "already known to be late");
});

test("company numbers are found in pasted rows", () => {
  const r = C.readCompanyNumbers("Acme Ltd\t01234567\nsc123456, 1234567\n\nBeta Ltd, 0207 946 0000\n01234567");
  assert.deepEqual(r.numbers, ["01234567", "SC123456"]);
  assert.deepEqual(r.unread, ["Beta Ltd, 0207 946 0000"]);
});

test("adding clients keeps to the plan's limit and marks those already watched", async () => {
  const rows = Array.from({ length: 48 }, (_, i) => ({ watchlist_id: "w", company_number: String(10000000 + i), added_at: iso(9), is_client: false }));
  const db = { watchlists: [{ id: "w", user_id: "u" }], watchlist_companies: rows };
  const { addClients } = await load("lib/watchlist.ts", { "lib/supabase/server": supabase(fakeDb(db)), "lib/access": access() });
  assert.deepEqual(await addClients(["10000000", "20000001", "20000002", "20000003"]), { ok: true, added: 2, marked: 1, noRoom: 1 });
  assert.equal(db.watchlist_companies.length, 50);
  assert.equal(db.watchlist_companies.filter((r) => r.is_client).length, 3);
  assert.equal(db.watchlist_companies[0].added_at, iso(9), "watched since the same day as before");
  const free = await load("lib/watchlist.ts", { "lib/supabase/server": supabase(fakeDb(db)), "lib/access": access({ watchlistLimit: async () => 0 }) });
  assert.equal((await free.addClients(["1"])).reason, "plan");
});

// ---- the daily job ------------------------------------------------------------
const realFetch = globalThis.fetch;
const realError = console.error;
let mail, mailStatus, asked, filings, profiles;
beforeEach(() => {
  mail = []; mailStatus = 200; asked = []; filings = {}; profiles = {};
  Object.assign(process.env, { RESEND_API_KEY: "k", ALERTS_FROM_EMAIL: "a@example.com", COMPANIES_HOUSE_API_KEY: "ch" });
  console.error = () => {};
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.host === "api.resend.com") {
      mail.push(JSON.parse(init.body));
      return Response.json({ id: "1" }, { status: mailStatus });
    }
    const [, , number, part] = u.pathname.split("/");
    asked.push(`${number}${part ? "/filings" : ""}`);
    assert.equal(init.next.revalidate, 0, "read live, not from the shared cache");
    if (part) return Response.json({ items: filings[number] ?? [] });
    const p = profiles[number];
    return typeof p === "number" ? new Response("{}", { status: p }) : Response.json({ company_number: number, company_name: `CO ${number}`, company_status: "active", ...p });
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

const jobDb = () => ({
  watchlists: [{ id: "w", user_id: "team" }],
  watchlist_companies: [{ watchlist_id: "w", company_number: "1", added_at: iso(0), is_client: true }, { watchlist_id: "w", company_number: "2", added_at: iso(0), is_client: false }],
  subscriptions: [{ user_id: "team", plan: "team", status: "active" }], watchlist_checks: [], companies: [{ number: "1", name: "Acme Ltd" }],
});
const jobFor = async (db) => (await load("lib/watch-monitor.ts", { "lib/supabase/server": supabase(fakeDb(db)) })).runWatchMonitor;
const late = { accounts: { next_accounts: { due_on: iso(10), overdue: true } } };

test("job: a client already late is reported once, and only clients cost a profile request", async () => {
  const db = jobDb();
  const run = await jobFor(db);
  profiles = { 1: late, 2: late };
  mailStatus = 500;
  assert.equal((await run()).failed, 1);
  assert.equal(db.watchlist_checks.find((c) => c.company_number === "1"), undefined, "tried again if the email failed");
  mailStatus = 200;
  asked = [];
  const first = await run();
  assert.deepEqual([first.warned, first.changed, first.sent], [1, 1, 1]);
  assert.deepEqual(asked.sort(), ["1", "1/filings", "2/filings"]);
  assert.equal(mail[1].subject, "Client warning: Acme Ltd");
  assert.match(mail[1].html, /Acme Ltd is late filing its accounts/);
  asked = [];
  const again = await run();
  assert.deepEqual([again.warned, again.sent, mail.length], [0, 0, 2]);
  assert.deepEqual(asked.sort(), ["1/filings", "2/filings"], "a quiet day costs one request per company");
});

test("job: a strike-off notice reads the profile again, and the warning leads the email", async () => {
  const db = jobDb();
  const run = await jobFor(db);
  await run();
  assert.equal(mail.length, 0, "nothing wrong, nothing sent");
  filings = {
    1: [{ transaction_id: "g", date: iso(0), type: "GAZ1", description: "gazette-notice-compulsory" }],
    2: [{ transaction_id: "a", date: iso(0), type: "AP01", description: "appoint-person-director-company" }],
  };
  profiles = { 1: late };
  await run();
  assert.equal(mail.length, 1);
  const { html } = mail[0];
  assert.match(html, /strike-off notice \([^)]*\) and is late filing its accounts/);
  assert.ok(html.indexOf("Acme Ltd") < html.indexOf("Director appointed"));
  assert.match(html, /1 other company has new filings/);
});

test("job: a profile that could not be read is asked for again the next day", async () => {
  const db = jobDb();
  const run = await jobFor(db);
  await run();
  filings = { 1: [{ transaction_id: "a", date: iso(0), type: "AP01", description: "appoint-person-director-company" }] };
  profiles = { 1: 500 };
  assert.ok((await run()).failed >= 1);
  assert.equal(mail.length, 1, "the new filing is still reported");
  profiles = { 1: late };
  await run();
  assert.equal(mail.at(-1).subject, "Client warning: Acme Ltd");
});

test("job: a client number that does not exist is pointed out", async () => {
  const run = await jobFor(jobDb());
  profiles = { 1: 404 };
  await run();
  assert.match(mail[0].html, /could not be found on the register, so check its company number/);
});
