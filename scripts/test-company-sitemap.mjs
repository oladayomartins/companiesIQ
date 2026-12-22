// The company pages listed for search engines. Supabase returns at most 1,000
// rows per read; asking for more once left 97% of the list out, silently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./lib-loader.mjs";

const CAP = 1000;
/** A companies table that caps reads like the real one. */
function db(total, { failAt = Infinity, failCount = false, repeat = false } = {}) {
  const calls = [];
  const from = () => {
    let head = false;
    let range = [0, CAP - 1];
    const q = {
      select: (_c, o) => ((head = !!o?.head), q),
      not: (...a) => (calls.push(["not", ...a]), q),
      or: (...a) => (calls.push(["or", ...a]), q),
      order: () => q,
      range: (a, b) => ((range = [a, b]), q),
      then: (ok, bad) => Promise.resolve().then(() => {
        if (head) return failCount ? { count: null, error: { message: "down" } } : { count: total, error: null };
        calls.push(["read", ...range]);
        if (range[0] >= failAt) return { data: null, error: { message: "down" } };
        const n = Math.max(0, Math.min(CAP, range[1] - range[0] + 1, total - range[0]));
        // `repeat`: the first row of each later read was already in the one before.
        return { data: Array.from({ length: n }, (_, i) => ({ number: String(range[0] + i - (repeat && range[0] && i === 0 ? 1 : 0)).padStart(8, "0"), updated_at: null })), error: null };
      }).then(ok, bad),
    };
    return q;
  };
  return { client: { from }, calls };
}
const stub = (client) => ({ "lib/supabase/server": { getSupabaseAdmin: () => client } });
const lib = (client) => load("lib/sitemap-companies.ts", stub(client));
const part = async (client, id) => (await load("app/companies-sitemap/[id]/route.ts", stub(client))).GET(new Request("https://x.test/"), { params: Promise.resolve({ id }) });

test("the whole first stage is listed, and no more", async () => {
  const { client, calls } = db(64_026);
  const m = await lib(client);
  const rows = await m.companyChunk(0);
  assert.equal(rows.length, m.COMPANY_SITEMAP_LIMIT);
  assert.equal(new Set(rows.map((r) => r.number)).size, rows.length);
  assert.ok(calls.filter((c) => c[0] === "read").every(([, a, b]) => b - a < CAP), "never asks for more than one read can return");
  assert.equal(await m.companyChunks(), 1);
  // Every query, the count included, asks only for companies with a figure to show.
  const ors = calls.filter((c) => c[0] === "or");
  assert.equal(ors.length, calls.filter((c) => c[0] === "read").length + 1);
  for (const [, f] of ors) assert.equal(f, "fin_turnover.not.is.null,fin_net_assets.not.is.null,fin_cash.not.is.null,fin_employees.not.is.null");
});

test("a small table stops at its end, and a company is listed once", async () => {
  assert.equal((await (await lib(db(2_500).client)).companyChunk(0)).length, 2_500);
  const rows = await (await lib(db(2_500, { repeat: true }).client)).companyChunk(0);
  assert.equal(new Set(rows.map((r) => r.number)).size, rows.length);
});

test("a database fault never publishes a short or empty list", async () => {
  await assert.rejects((await lib(db(64_026, { failAt: 3000 }).client)).companyChunk(0), /read failed/);
  assert.equal(await (await lib(db(64_026, { failCount: true }).client)).companyChunks(), 1);
});

test("without a database there is nothing to list, and no crash", async () => {
  const m = await lib(null);
  assert.deepEqual([await m.companyChunks(), await m.companyChunk(0)], [0, []]);
});

test("the files are valid, and ones that don't exist are 404s", async () => {
  const { client } = db(64_026);
  const ok = await part(client, "0");
  assert.equal(ok.status, 200);
  assert.equal((await ok.text()).match(/<loc>https:\/\/[^<]+\/company\/\d{8}<\/loc>/g).length, 10_000);
  for (const id of ["1", "abc", "-1", "0x1", "99999"]) assert.equal((await part(client, id)).status, 404, id);
  const index = await (await (await load("app/companies-sitemap.xml/route.ts", stub(client))).GET()).text();
  assert.equal(index.match(/<sitemap>/g).length, 1);
  assert.match(index, /\/companies-sitemap\/0</);
});
