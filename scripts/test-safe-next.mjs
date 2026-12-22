// After signing in, people only ever land on this site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { load } from "./lib-loader.mjs";

const { safeNext } = await load("lib/safe-next.ts");
const GOOD = ["/app", "/app/upgrade?plan=analyst&interval=annual", "/company/07524813", "/join/abc", "/search?q=a%20b&sector=tech#saved", "/pricing?next=https://evil.test"];
const BAD = [null, undefined, "", "app", "https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "/\n/evil.test", "/.//evil.test", "/x/..//evil.test", "\\\\evil.test", " https://evil.test", "javascript:alert(1)", "data:text/html,x", "//["];

test("pages on this site are kept exactly", () => {
  for (const p of GOOD) assert.equal(safeNext(p), p);
});

test("anything that could leave the site goes to the app instead", () => {
  for (const p of BAD) assert.equal(safeNext(p), "/app", JSON.stringify(p));
});

test("the sign-in callback never redirects to another site", async () => {
  const supabase = { auth: { exchangeCodeForSession: async () => ({ error: null }) } };
  for (const client of [supabase, null]) {
    const { GET } = await load("app/auth/callback/route.ts", { "lib/supabase/server": { getSupabaseServer: async () => client } });
    const go = async (next) => (await GET(new NextRequest(`https://x.test/auth/callback?code=c&next=${encodeURIComponent(next)}`))).headers.get("location");
    for (const p of BAD.filter(Boolean)) assert.equal(await go(p), "https://x.test/app");
    assert.equal(await go("/app/upgrade?plan=team"), "https://x.test/app/upgrade?plan=team");
  }
});
