// The marketing pages' live figures survive a deploy: when the register refuses,
// they show the last complete reading.   npm run test:dashboard
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

const real = globalThis.fetch;
let refuse, tables, fail;
beforeEach(() => {
  [refuse, tables, fail] = [() => false, {}, new Set()];
  process.env.COMPANIES_HOUSE_API_KEY = "ch";
  globalThis.fetch = async (url) => {
    const p = new URL(url).searchParams;
    const date = p.get("incorporated_from");
    if (refuse(p)) return new Response("{}", { status: 500 });
    const items = [{ company_number: "17000001", company_name: "NEW LTD", company_status: "active", date_of_creation: date, sic_codes: ["41202"], registered_office_address: { locality: "LEEDS", postal_code: "LS1 1AA" } }];
    return Response.json({ hits: 1, items });
  };
});
afterEach(() => (globalThis.fetch = real));

let retries;
const lib = () => {
  retries = 0;
  const db = fakeDb(tables, { fail });
  return load("lib/register-snapshot.ts", {
    "next/cache": { unstable_cache: (fn, [key]) => (key === "register-snapshot-retry" ? async () => ++retries : fn) },
    "lib/supabase/server": { getSupabaseAdmin: () => db },
  });
};
const row = () => tables.research_datasets?.[0];

test("a refused build shows the last complete reading, and still retries", async () => {
  assert.equal(await (await lib()).saveRegisterSnapshot(), true);
  const saved = structuredClone(row().payload);
  assert.equal(saved.daily.length, 30);
  assert.equal(saved.newest[0].name, "New LTD");
  refuse = () => true;
  assert.deepEqual(await (await lib()).getRegisterSnapshot(), saved);
  assert.equal(retries, 1);
});

test("one missing day is enough to use the saved reading, not to overwrite it", async () => {
  await (await lib()).saveRegisterSnapshot();
  const before = structuredClone(row());
  const gap = new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10);
  refuse = (p) => p.get("incorporated_from") === gap && p.get("incorporated_to") === gap;
  const s = await lib();
  assert.equal(await s.saveRegisterSnapshot(), false);
  assert.deepEqual(row(), before);
  assert.ok((await s.getRegisterSnapshot()).daily.every((d) => d.value === 1));
});

test("a complete reading is used as it is, with no retry", async () => {
  tables.research_datasets = [{ slug: "_register-snapshot", generated_at: new Date().toISOString(), payload: { registered: 999 } }];
  assert.equal((await (await lib()).getRegisterSnapshot()).registered, 1);
  assert.equal(retries, 0);
});

test("a reading over a day old, or no database, is never shown as current", async () => {
  await (await lib()).saveRegisterSnapshot();
  refuse = () => true;
  row().generated_at = new Date(Date.now() - 25 * 3_600_000).toISOString();
  assert.equal((await (await lib()).getRegisterSnapshot()).registered, null);
  fail.add("research_datasets.select");
  assert.deepEqual((await (await lib()).getRegisterSnapshot()).daily, []);
});

test("pages that only show totals fall back to the saved ones too", async () => {
  assert.equal((await (await lib()).getRegisterTotals()).incorporations, 1);
  assert.equal(retries, 0);
  await (await lib()).saveRegisterSnapshot();
  Object.assign(row().payload.kpis, { incorporations: 58_000 });
  refuse = () => true;
  assert.equal((await (await lib()).getRegisterTotals()).incorporations, 58_000);
  assert.equal(retries, 1);
  delete row().payload.kpis; // a copy saved before totals were kept
  assert.equal(await (await lib()).getRegisterTotals(), null);
});

test("sector counts fall back one sector at a time", async () => {
  const saved = await (await lib()).saveSectorTotals();
  assert.equal(saved, 7);
  tables.research_datasets.forEach((r) => (r.payload.active = 500));
  refuse = (p) => p.getAll("sic_codes").join().includes("41202"); // Construction only
  const s = await lib();
  assert.equal(await s.saveSectorTotals(), 6);
  assert.equal((await s.getSectorTotals("Construction")).active, 500, "the saved count is kept");
  assert.equal((await s.getSectorTotals("Technology")).active, 1, "the others are read live");
  assert.equal(retries, 1);
});

test("the saved row can't be downloaded as a research dataset", async () => {
  await (await lib()).saveRegisterSnapshot();
  const { getDataset } = await load("lib/research/store.ts", { "lib/supabase/server": { getSupabaseAdmin: () => fakeDb(tables) } });
  assert.equal(await getDataset("_register-snapshot"), null);
});

test("every trade code has a plain name", async () => {
  const [{ classifySic }, { SIC_2007 }] = [await load("lib/sic.ts"), await load("lib/sic-2007.ts")];
  const unnamed = SIC_2007.map(([code]) => code).filter((code) => /SIC|Unclassified/.test(classifySic(code).category + classifySic(code).division));
  assert.deepEqual(unnamed, []);
});
