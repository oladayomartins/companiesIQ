// One score per company, wherever it is shown; low when a company has stopped
// filing; and labels that say what happened.   npm run test:trust
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const DAY = 86_400_000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);

const company = (over = {}) => ({
  number: "01234567", name: "Acme Haulage Ltd", status: "active", incorporated: iso(4000), sicCodes: ["49410"],
  address: { postal_code: "M1 1AA" }, geo: { region: "North West" },
  accounts: { nextDue: iso(-120), overdue: false, lastMadeUpTo: iso(200) },
  confirmationStatement: { nextDue: iso(-60), overdue: false },
  ...over,
});
const abandoned = () => company({
  accounts: { nextDue: iso(3554), overdue: true, lastMadeUpTo: iso(4100) },
  confirmationStatement: { nextDue: iso(3500), overdue: true },
});
const input = async (c, over = {}) => {
  const { buildIntelligenceReport } = await load("lib/analytics.ts");
  return { company: c, report: buildIntelligenceReport(c), filings: [], charges: [], pscs: [], officers: [], enrichment: null, ...over };
};
const LENSES = ["digital", "banking", "legal", "insurance", "accountancy", "general"];

test("years without filing: low on every lens, with the reason", async () => {
  const { scoreLens } = await load("lib/lens.ts");
  for (const lens of LENSES) {
    const s = scoreLens(await input(abandoned()), lens);
    assert.ok(s.score <= 15, `${lens} ${s.score}`);
    assert.ok(s.warning, lens);
    assert.equal(s.band, "low");
    const ok = scoreLens(await input(company()), lens);
    assert.equal(ok.warning, null, lens);
  }
});

test("a website check never moves the score, so free and paid readers see one number", async () => {
  const { scoreLens } = await load("lib/lens.ts");
  const enrichment = { websiteUrl: "https://acme.test", phone: "0161", rating: 4.9, reviewCount: 200, presence: { website: true } };
  for (const lens of LENSES) {
    const free = scoreLens(await input(company()), lens).score;
    assert.equal(scoreLens(await input(company(), { enrichment }), lens).score, free, lens);
  }
});

test("Enrich gives the report's own score, or none at all, on every lens", async () => {
  const { scoreLens } = await load("lib/lens.ts");
  const { buildIntelligenceReport } = await load("lib/analytics.ts");
  const officers = [{ name: "A B", role: "Director", appointed: iso(900), active: true }, { name: "C D", role: "Secretary", appointed: iso(900), active: true }];
  const filings = [{ date: iso(100), type: "AA", label: "Micro-entity accounts", category: "accounts" }, { date: iso(90), type: "CS01", label: "Confirmation statement", category: "confirmation-statement" }];
  const pscs = [{ name: "A B", active: true, nationality: "British" }];
  const charges = [{ status: "outstanding", created: iso(300) }];
  const companies = { A: company({ number: "A", hasCharges: true }), B: { ...abandoned(), number: "B", hasCharges: true }, C: company({ number: "C", hasCharges: true, incorporated: iso(200), accounts: { nextDue: iso(-400), overdue: false } }) };
  const chApi = (over = {}) => ({
    getCompany: async (n) => companies[n], getPSCs: async () => pscs, getOfficers: async () => officers,
    getFilingHistory: async () => filings, getCharges: async () => charges, waitForLow: async () => true, ...over,
  });
  for (const lens of LENSES) {
    const { enrichNumbers } = await load("lib/enrich.ts", { "lib/companies-house": chApi() });
    const { rows } = await enrichNumbers(["A", "B", "C"], lens);
    for (const r of rows) {
      const c = companies[r.number];
      const full = scoreLens({ company: c, report: buildIntelligenceReport(c), filings, charges, pscs, officers, enrichment: null }, lens);
      assert.equal(r.score, full.score, `${lens} ${r.number}`);
    }
    const busy = await load("lib/enrich.ts", { "lib/companies-house": chApi({ waitForLow: async () => false }) });
    const [row] = (await busy.enrichNumbers(["A"], lens)).rows;
    assert.ok(row.found && row.score === null, `${lens}: no score beats a different one`);
  }
});

test("old accounts say how old they are, not that the company is growing", async () => {
  const { financialGrowth } = await load("lib/enrichment/financials-types.ts");
  const f = (periodEnd) => ({ periodEnd, turnover: null, prevTurnover: null, netAssets: 200, prevNetAssets: 100 });
  assert.deepEqual(financialGrowth(f("2015-03-31")), { netWorthPct: null, turnoverPct: null, tier: null, old: true });
  assert.equal(financialGrowth(f(iso(300))).tier, "Growing");
});

test("timeline: owners, directors, secretaries and liquidators are told apart", async () => {
  const { toTimeline } = await load("lib/changes.ts");
  const says = (type, label) => toTimeline([{ date: iso(1), type, label }])[0].label;
  assert.equal(says("PSC07", "Cessation of Jane Smith as a person with significant control"), "Ownership changed");
  assert.equal(says("PSC01", "Notification of Jane Smith as a person with significant control"), "Ownership changed");
  assert.equal(says("PSC04", "Change of details for a person with significant control"), "Ownership details updated");
  assert.equal(says("TM01", "Termination of appointment of Jane Smith as a director"), "Director resigned");
  assert.equal(says("TM02", "Termination of appointment of Jane Smith as a secretary"), "Secretary resigned");
  assert.equal(says("AP01", "Appointment of Jane Smith as a director"), "Director appointed");
  assert.equal(says("AP03", "Appointment of Jane Smith as a secretary"), "Secretary appointed");
  assert.equal(says("600", "Appointment of a voluntary liquidator"), "Insolvency event");
  assert.equal(says("AA", "Accounts for a dormant company"), "Accounts filed");
});

test("similar companies stay in the region when there are enough, else say so by mixing", async () => {
  const { pickSimilar } = await load("lib/similar.ts", { "next/cache": { unstable_cache: (fn) => fn }, "lib/data": { explore: async () => ({ results: [] }) } });
  const co = (n, region) => ({ number: String(n), name: "x", region, status: "active" });
  const uk = Array.from({ length: 30 }, (_, i) => co(i, i % 3 ? "London" : "North West"));
  assert.ok(pickSimilar(uk, "North West").every((c) => c.region === "North West"));
  const few = pickSimilar(uk.filter((c) => c.region !== "North West" || c.number < 7), "North West");
  assert.equal(few[0].region, "North West");
  assert.ok(few.some((c) => c.region === "London"));
});
