// The manual financials backfill: a failed request must never be saved as "no
// accounts". Runs the real script against fakes, with no network or keys.
//   npm run test:financials
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, argv: process.argv, log: console.log, warn: console.warn, error: console.error };
const IXBRL = `<html><xbrli:context id="c1"><xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period></xbrli:context>
<ix:nonFraction name="core:NetAssetsLiabilities" contextRef="c1" scale="0">12,345</ix:nonFraction></html>`;
const filing = (n, over = {}) => ({ category: "accounts", type: "AA", description: "accounts-with-accounts-type-micro-entity", description_values: { made_up_date: "2025-12-31" }, links: { document_metadata: `https://doc.test/${n}` }, ...over });

let rows, answer, asked, lines, saveStatus;
beforeEach(() => {
  asked = [];
  lines = [];
  saveStatus = 204;
  answer = {}; // e.g. { list: (number) => Response }
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "s", COMPANIES_HOUSE_API_KEY: "c" });
  delete process.env.COMPANIES_HOUSE_BATCH_API_KEY;
  console.log = console.warn = console.error = (...a) => lines.push(a.join(" "));
  globalThis.setTimeout = (fn, _ms, ...a) => real.setTimeout(fn, 0, ...a); // skip the pauses
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === "db.test") {
      if (init.method === "PATCH") {
        const row = rows.find((r) => `eq.${r.number}` === u.searchParams.get("number"));
        if (saveStatus === 204) Object.assign(row, JSON.parse(init.body));
        return new Response(null, { status: saveStatus });
      }
      return Response.json(rows.filter((r) => !r.fin_checked_at).slice(0, Number(u.searchParams.get("limit"))).map(({ number }) => ({ number })));
    }
    const step = u.pathname.includes("/filing-history") ? "list" : u.pathname.endsWith("/content") ? "content" : "meta";
    const n = step === "list" ? u.pathname.split("/")[2] : u.pathname.split("/")[1];
    asked.push(`${n} ${step}`);
    if (answer[step]) {
      const r = answer[step](n);
      if (r) return r;
    }
    if (step === "list") return Response.json({ items: [filing(n)] });
    if (step === "meta") return Response.json({ resources: { "application/xhtml+xml": {} } });
    return new Response(IXBRL, { headers: { "content-type": "application/xhtml+xml" } });
  };
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  globalThis.setTimeout = real.setTimeout;
  process.argv = real.argv;
  Object.assign(console, { log: real.log, warn: real.warn, error: real.error });
  process.exitCode = undefined;
});

const companies = (n) => Array.from({ length: n }, (_, i) => ({ number: String(i + 1).padStart(8, "0") }));
const status = (code) => () => new Response("{}", { status: code });
/** Run the script; returns its exit code (0 unless it set one). */
const run = async (...args) => {
  process.argv = ["node", "backfill", ...args];
  await load("scripts/backfill-financials.mts");
  const code = process.exitCode ?? 0;
  process.exitCode = undefined;
  return code;
};
const checked = () => rows.filter((r) => r.fin_checked_at).length;

test("saves parsed figures", async () => {
  rows = companies(3);
  assert.equal(await run(), 0);
  assert.equal(checked(), 3);
  assert.equal(rows[0].fin_net_assets, 12345);
  assert.match(lines.at(-1), /Done\. 3 saved, 3 had parseable figures, 0 left/);
});

const FAILURES = {
  429: status(429), 500: status(500), 503: status(503), 403: status(403),
  network: () => { throw new TypeError("fetch failed"); },
  timeout: () => { throw new DOMException("timed out", "TimeoutError"); },
};
for (const [name, fail] of Object.entries(FAILURES)) {
  for (const step of ["list", "meta", "content"]) {
    test(`${name} at the ${step} step saves nothing for that company, and the rest carry on`, async () => {
      rows = companies(3);
      answer[step] = (n) => (n === "00000002" ? fail() : null);
      assert.equal(await run(), 0);
      assert.deepEqual(rows[1], { number: "00000002" });
      assert.equal(checked(), 2);
      assert.equal(asked.filter((a) => a === `00000002 ${step}`).length, 2, "tried twice");
      assert.match(lines.at(-1), /2 saved, .* 1 left for a later run/);
    });
  }
}

test("a failure that clears up on the second try is saved", async () => {
  rows = companies(1);
  let n = 0;
  answer.list = () => (n++ ? null : status(503)());
  assert.equal(await run(), 0);
  assert.equal(rows[0].fin_net_assets, 12345);
});

test("genuine blanks are still saved", async () => {
  rows = companies(5);
  const blank = {
    "00000001": Response.json({ items: [] }), // nothing filed
    "00000002": status(404)(), // no filing history
    "00000003": Response.json({ items: [filing("00000003", { description: "accounts-with-accounts-type-dormant" })] }),
  };
  answer.list = (n) => blank[n];
  answer.meta = (n) => (n === "00000004" ? Response.json({ resources: { "application/pdf": {} } }) : null);
  answer.content = (n) => (n === "00000005" ? status(406)() : null);
  assert.equal(await run(), 0);
  assert.equal(checked(), 5);
  assert.deepEqual(rows.map((r) => r.fin_accounts_type), [null, null, "dormant", "micro-entity", "micro-entity"]);
  assert.ok(rows.every((r) => r.fin_net_assets === null));
});

test("companies left behind don't block the queue", async () => {
  rows = companies(450);
  answer.list = (n) => (Number(n) % 10 === 0 ? status(500)() : null);
  assert.equal(await run(), 0);
  assert.equal(checked(), 405);
  assert.equal(asked.filter((a) => a === "00000010 list").length, 2, "tried in one page only");
});

test("an outage stops the run early with a failing exit code", async () => {
  rows = companies(450);
  answer.list = status(503);
  assert.equal(await run(), 1);
  assert.equal(checked(), 0);
  assert.ok(asked.length < 60, `asked ${asked.length}`);
  assert.match(lines.at(-1), /Stopped early: 20 companies in a row failed/);
});

test("a refused key stops the run at once", async () => {
  rows = companies(50);
  answer.list = status(401);
  assert.equal(await run(), 1);
  assert.equal(checked(), 0);
  assert.ok(asked.length <= 4);
});

test("a row that can't be saved counts as left, and --limit is kept", async () => {
  rows = companies(30);
  saveStatus = 500;
  assert.equal(await run("--limit", "10"), 0);
  assert.match(lines.at(-1), /0 saved, 0 had parseable figures, 10 left/);
});

test("a database that refuses saves stops the run too", async () => {
  rows = companies(300);
  saveStatus = 500;
  assert.equal(await run(), 1);
  assert.match(lines.at(-1), /Stopped early: 20 companies in a row failed/);
});
