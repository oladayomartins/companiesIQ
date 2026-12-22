// "What do you sell?": who is asked, and is the answer really saved?
// Runs the real code against fakes.  npm run test:onboarding
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

let db, user;
const fail = new Set();
beforeEach(() => {
  fail.clear();
  user = { id: "u1", email: "jane@example.com" };
  db = { profiles: [{ id: "u1", email: "jane@example.com" }] };
});
const stubs = { "lib/supabase/server": { getCurrentUser: async () => user, getSupabaseAdmin: () => fakeDb(db, { fail }) } };
const { onboardingQuestions, lensColumns } = await load("lib/onboarding.ts");
const { getOnboardingState } = await load("lib/profile.ts", stubs);
const profileApi = await load("app/api/profile/route.ts", stubs);
const lensApi = await load("app/api/lens/route.ts", stubs);
const send = (api, body) => api.POST(new Request("http://x/", { method: "POST", body: JSON.stringify(body) }));

test("a new account is asked for both", () => {
  assert.deepEqual(onboardingQuestions({}), { askName: true, askLens: true });
});

test("accounts from before the question are asked it once, without the name", () => {
  const before = { onboarded_at: "2026-11-01T00:00:00Z" };
  assert.deepEqual(onboardingQuestions(before), { askName: false, askLens: true });
  assert.deepEqual(onboardingQuestions({ onboarded_at: "2026-12-23T00:00:00Z" }), { askName: false, askLens: false });
});

test("a name captured at checkout doesn't hide the question, and an answer does", () => {
  assert.deepEqual(onboardingQuestions({ full_name: "Jane" }), { askName: false, askLens: true });
  assert.deepEqual(onboardingQuestions({ full_name: "Jane", lens_profile: "legal" }), { askName: false, askLens: false });
});

test("only our own answers are accepted, and free text only with Other", () => {
  assert.equal(lensColumns("nonsense", null), null);
  assert.equal(lensColumns("constructor", null), null);
  assert.equal(lensColumns(undefined, null), null);
  assert.deepEqual(lensColumns("legal", "waste"), { lens_profile: "legal", lens_other: null });
  assert.deepEqual(lensColumns("other", " waste "), { lens_profile: "other", lens_other: "waste" });
});

test("answering saves it and stops the questions", async () => {
  const r = await send(profileApi, { lens_profile: "accountancy", full_name: "Jane", company: "Acme", onboarded: true });
  assert.equal(r.status, 200);
  assert.equal(db.profiles[0].lens_profile, "accountancy");
  assert.equal(db.profiles[0].full_name, "Jane");
  const q = await getOnboardingState(user);
  assert.equal(q.askName || q.askLens, false);
});

test("skipping stops the questions without inventing an answer", async () => {
  await send(profileApi, { onboarded: true });
  assert.equal(db.profiles[0].lens_profile, undefined);
  const q = await getOnboardingState(user);
  assert.equal(q.askName || q.askLens, false);
});

test("a failed save is reported, and a failed read asks nothing", async () => {
  fail.add("profiles.upsert");
  assert.equal((await send(profileApi, { lens_profile: "legal" })).status, 500);
  assert.equal((await send(lensApi, { profile: "legal" })).status, 500);
  fail.add("profiles.select");
  const q = await getOnboardingState(user);
  assert.equal(q.askName || q.askLens, false);
});

test("any signed-in account can save from the picker, even with no profile row", async () => {
  db.profiles = [];
  assert.equal((await send(lensApi, { profile: "web_agency" })).status, 200);
  assert.equal(db.profiles[0].lens_profile, "web_agency");
  assert.equal((await send(lensApi, { profile: "nonsense" })).status, 400);
  user = null;
  assert.equal((await send(lensApi, { profile: "legal" })).status, 401);
  assert.equal((await send(profileApi, { lens_profile: "legal" })).status, 401);
});

test("a bad answer leaves the account untouched", async () => {
  assert.equal((await send(profileApi, { lens_profile: "nonsense", onboarded: true })).status, 400);
  assert.equal(db.profiles[0].onboarded_at, undefined);
});
