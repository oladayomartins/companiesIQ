// The downloaded report: reasons before scores, no advice labels, nothing from
// Google, and never a pitch at a company that has stopped. npm run test:report
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

const DAY = 86_400_000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
const R = await load("lib/report-brief.ts");
const { buildIntelligenceReport } = await load("lib/analytics.ts");
const format = await load("lib/format.ts");
const { PROFILES } = await load("lib/lens.ts");

const accounts = (filed, end, type) => ({ id: `a${end}`, date: iso(filed), type: "AA", label: "Accounts", accounts: { type, madeUpTo: iso(end) } });
const fin = (over = {}) => ({ companyNumber: "1", assessed: true, accountsType: "micro-entity", periodEnd: iso(250), filedOn: iso(100), turnover: null, netAssets: 22000, cash: 4000, employees: 6, prevPeriodEnd: iso(615), prevTurnover: null, prevNetAssets: 14765, prevEmployees: 4, source: "x", checkedAt: new Date().toISOString(), ...over });
const company = (over = {}) => ({
  number: "13989645", name: "Chandni Restaurants LTD", status: "active", incorporated: iso(1700), sicCodes: ["56101"], classifications: [],
  primaryClassification: { code: "56101", category: "Restaurants", sector: "Hospitality", description: "", division: "" },
  address: { line1: "1 High St", locality: "Bolton", postcode: "BL1 1AA" }, geo: { region: "North West", locality: "Bolton", nation: "England" }, hasCharges: false,
  accounts: { nextDue: iso(-200), overdue: false, lastMadeUpTo: iso(250) }, confirmationStatement: { nextDue: iso(-150), overdue: false }, ...over,
});
const director = { name: "Khan, Amina Bibi", role: "Director", appointed: iso(1700), status: "active", kind: "person", nationality: "British" };
const owner = { name: "Mrs Amina Bibi Khan", kind: "individual", active: true, notifiedOn: iso(300), naturesOfControl: ["Owns 75–100% of shares"], nationality: "British" };
const point = (kind, value, sources) => ({ kind, value, display: value, role: "general", sources, foundOn: [], checks: [], score: 80, confidence: "high" });
const site = { url: "https://chandni.test", host: "chandni.test", checks: [], score: 90, confidence: "high", contactPage: null };
const contacts = (over = {}) => ({ companyNumber: "1", companyName: "x", status: "measured", website: site, emails: [point("email", "info@chandni.test", ["mailto-link"])], phones: [point("phone", "01204 000001", ["tel-link"]), point("phone", "01204 999999", ["google-places"])], pagesCrawled: ["https://chandni.test"], notes: [], checkedAt: new Date().toISOString(), cached: true, ...over });
const make = (over = {}) => {
  const c = over.company ?? company();
  return R.buildSalesReport({
    company: c, officers: [director], pscs: [owner], charges: [], filings: [accounts(100, 250, "micro-entity"), accounts(460, 615, "dormant")],
    report: buildIntelligenceReport(c), enrichment: null, profileKey: "accountancy", financials: fin(), years: [], similar: [], contacts: contacts(), ...over,
  });
};

test("the review's example leads with its three real reasons", () => {
  const r = make();
  assert.deepEqual(r.reasons.map((x) => x.id).sort(), ["director-owner", "woke", "worth-up"]);
  assert.match(r.headline, /moved out of dormant accounts/);
  assert.match(r.headline, /has had an existing director take control/);
  assert.match(r.headline, /49% in a year/);
  assert.equal(r.people[0].name, "Amina Bibi Khan");
  assert.equal(r.people[0].role, "Director and owner");
  assert.equal(r.trading.label, "Trading");
  assert.match(r.opening.message, /^Hello Amina,/);
});

test("no report tells the reader to contact, wait or skip", () => {
  for (const { key } of PROFILES) {
    const text = JSON.stringify(make({ profileKey: key }));
    assert.doesNotMatch(text, /contact now|\bskip\b|pursue now|not a priority|qualify first/i, key);
  }
});

test("Google's details and people's nationality never reach the file", () => {
  const r = make();
  const { company: _c, ...rest } = r;
  const text = JSON.stringify(rest);
  assert.ok(text.includes("01204 000001"));
  assert.ok(!text.includes("01204 999999"));
  assert.doesNotMatch(text, /British|nationality/i);
});

test("contacts not looked up, not found, and found all read differently", () => {
  assert.match(make({ contacts: null }).contactNote, /not looked up/);
  const none = make({ contacts: contacts({ status: "no_website", website: null, emails: [], phones: [] }), profileKey: "web_agency" });
  assert.match(none.contactNote, /could not confirm one/);
  assert.equal(none.needs[0].need, "A website");
  assert.ok(!make({ contacts: null, profileKey: "web_agency" }).needs.some((n) => n.need === "A website"), "not looking is not evidence of none");
});

test("a closed, abandoned or struck-off company gets no pitch", () => {
  const closed = make({ company: company({ status: "dissolved", dissolved: iso(40) }) });
  const gone = make({ company: company({ accounts: { nextDue: iso(3554), overdue: true, lastMadeUpTo: iso(4100) } }) });
  const strike = make({ filings: [{ id: "g", date: iso(20), type: "GAZ1", label: "Gazette notice compulsory" }, accounts(100, 250, "micro-entity")] });
  for (const r of [closed, gone, strike]) {
    assert.equal(r.opening, null);
    assert.ok(!R.isTrading(r.trading.label));
  }
  assert.match(closed.headline, /is closed/);
  assert.match(gone.headline, /overdue/);
  assert.equal(strike.reasons[0].id, "strike-off");
  // Stopped since: back to normal, but still listed as a risk.
  const stopped = make({ filings: [{ id: "s", date: iso(10), type: "DISS40", label: "Compulsory strike-off action has been discontinued" }, { id: "g", date: iso(20), type: "GAZ1", label: "Gazette notice compulsory" }] });
  assert.ok(stopped.opening && stopped.risks.some((x) => /strike-off notice/.test(x)));
});

test("the opening message never leads with bad news", () => {
  const r = make({ filings: [], pscs: [{ ...owner, notifiedOn: iso(1700) }], financials: fin({ netAssets: 5000, prevNetAssets: 50000 }), company: company({ accounts: { nextDue: iso(20), overdue: true, lastMadeUpTo: iso(600) } }) });
  assert.ok(r.reasons.some((x) => x.id === "overdue"));
  assert.doesNotMatch(r.opening.message, /overdue|late|fall|fell|down/i);
});

test("ordinary things are not dressed up as events", () => {
  const ids = (over) => make(over).reasons.concat(make(over).others).map((x) => x.id);
  const young = company({ incorporated: iso(200), accounts: { nextDue: iso(-400) } });
  const first = ids({ company: young, financials: null, filings: [], officers: [{ ...director, appointed: iso(200) }], pscs: [{ ...owner, notifiedOn: iso(200) }] });
  assert.deepEqual(first, ["new-company"], "the first owner and director are not new");
  const again = ids({ pscs: [owner, { ...owner, active: false, notifiedOn: iso(1700), ceasedOn: iso(300) }] });
  assert.ok(again.includes("owner-change") && !again.includes("new-owner") && !again.includes("director-owner"), "same person, different stake");
  assert.ok(!ids({ financials: fin({ periodEnd: iso(1200) }) }).includes("worth-up"), "old figures are not news");
  const quiet = make({ filings: [], pscs: [{ ...owner, notifiedOn: iso(1700) }], financials: null });
  assert.equal(quiet.reasons.length, 0);
  assert.match(quiet.headline, /^Nothing on the public record/);
});

test("a change of owner filed late still counts, with both dates", () => {
  const late = { ...owner, notifiedOn: iso(541) };
  const before = { ...owner, name: "Mr Bilal Khan", active: false, notifiedOn: iso(1700), ceasedOn: iso(541) };
  const r = make({ pscs: [late, before], filings: [{ id: "p", date: iso(300), type: "PSC01", label: "Notification of a person with significant control" }] });
  const x = r.reasons.find((y) => y.id === "director-owner");
  assert.equal(x.date, iso(300));
  assert.match(x.detail, /From .*, filed /);
  assert.ok(!make({ pscs: [late, before], filings: [] }).reasons.some((y) => /owner/.test(y.id)));
});

test("only someone new to the company is a new owner", () => {
  const all = (over) => { const r = make({ filings: [], financials: null, ...over }); return { r, x: r.reasons.concat(r.others).find((y) => /owner/.test(y.id)) }; };
  const { r, x } = all({ profileKey: "insurance" });
  assert.equal(x.title, "Existing director took control");
  assert.doesNotMatch(JSON.stringify([r.headline, r.reasons, r.needs, r.opening, r.timeline]), /new owner/i, "nowhere in the report");
  assert.equal(all({ pscs: [{ ...owner, naturesOfControl: ["Owns 25–50% of shares"] }] }).x.title, "Existing director became an owner", "a minority share is not control");
  assert.match(all({}).r.opening.message, /the ownership of .* changed/);
  // Joined the board with the shares, left it before them, or never on it.
  for (const officers of [[{ ...director, appointed: iso(305) }], [{ ...director, status: "resigned", resigned: iso(900) }], []])
    assert.equal(all({ officers }).x.id, "new-owner");
  const both = all({ pscs: [owner, { ...owner, name: "Mr Bilal Khan" }] }).x;
  assert.equal(both.title, "New owner on the register");
  assert.match(both.detail, /^Bilal Khan: .* Amina Bibi Khan, already a director: /);
});

test("reasons can be shown without naming anyone", () => {
  const joiner = { ...director, name: "Shah, Omar", appointed: iso(40) };
  const leaver = { ...director, name: "Reid, Tom", status: "resigned", resigned: iso(30) };
  for (const pscs of [[owner], [{ ...owner, name: "Mr Bilal Khan" }], [owner, { ...owner, active: false, notifiedOn: iso(1700) }], [{ ...owner, active: false, notifiedOn: iso(1700), ceasedOn: iso(60) }]]) {
    const r = make({ pscs, officers: [director, joiner, leaver] });
    for (const x of r.reasons.concat(r.others)) assert.doesNotMatch(x.unnamed ?? x.detail, /Khan|Shah|Reid/, x.id);
    assert.doesNotMatch(r.headline, /Khan|Shah|Reid/);
  }
});

test("a withdrawn strike-off is recognised however the register words it", async () => {
  const { toTimeline } = await load("lib/changes.ts");
  for (const label of ["Gazette filings brought up to date", "Dissolved compulsory strike off suspended", "Compulsory strike-off action has been discontinued"])
    assert.equal(toTimeline([{ date: iso(1), type: "X", label }])[0].label, "Strike-off action stopped", label);
});

test("borrowing we could not read is never called none", () => {
  const r = make({ company: company({ hasCharges: true }), charges: [] });
  assert.ok(!r.health.some((h) => /None/.test(h.v) && /borrow|lender/i.test(h.k)));
  assert.ok(r.risks.some((x) => /could not be read/.test(x)));
});

test("names read as people write them", () => {
  assert.deepEqual(["KHAN, Amina Bibi", "Mr John Smith", "O'NEILL, Dr Seán"].map((n) => R.personName(n).full), ["Amina Bibi Khan", "John Smith", "Seán O'Neill"]);
  const { titleCaseName } = format;
  assert.equal(titleCaseName("ŁUKASZEWICZ, Siân ŴYN"), "Łukaszewicz, Siân Ŵyn");
  assert.equal(titleCaseName("O'NEILL-SMITH & SONS LTD"), "O'Neill-Smith & Sons LTD");
  const two = R.decisionMakers([{ ...director, name: "De Souza, Ana" }], [{ ...owner, name: "Ms Ana De Souza" }]);
  assert.equal(two[0].role, "Director and owner");
});

test("a real PDF is made, accented names included, with nothing optional present", async () => {
  const { renderReportPdf } = await load("lib/report-pdf.tsx");
  const full = await renderReportPdf(make({ officers: [{ ...director, name: "ŁUKASZEWICZ, Siân Ŵyn" }], pscs: [] }));
  const bare = await renderReportPdf(make({ company: company({ incorporated: undefined, address: undefined, geo: undefined, accounts: undefined, primaryClassification: undefined }), officers: [], pscs: [], filings: [], financials: null, contacts: null }));
  for (const pdf of [full, bare]) assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  if (process.env.PDF_OUT) (await import("node:fs")).writeFileSync(process.env.PDF_OUT, full);
});

// ---- the endpoint ----
let user = { id: "u1" }, paid = true, allowance = { allowed: true, limit: 50, used: 1, remaining: 49 }, lookups = 0, printed = null;
const { POST } = await load("app/api/report/[number]/route.ts", {
  "lib/supabase/server": { getCurrentUser: async () => user, getSupabaseAdmin: () => null },
  "lib/access": { hasProAccess: async () => paid, contactAllowance: async () => allowance },
  "lib/data": { getCompanyBundle: async () => ({ company: company(), officers: [director], pscs: [owner], charges: [], filings: [], live: true }) },
  "lib/similar": { getSimilarCompanies: async () => [] },
  "lib/enrichment/financials": { readCache: async () => null, getAccountsHistory: async () => { throw new Error("busy"); }, getCompanyFinancials: async () => fin() },
  "lib/enrichment/contact": { getCompanyContacts: async (i) => { lookups++; assert.ok(!("placesPhone" in i)); return contacts(); } },
  "lib/report-pdf": { renderReportPdf: async (r) => { printed = r; return Buffer.from("%PDF-"); } },
});
const post = (body = {}, n = "13989645") => POST(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ number: n }) });

test("the download needs a paid plan, and never spends a lookup by itself", async () => {
  user = null; assert.equal((await post()).status, 401);
  user = { id: "u1" }; paid = false; assert.equal((await post()).status, 403);
  paid = true; assert.equal((await post({}, "..%2Fx")).status, 404);
  const res = await post({ contacts: true, profile: "accountancy" });
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(lookups, 0, "not looked up this month, so left out");
  assert.match(printed.contactNote, /not looked up/);
  assert.equal(printed.years.length, 2, "falls back to the two years held");
  allowance = { ...allowance, counted: true };
  await post({ contacts: true });
  assert.equal(lookups, 1);
  assert.ok(printed.routes.some((x) => x.kind === "Email"));
  await post({ contacts: false });
  assert.equal(lookups, 1);
});

// A deployment holds only the files its packager can see are needed. Everything
// is on disk locally, so a missing one shows up nowhere but the live site.
test("the PDF can be made from only the files that ship with it", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const os = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { nodeFileTrace } = require("next/dist/compiled/@vercel/nft");
  const { sync: glob } = require("next/dist/compiled/glob"); // what the build itself matches with
  const root = fs.realpathSync(process.cwd());
  const config = (await load("next.config.ts")).default;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ciq-pdf-"));
  try {
    const { fileList } = await nodeFileTrace([path.join(root, "node_modules/@react-pdf/renderer/lib/react-pdf.js")], { base: root });
    const files = new Set([...fileList, "node_modules/@react-pdf/renderer/package.json"]);
    for (const pattern of config.outputFileTracingIncludes["/api/report/[number]"]) {
      const found = glob(pattern, { cwd: root });
      assert.ok(found.length, `${pattern} matches nothing`);
      for (const f of found) files.add(f);
    }
    for (const f of files) {
      if (!fs.statSync(path.join(root, f)).isFile()) continue;
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.copyFileSync(path.join(root, f), path.join(dir, f));
    }
    fs.writeFileSync(
      path.join(dir, "make.mjs"),
      `import React from "react"; import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
       const pdf = await renderToBuffer(React.createElement(Document, null, React.createElement(Page, null, React.createElement(Text, null, "Hello"))));
       console.log(pdf.subarray(0, 5).toString());`
    );
    assert.equal(execFileSync(process.execPath, ["make.mjs"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(), "%PDF-");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
