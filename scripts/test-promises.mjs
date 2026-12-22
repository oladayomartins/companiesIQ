// What the site promises, checked against what the product does.
// No network: Companies House is faked. Run: npm run test:promises
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { load } from "./lib-loader.mjs";

process.env.COMPANIES_HOUSE_API_KEY = "test";
const register = Array.from({ length: 260 }, (_, i) => ({
  transaction_id: `t${i}`, date: "2020-01-01", type: "CS01", description: "confirmation-statement",
}));
let asked = [];
let down = false;
globalThis.fetch = async (url) => {
  asked.push(String(url));
  if (down) return new Response("{}", { status: 500 });
  const q = new URL(url).searchParams;
  const start = Number(q.get("start_index") ?? 0);
  return Response.json({ total_count: register.length, items: register.slice(start, start + Number(q.get("items_per_page"))) });
};

let user = { id: "u1" };
let paid = true;
const { GET } = await load("app/api/filings/route.ts", {
  "lib/supabase/server": { getCurrentUser: async () => user },
  "lib/access": { canUseHistoricalData: async () => paid },
});
const { appendFilings, FIRST_FILINGS } = await load("lib/filings.ts");
const { getFilingHistory } = await load("lib/companies-house.ts");
const call = (qs) => GET(new Request(`https://x.test/api/filings?${qs}`));

test("a paying reader can reach every filing, with none missing or repeated", async () => {
  let shown = await getFilingHistory("00445790");
  assert.equal(shown.length, FIRST_FILINGS);
  let next = shown.length;
  let pages = 0;
  while (next != null) {
    const res = await call(`number=00445790&start=${next}`);
    assert.equal(res.status, 200);
    const page = await res.json();
    assert.equal(page.total, 260);
    shown = appendFilings(shown, page.filings);
    next = page.next;
    assert.ok(++pages < 10, "paging must end");
  }
  assert.deepEqual(shown.map((f) => f.id), register.map((f) => f.transaction_id));
  assert.equal(pages, 3);
});

test("overlapping pages don't repeat a filing", () => {
  const f = (id) => ({ id, date: "2020-01-01", type: "AA", label: "x" });
  assert.deepEqual(appendFilings([f("a"), f("b")], [f("b"), f("c")]).map((x) => x.id), ["a", "b", "c"]);
});

test("older filings need the plan, and refused calls cost no register request", async () => {
  asked = [];
  paid = false;
  assert.equal((await call("number=00445790&start=25")).status, 403);
  user = null;
  assert.equal((await call("number=00445790&start=25")).status, 401);
  user = { id: "u1" };
  paid = true;
  for (const bad of ["number=../x&start=25", "number=00445790&start=-1", "number=00445790&start=1.5", "start=25"]) {
    assert.equal((await call(bad)).status, 400, bad);
  }
  assert.equal(asked.length, 0);
});

test("a busy register is reported, not shown as the end of the history", async () => {
  down = true;
  assert.equal((await call("number=00445790&start=25")).status, 502);
  down = false;
});

test("the pages don't claim what the product doesn't do", () => {
  // Alerts and monitoring run once a day; history is complete, not ten years.
  const claims = [
    /real-time (signal |change |new-formation )?alerts/i,
    /(told|alerted|notified|alerts) the moment/i,
    /10-year\s+filing|decade of filing/i,
    /unlimited watchlists/i,
    /Live counts unavailable/,
    // Sold on Enterprise until 2026-12 with nothing built behind them.
    /custom signal models?/i,
    /bulk data delivery/i,
    /dedicated success manager/i,
    /\bSLA\b/,
  ];
  const files = ["app", "components", "lib"].flatMap((d) =>
    readdirSync(d, { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => join(d, f))
  );
  assert.ok(files.length > 100);
  const found = files.flatMap((f) => {
    const text = readFileSync(f, "utf8");
    return claims.filter((c) => c.test(text)).map((c) => `${f}: ${c}`);
  });
  assert.deepEqual(found, []);
});
