// Company financials: a request that failed says nothing about the company, so it
// must never be cached as "no accounts" (a cached row is trusted for 120 days).
// Runs the real code against fakes.   npm run test:financials
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const realFetch = globalThis.fetch;
const realLog = { error: console.error, warn: console.warn, info: console.info };
const N = "01234567";
const META = "https://document-api.test/document/abc";
let list, meta, content, asked;

// Each step answers with a Response, or throws like a dropped connection.
beforeEach(() => {
  asked = [];
  list = () => Response.json({ items: [filing()] });
  meta = () => Response.json({ links: { document: `${META}/content` }, resources: { "application/xhtml+xml": {}, "application/pdf": {} } });
  content = () => new Response(IXBRL, { headers: { "content-type": "application/xhtml+xml" } });
  console.error = console.warn = () => {};
  console.info = () => {};
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  globalThis.fetch = async (url) => {
    const step = url.includes("/filing-history") ? "list" : url.endsWith("/content") ? "content" : "meta";
    asked.push(step);
    return { list, meta, content }[step](url);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, realLog);
});

const filing = (over = {}) => ({
  category: "accounts", type: "AA", date: "2026-03-01", description: "accounts-with-accounts-type-micro-entity",
  description_values: { made_up_date: "2025-12-31" }, links: { document_metadata: META }, ...over,
});
const IXBRL = `<html><xbrli:context id="c1"><xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period></xbrli:context>
<ix:nonFraction name="core:NetAssetsLiabilities" contextRef="c1" scale="0">12,345</ix:nonFraction></html>`;
const status = (code) => () => new Response("{}", { status: code });
const refused = () => { throw new TypeError("fetch failed"); };
const timedOut = () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); };
const brokenBody = () => new Response(new ReadableStream({ pull: (c) => c.error(new Error("socket closed")) }));

const lib = (companies, opts) => load("lib/enrichment/financials.ts", { "lib/supabase/server": { getSupabaseAdmin: () => fakeDb({ companies }, opts) } });
const check = async (companies = []) => {
  const { getCompanyFinancials } = await lib(companies);
  return { result: await getCompanyFinancials(N, { name: "Acme Ltd" }), companies };
};

// ---- temporary failures --------------------------------------------------------

const FAILURES = { 429: status(429), 500: status(500), 502: status(502), 503: status(503), 401: status(401), 403: status(403), network: refused, timeout: timedOut, "broken body": brokenBody };

for (const [name, fail] of Object.entries(FAILURES)) {
  for (const step of ["list", "meta", "content"]) {
    test(`${name} at the ${step} step: not assessed, and nothing written`, async () => {
      if (step === "list") list = fail;
      if (step === "meta") meta = fail;
      if (step === "content") content = fail;
      const { result, companies } = await check();
      assert.equal(result.assessed, false);
      assert.deepEqual([result.turnover, result.netAssets, result.cash, result.employees], [null, null, null, null]);
      assert.equal(asked.at(-1), step, "stops at the step that failed");
      assert.deepEqual(companies, []);
    });
  }
}

test("a failure leaves old figures in place, and the next request tries again", async () => {
  const old = { number: N, name: "Acme Ltd", fin_net_assets: 99, fin_accounts_type: "small", fin_checked_at: "2020-01-01T00:00:00Z" };
  list = status(429);
  const { companies } = await check([{ ...old }]);
  assert.deepEqual(companies, [old]);
  list = () => Response.json({ items: [filing()] });
  const { result } = await check(companies);
  assert.equal(result.netAssets, 12345);
  assert.equal(companies[0].fin_net_assets, 12345);
});

test("no API key: nothing is asked and nothing is written", async () => {
  delete process.env.COMPANIES_HOUSE_API_KEY;
  const { result, companies } = await check();
  assert.deepEqual([result.assessed, asked, companies], [false, [], []]);
});

// ---- genuine results -----------------------------------------------------------

const cachedOnce = async (expect) => {
  const { result, companies } = await check();
  assert.equal(companies.length, 1);
  assert.ok(companies[0].fin_checked_at);
  const [row] = companies;
  assert.deepEqual([result.assessed, row.fin_accounts_type, row.fin_net_assets, row.fin_period_end], expect);
  const before = asked.length;
  const again = await check(companies);
  assert.equal(asked.length, before, "the second look is served from the cache");
  assert.equal(again.result.assessed, result.assessed);
};

test("parsed figures are cached", () => cachedOnce([true, "micro-entity", 12345, "2025-12-31"]));

const NOTICE = { type: "AA01", description: "change-account-reference-date-company-current-extended", description_values: { made_up_date: "2099-06-30" } };
const PARENT = { type: "PARENT_ACC", description: "legacy", description_values: {} };

test("a year-end notice or the parent's accounts above the real ones are skipped", async () => {
  list = () => Response.json({ items: [filing(NOTICE), filing(PARENT), filing()] });
  await cachedOnce([true, "micro-entity", 12345, "2025-12-31"]);
});

test("a company with only a year-end notice has no accounts, and no date", async () => {
  list = () => Response.json({ items: [filing(NOTICE)] });
  await cachedOnce([false, null, null, null]);
});

test("amended accounts count; an impossible future date does not", async () => {
  list = () => Response.json({ items: [filing({ type: "AAMD", description: "accounts-amended-with-accounts-type-full" })] });
  await cachedOnce([true, "full", 12345, "2025-12-31"]);
  list = () => Response.json({ items: [filing({ description: "accounts-with-made-up-date", description_values: { made_up_date: "2075-12-31" } })] });
  content = status(404);
  await cachedOnce([false, "accounts", null, null]);
});

test("no accounts filed is cached", async () => {
  list = () => Response.json({ items: [] });
  await cachedOnce([false, null, null, null]);
});

test("no filing history at all (404) is cached", async () => {
  list = status(404);
  await cachedOnce([false, null, null, null]);
});

test("dormant accounts are cached without fetching the document", async () => {
  list = () => Response.json({ items: [filing({ description: "accounts-with-accounts-type-dormant" })] });
  await cachedOnce([true, "dormant", null, "2025-12-31"]);
  assert.deepEqual(asked, ["list"]);
});

test("PDF-only accounts are cached, however Companies House says so", async () => {
  const pdfOnly = [false, "micro-entity", null, "2025-12-31"];
  const ok = meta;
  meta = () => Response.json({ resources: { "application/pdf": {} } });
  await cachedOnce(pdfOnly);
  meta = ok;
  for (const answer of [status(406), status(404), () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }), () => new Response("<html>scan</html>")]) {
    content = answer;
    await cachedOnce(pdfOnly);
  }
});

// ---- nightly backfill ----------------------------------------------------------

test("backfill: a refused company stays unchecked and is counted apart", async () => {
  const companies = ["1", "2"].map((n) => ({ number: n, name: `Co ${n}`, incorporated: "2020-01-01", fin_checked_at: null }));
  list = (url) => (url.includes("/company/2/") ? status(429)() : Response.json({ items: [filing()] }));
  const { backfillFinancialsBatch } = await lib(companies);
  assert.deepEqual(await backfillFinancialsBatch(), { checked: 1, withFigures: 1, unavailable: 1, stoppedEarly: false });
  assert.ok(companies[0].fin_checked_at);
  assert.equal(companies[1].fin_checked_at, null);
  list = () => Response.json({ items: [filing()] });
  // Right after a refusal it holds off; a later run (a fresh instance) carries on.
  assert.deepEqual(await backfillFinancialsBatch(), { checked: 0, withFigures: 0, unavailable: 0, stoppedEarly: true });
  const later = await lib(companies);
  assert.deepEqual(await later.backfillFinancialsBatch(), { checked: 1, withFigures: 1, unavailable: 0, stoppedEarly: false });
});

test("backfill: a company with no incorporation date is checked, one too new to have filed is not", async () => {
  const companies = [
    { number: "1", name: "No date" },
    { number: "2", name: "New", incorporated: new Date().toISOString().slice(0, 10) },
  ];
  const { backfillFinancialsBatch } = await lib(companies);
  assert.equal((await backfillFinancialsBatch()).checked, 1);
  assert.deepEqual(companies.map((c) => !!c.fin_checked_at), [true, false]);
});

test("backfill: stops when the allowance is down to the site's reserve", async () => {
  const companies = Array.from({ length: 20 }, (_, i) => ({ number: String(i), name: `Co ${i}`, incorporated: "2020-01-01" }));
  let remain = 270; // reserve 250, plus the 12 the workers may be about to spend
  const reset = String(Math.floor(Date.now() / 1000) + 300);
  list = () => Response.json({ items: [] }, { headers: { "x-ratelimit-remain": String(--remain), "x-ratelimit-reset": reset } });
  const { backfillFinancialsBatch } = await lib(companies);
  const r = await backfillFinancialsBatch();
  assert.equal(r.stoppedEarly, true);
  assert.ok(r.checked > 0 && r.checked < 20, `checked ${r.checked}`);
  assert.ok(remain >= 250, `left ${remain}`);
  assert.equal(companies.filter((c) => c.fin_checked_at).length, r.checked, "the rest wait for a later run");
});

// ---- quota and telemetry -------------------------------------------------------

test("the filing list goes through the shared client: counted, and a 429 is seen by the quota guard", async () => {
  const seen = [];
  const quota = { remaining: () => null, allowsLow: () => true, observe: () => {}, exhausted: (r) => seen.push(["exhausted", r]) };
  const telemetry = { record: (r) => seen.push([r.endpoint, r.priority, r.outcome]) };
  const { getCompanyFinancials } = await load("lib/enrichment/financials.ts", {
    "lib/supabase/server": { getSupabaseAdmin: () => fakeDb({}) },
    "lib/ch-quota": { quota },
    "lib/ch-telemetry": { telemetry, callerFromStack: () => "test", captureStack: () => "", endpointShape: (p) => p.split("?")[0] },
  });
  list = () => new Response("{}", { status: 429, headers: { "x-ratelimit-reset": "1700000000" } });
  await getCompanyFinancials(N);
  assert.deepEqual(seen, [["exhausted", 1700000000], [`/company/${N}/filing-history`, "high", "rate_limited"]]);
});

test("accounts get the register's own type, not the nearest word", async () => {
  const { accountsTypeOf, accountsLabel } = await load("lib/enrichment/accounts-filing.ts");
  const type = (t) => accountsTypeOf(`accounts-with-accounts-type-${t}`);
  assert.equal(type("total-exemption-full"), "total-exemption");
  assert.equal(type("total-exemption-small"), "total-exemption");
  assert.equal(type("full"), "full");
  assert.equal(type("audit-exemption-subsiduary"), "subsidiary"); // the register's spelling
  assert.equal(type("filing-exemption-subsidiary"), "subsidiary");
  assert.equal(type("unaudited-abridged"), "abridged");
  assert.equal(type("medium"), "medium");
  assert.equal(type("micro-entity"), "micro-entity");
  assert.equal(type("something-new"), "accounts");
  assert.equal(accountsTypeOf(undefined), null);

  // Rows saved before the fix are put right by the filing history.
  const filings = [{}, { accounts: { type: "small", madeUpTo: "2026-03-31" } }, { accounts: { type: "total-exemption", madeUpTo: "2025-03-31" } }];
  assert.equal(accountsLabel("full", "2025-03-31", filings), "Total exemption accounts");
  assert.equal(accountsLabel("full", "2019-03-31", filings), null);
  assert.equal(accountsLabel("micro-entity", "2019-03-31", filings), "Micro-entity accounts");
  assert.equal(accountsLabel("accounts", null, []), null);
});

test("the filing history marks only the company's own accounts", async () => {
  globalThis.fetch = async () =>
    Response.json({
      total_count: 3,
      items: [
        { type: "AA01", category: "accounts", description: "change-account-reference-date-company-current-shortened", description_values: { made_up_date: "2026-01-31" } },
        { type: "AA", category: "accounts", description: "accounts-with-accounts-type-audit-exemption-subsiduary", description_values: { made_up_date: "2025-12-31" } },
        { type: "CS01", category: "confirmation-statement", description: "confirmation-statement" },
      ],
    });
  const { getFilingPage } = await load("lib/companies-house.ts");
  const { filings } = await getFilingPage(N);
  assert.deepEqual(filings.map((f) => f.accounts), [undefined, { type: "subsidiary", madeUpTo: "2025-12-31" }, undefined]);
});
