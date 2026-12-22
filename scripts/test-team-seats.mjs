// Team seats: who gets in, who pays, and what a seat change charges.
// Runs the real code against fakes.   npm run test:subscribers
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { load, fakeDb } from "./lib-loader.mjs";

Object.assign(process.env, {
  RESEND_API_KEY: "k", ALERTS_FROM_EMAIL: "a@example.com", STRIPE_SECRET_KEY: "sk", STRIPE_WEBHOOK_SECRET: "wh",
  STRIPE_PRICE_ANALYST_MONTHLY: "p_analyst", STRIPE_PRICE_TEAM_MONTHLY: "p_team",
});
const { NextRequest } = await import("next/server.js");
const realFetch = globalThis.fetch;
const realError = console.error;
let mail, mailStatus;
beforeEach(() => {
  mail = [];
  mailStatus = 200;
  console.error = () => {}; // failures below are deliberate
  globalThis.fetch = async (_url, init) => (mail.push(JSON.parse(init.body)), Response.json({}, { status: mailStatus }));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

const at = (n) => `2026-12-0${n}T09:00:00+00:00`;
const OWNER = { id: "own", email: "boss@example.com" };
const ANA = { id: "ana", email: "Ana@Example.com" };
const team = (seats, over = {}) => ({ user_id: "own", plan: "team", status: "active", seats, stripe_customer_id: "cus", stripe_subscription_id: "s1", ...over });
const member = (id, n = 1, owner_id = "own") => ({ member_id: id, owner_id, email: `${id}@example.com`, joined_at: at(n) });
const supabase = (db, user = null) => ({ getSupabaseAdmin: () => db, getCurrentUser: async () => user, getSupabaseServer: async () => db });
const lib = (path, db, user) => load(path, { "lib/supabase/server": supabase(db, user) });
const json = async (res) => ({ status: res.status, body: await res.json() });

// ---- access -------------------------------------------------------------------
const planOf = async (tables, id, opts) => (await lib("lib/access.ts", fakeDb(tables, opts))).getUserPlanById(id);

test("a teammate gets the team's plan; a stranger doesn't", async () => {
  const t = { subscriptions: [team(2)], team_members: [member("ana")] };
  assert.equal(await planOf(t, "ana"), "team");
  assert.equal(await planOf(t, "own"), "team");
  assert.equal(await planOf(t, "zed"), "free");
});

test("access never exceeds the seats paid for: the earliest to join keep theirs", async () => {
  const t = { subscriptions: [team(2)], team_members: [member("late", 5), member("ana", 2)] };
  assert.equal(await planOf(t, "ana"), "team");
  assert.equal(await planOf(t, "late"), "free");
  t.subscriptions[0].seats = 1;
  assert.equal(await planOf(t, "ana"), "free");
});

test("teammates lose access when the team stops paying or moves to a one-person plan", async () => {
  for (const over of [{ status: "canceled" }, { status: "past_due" }, { plan: "analyst" }]) {
    assert.equal(await planOf({ subscriptions: [team(3, over)], team_members: [member("ana")] }, "ana"), "free");
  }
});

test("the better of a person's own plan and their seat applies", async () => {
  const own = { user_id: "ana", plan: "analyst", status: "active", seats: 1 };
  assert.equal(await planOf({ subscriptions: [team(2), own], team_members: [member("ana")] }, "ana"), "team");
  assert.equal(await planOf({ subscriptions: [team(1), own], team_members: [member("ana")] }, "ana"), "analyst");
});

test("a failed team lookup never takes away someone's own plan, and scheduled jobs stop rather than guess", async () => {
  const t = { subscriptions: [{ user_id: "ana", plan: "analyst", status: "active" }] };
  const fail = new Set(["team_members.select"]);
  assert.equal(await planOf(t, "ana", { fail }), "analyst");
  const { planForJob } = await lib("lib/access.ts", fakeDb(t, { fail }));
  await assert.rejects(planForJob("ana"));
});

test("scheduled emails go to the teammate's own address on the team's plan", async () => {
  const { planForJob } = await lib("lib/access.ts", fakeDb({ subscriptions: [team(2)], team_members: [member("ana")] }));
  const r = await planForJob("ana");
  assert.deepEqual([r.email, r.paid, r.caps.alerts], ["ana@example.com", true, true]);
});

// ---- invitations ----------------------------------------------------------------
const invite = async (tables, email, user = OWNER) => (await lib("lib/team.ts", fakeDb(tables))).inviteTeammate(user, email);
const accept = async (tables, link, user = ANA) => (await lib("lib/team.ts", fakeDb(tables))).acceptInvite(user, link.split("/join/")[1]);

test("invite, accept, in: the link works once and only a hash of it is stored", async () => {
  const t = { subscriptions: [team(2)] };
  const r = await invite(t, " ana@EXAMPLE.com ");
  assert.equal(r.ok, true);
  assert.equal(mail[0].to, "ana@example.com");
  assert.ok(mail[0].html.includes(r.link));
  assert.ok(!JSON.stringify(t.team_invites).includes(r.link.split("/join/")[1]));
  assert.equal(await planOf(t, "ana"), "free", "an invitation alone gives nothing");
  assert.equal((await accept(t, r.link)).ok, true);
  assert.equal(await planOf(t, "ana"), "team");
  assert.equal(t.team_invites.length, 0);
  assert.equal((await accept(t, r.link)).status, 410);
});

test("a forwarded invitation is refused, and so is an expired one", async () => {
  const t = { subscriptions: [team(3)] };
  const { link } = await invite(t, "ana@example.com");
  assert.equal((await accept(t, link, { id: "zed", email: "zed@example.com" })).status, 403);
  t.team_invites[0].expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await accept(t, link)).status, 410);
  assert.equal((t.team_members ?? []).length, 0);
});

test("open invitations hold a seat; resending doesn't take another, and replaces the old link", async () => {
  const t = { subscriptions: [team(2)] };
  const first = await invite(t, "ana@example.com");
  assert.equal((await invite(t, "bob@example.com")).status, 409);
  const again = await invite(t, "ana@example.com");
  assert.equal(again.ok, true);
  assert.equal(t.team_invites.length, 1);
  assert.equal((await accept(t, first.link)).status, 410);
  assert.equal((await accept(t, again.link)).ok, true);
});

test("invitations need a plan with teammates, a real address, and somebody new", async () => {
  assert.equal((await invite({ subscriptions: [team(3, { plan: "analyst" })] }, "ana@example.com")).status, 403);
  assert.equal((await invite({}, "ana@example.com")).status, 403);
  const t = { subscriptions: [team(5)], team_members: [member("ana")] };
  for (const bad of ["", "nope", "a@b", "a b@c.com", "x@y.com,z@y.com", null, 7]) assert.equal((await invite(t, bad)).status, 400, String(bad));
  assert.equal((await invite(t, "BOSS@example.com")).status, 400);
  assert.equal((await invite(t, "ana@example.com")).status, 409);
  assert.equal(mail.length, 0);
});

test("an invitation whose email fails is kept, and says so", async () => {
  mailStatus = 500;
  const t = { subscriptions: [team(2)] };
  const r = await invite(t, "ana@example.com");
  assert.deepEqual([r.ok, r.emailed, t.team_invites.length], [true, false, 1]);
});

test("nobody joins two teams, a full team, or a team when they own one", async () => {
  const t = { subscriptions: [team(2)] };
  const { link } = await invite(t, "ana@example.com");
  t.team_members = [member("ana", 1, "other")];
  assert.equal((await accept(t, link)).status, 409);
  t.team_members = [];
  t.subscriptions.push(team(2, { user_id: "ana" }));
  assert.equal((await accept(t, link)).status, 409);
  t.subscriptions.pop();
  t.subscriptions[0].seats = 1;
  assert.equal((await accept(t, link)).status, 409);
});

test("only the account holder can remove their teammate or withdraw their invitation", async () => {
  const t = { subscriptions: [team(3)], team_members: [member("ana")], team_invites: [{ id: "i1", owner_id: "own", email: "x@example.com" }] };
  const { removeTeammate, cancelInvite } = await lib("lib/team.ts", fakeDb(t));
  await removeTeammate("mallory", "ana");
  await cancelInvite("mallory", "i1");
  assert.deepEqual([t.team_members.length, t.team_invites.length], [1, 1]);
  await removeTeammate("own", "ana");
  await cancelInvite("own", "i1");
  assert.deepEqual([t.team_members.length, t.team_invites.length], [0, 0]);
});

// ---- paying for seats -------------------------------------------------------------
const sub = (over = {}) => ({
  id: "s1", status: "active", customer: "cus", metadata: { user_id: "own" }, cancel_at_period_end: false, cancel_at: null, pending_update: null, ...over,
  items: { data: [{ id: "it", quantity: over.quantity ?? 2, price: { id: over.price ?? "p_team", unit_amount: 12900, recurring: { interval: "month" } }, current_period_end: 1_900_000_000 }] },
});
function stripeFake(current, { pending = false } = {}) {
  const calls = { preview: [], update: [], checkout: [], portal: [] };
  class Stripe {
    subscriptions = {
      retrieve: async () => current,
      list: async () => ({ data: current ? [current] : [] }),
      update: async (id, p) => (calls.update.push(p), pending ? { ...current, pending_update: {}, latest_invoice: { hosted_invoice_url: "https://pay" } } : current),
    };
    invoices = { createPreview: async (p) => (calls.preview.push(p), { amount_due: 6450 }) };
    checkout = { sessions: { create: async (p) => (calls.checkout.push(p), { id: "cs", url: "https://checkout" }) } };
    billingPortal = { sessions: { create: async (p) => (calls.portal.push(p), { url: "https://portal" }) } };
    webhooks = { constructEvent: () => this.constructor.event };
  }
  return { Stripe, calls };
}
const route = async (path, tables, stripe, user = OWNER) =>
  (await load(path, {
    "lib/supabase/server": supabase(fakeDb(tables), user), stripe: { default: stripe.Stripe }, "lib/growth/events": { recordGrowthEvent: async () => {} },
    "lib/leads": { markPurchased: async () => {}, recordFunnelEvent: async () => {} },
    "lib/profile": { setProfileNameIfEmpty: async () => {} }, "lib/ga-mp": { sendGa4Purchase: async () => {}, isGaServerPurchaseEnabled: () => false },
  })).POST;
const post = (body) => new NextRequest("https://x.test/api", { method: "POST", body: JSON.stringify(body) });
const seatsCall = async (tables, stripe, body, user) => json(await (await route("app/api/team/seats/route.ts", tables, stripe, user))(post(body)));
const nowS = () => Math.floor(Date.now() / 1000);

test("adding a seat: the price is shown first, and the change charges at that same moment", async () => {
  const t = { subscriptions: [team(2)] };
  const s = stripeFake(sub());
  const q = await seatsCall(t, s, { seats: 3 });
  assert.deepEqual([q.status, q.body.dueNow, q.body.from, q.body.price], [200, 64.5, 2, 387]);
  assert.equal(s.calls.update.length, 0, "a quote changes nothing");
  assert.equal(t.subscriptions[0].seats, 2);
  const done = await seatsCall(t, s, { seats: 3, from: 2, prorationDate: q.body.prorationDate });
  assert.equal(done.status, 200);
  const u = s.calls.update[0];
  assert.deepEqual(u.items, [{ id: "it", quantity: 3 }]);
  assert.deepEqual([u.proration_behavior, u.payment_behavior, u.proration_date], ["always_invoice", "pending_if_incomplete", s.calls.preview[0].subscription_details.proration_date]);
  assert.equal(t.subscriptions[0].seats, 3);
});

test("no seat is given until its payment succeeds", async () => {
  const t = { subscriptions: [team(2)] };
  const r = await seatsCall(t, stripeFake(sub(), { pending: true }), { seats: 3, from: 2, prorationDate: nowS() });
  assert.deepEqual([r.body.pending, r.body.payUrl, t.subscriptions[0].seats], [true, "https://pay", 2]);
});

test("a seat can't be bought at a chosen moment's price, twice, or without the current count", async () => {
  const s = stripeFake(sub());
  const t = { subscriptions: [team(2)] };
  for (const prorationDate of [nowS() + 86_400, nowS() - 86_400, undefined, "1", 1.5]) {
    assert.equal((await seatsCall(t, s, { seats: 3, from: 2, prorationDate })).status, 409);
  }
  assert.equal((await seatsCall(t, s, { seats: 3, from: 1, prorationDate: nowS() })).status, 409);
  assert.equal((await seatsCall(t, s, { seats: 2 })).status, 409);
  for (const seats of [0, -1, 1.5, 51, "3", null]) assert.equal((await seatsCall(t, s, { seats })).status, 400);
  assert.equal(s.calls.update.length, 0);
});

test("removing a seat gives no refund and never drops somebody who is using one", async () => {
  const s = stripeFake(sub({ quantity: 3 }));
  const t = { subscriptions: [team(3)], team_members: [member("ana")] };
  assert.equal((await seatsCall(t, s, { seats: 1, from: 3 })).status, 409);
  assert.equal((await seatsCall(t, s, { seats: 2, from: 3 })).status, 200);
  assert.deepEqual(s.calls.update, [{ items: [{ id: "it", quantity: 2 }], proration_behavior: "none" }]);
});

test("seats can't change on another plan, an unpaid or cancelling one, or by a teammate", async () => {
  const t = { subscriptions: [team(2)], team_members: [member("ana")] };
  for (const [over, status] of [[{ price: "p_analyst" }, 403], [{ status: "past_due" }, 409], [{ cancel_at_period_end: true }, 409]]) {
    const s = stripeFake(sub(over));
    assert.equal((await seatsCall(t, s, { seats: 3, from: 2, prorationDate: nowS() })).status, status);
    assert.equal(s.calls.update.length, 0);
  }
  assert.equal((await seatsCall(t, stripeFake(sub()), { seats: 3 }, ANA)).status, 403);
  assert.equal((await seatsCall(t, stripeFake(sub()), { seats: 3 }, null)).status, 401);
});

test("Stripe's own record of the seats is what we store", async () => {
  const t = { subscriptions: [team(1)] };
  const s = stripeFake(sub({ quantity: 4 }));
  s.Stripe.event = { id: "e", type: "customer.subscription.updated", data: { object: sub({ quantity: 4 }) } };
  assert.equal((await (await route("app/api/webhooks/stripe/route.ts", t, s))(post({}))).status, 200);
  assert.equal(t.subscriptions[0].seats, 4);
  s.Stripe.event = { id: "e2", type: "checkout.session.completed", data: { object: { id: "cs", mode: "subscription", client_reference_id: "own", metadata: { plan: "team" }, customer: "cus", subscription: "s1" } } };
  t.subscriptions = [];
  await (await route("app/api/webhooks/stripe/route.ts", t, s))(post({}));
  assert.equal(t.subscriptions[0].seats, 4);
});

test("checkout offers a seat count on Team only, and never bills a teammate twice", async () => {
  const buy = async (plan, tables, s, user = { id: "new", email: "n@example.com" }) => json(await (await route("app/api/subscribe/route.ts", tables, s, user))(post({ plan, interval: "monthly" })));
  const s = stripeFake(null);
  await buy("team", {}, s);
  await buy("analyst", {}, s);
  assert.equal(s.calls.checkout[0].line_items[0].adjustable_quantity.enabled, true);
  assert.equal(s.calls.checkout[1].line_items[0].adjustable_quantity, undefined);
  assert.equal((await buy("team", { subscriptions: [team(2)], team_members: [member("ana")] }, s, ANA)).status, 409);
  assert.equal(s.calls.checkout.length, 2);
});

test("a team of several can't switch to a one-person plan and keep paying for everyone", async () => {
  const s = stripeFake(sub({ quantity: 3 }));
  const r = await json(await (await route("app/api/subscribe/route.ts", { subscriptions: [team(3)] }, s))(post({ plan: "analyst", interval: "monthly" })));
  assert.equal(r.status, 409);
  assert.equal(s.calls.portal.length, 0);
});

test("sales emails skip people whose team pays, and only them", async () => {
  const profile = (id) => ({ id, email: `${id}@example.com`, created_at: at(1), marketing_opt_out: false, growth_token: "t" });
  const t = { profiles: [profile("own"), profile("ana"), profile("late"), profile("zed")], subscriptions: [team(2)], team_members: [member("ana", 1), member("late", 2)] };
  const db = fakeDb(t);
  const from = db.from;
  db.from = (name) => Object.assign(from(name), { gte() { return this; }, not() { return this; } });
  const { loadAccounts } = await lib("lib/growth/engine.ts", db);
  const got = Object.fromEntries((await loadAccounts(db)).map((a) => [a.userId, a.comped]));
  assert.deepEqual(got, { own: false, ana: true, late: false, zed: false });
});
