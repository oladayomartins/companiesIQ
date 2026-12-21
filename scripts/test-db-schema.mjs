// The deploy-time database check (scripts/check-db-schema.mjs). No network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { expectedSchema, findGaps, main } from "./check-db-schema.mjs";

const dir = new URL("../supabase/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") }));
const complete = () => new Map([...expectedSchema(files)].map(([t, c]) => [t, new Set(c.keys())]));
const without = (table, column) => {
  const live = complete();
  if (column) live.get(table).delete(column);
  else live.delete(table);
  return live;
};
const DB = { NEXT_PUBLIC_SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_ROLE_KEY: "secret-key" };
const run = (live, env = {}, strict = false) => main({ env: { ...DB, ...env }, strict, read: async () => live });

const real = { log: console.log, warn: console.warn, error: console.error };
let out = "";
before(() => { for (const k of Object.keys(real)) console[k] = (m) => (out += m + "\n"); });
after(() => Object.assign(console, real));

test("reads columns, not constraints, comments or commas inside brackets", () => {
  const got = expectedSchema([{ name: "a.sql", sql: `
    create table if not exists public.t (
      id uuid primary key, -- a note, with a comma
      price numeric(10, 2) default 0, kind text default 'a,b(' check (kind in ('a', 'b')),
      unique (id, kind), foreign key (id) references public.u (id)
    );
    alter table public.t add column if not exists one text, add column two int;
    -- alter table public.t add column nope text;
    alter table public.t enable row level security;` }]);
  assert.deepEqual([...got.get("t").keys()], ["id", "price", "kind", "one", "two"]);
});

test("every create table in supabase/*.sql is understood", () => {
  const count = files.reduce((n, f) => n + (f.sql.replace(/--[^\n]*/g, "").match(/create\s+table/gi)?.length ?? 0), 0);
  const got = expectedSchema(files);
  assert.equal(got.size, count);
  for (const [table, columns] of got) assert.ok(columns.size > 1, table);
});

test("names a missing column or table, and the file that defines it", () => {
  assert.deepEqual(findGaps(expectedSchema(files), complete()), []);
  assert.deepEqual(findGaps(expectedSchema(files), without("alerts", "sic")), ['column "alerts.sic" is missing (defined in supabase/schema.sql)']);
  assert.deepEqual(findGaps(expectedSchema(files), without("watchlist_checks")), ['table "watchlist_checks" is missing (defined in supabase/watchlist-monitoring.sql)']);
});

test("a gap stops a production deploy, and only warns on previews and locally", async () => {
  const gap = without("alerts", "sic");
  assert.equal(await run(gap, { VERCEL_ENV: "production" }), 1);
  assert.equal(await run(gap, { VERCEL_ENV: "preview" }), 0);
  assert.equal(await run(gap), 0);
  assert.equal(await run(gap, {}, true), 1);
  assert.equal(await run(complete(), { VERCEL_ENV: "production" }), 0);
});

test("missing settings or a Supabase outage never block a deploy, and the key is never printed", async () => {
  const read = async () => { throw new Error("Supabase answered HTTP 503"); };
  assert.equal(await main({ env: { ...DB, VERCEL_ENV: "production" }, read }), 0);
  assert.equal(await main({ env: { VERCEL_ENV: "production" }, read }), 0);
  assert.equal(await main({ env: DB, strict: true, read }), 1);
  assert.ok(!out.includes("secret-key"));
});
