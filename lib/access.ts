// ============================================================
// Access control — the gate for Pro-tier features.
//
//   • Anonymous / free       → public preview only (the indexable profile).
//   • Active subscription    → full intelligence + Pro tools.
//   • Seat on a team         → the team's plan (lib/team.ts).
//   • Admin / partner        → complimentary full access (no paid sub).
//
// Reads the `subscriptions` table via the service role; degrades gracefully to
// "free" if Supabase admin isn't configured.
// ============================================================
import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { isAdmin, isAdminEmail, isPartner, isPartnerEmail } from "@/lib/admin";
import { planById, type Plan, type PlanId } from "@/lib/subscription";
import { teamSeat } from "@/lib/team";
import { isPaidUp } from "@/lib/team-rules";

type Db = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

/**
 * The plan someone is on: their own subscription, or a seat on their team's
 * when that gives them more. Throws when a lookup fails, so each caller decides
 * what "couldn't check" means.
 */
async function resolvePlan(db: Db, userId: string, { strict }: { strict: boolean }): Promise<string> {
  const { data, error } = await db.from("subscriptions").select("plan,status").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Could not check the account's plan.");
  const own = data && isPaidUp(data.status) ? (data.plan as string) : "free";
  if (planById(own as PlanId).caps.teammates) return own; // nothing a seat could add
  try {
    return (await teamSeat(db, userId))?.plan ?? own;
  } catch (e) {
    if (strict) throw e;
    console.error("[access] team seat lookup failed", e instanceof Error ? e.message : e);
    return own; // never take away what they pay for themselves
  }
}

/**
 * The plan for a user id. Used where there is no User object — an API key
 * identifies a user id, not a session.
 */
export async function getUserPlanById(userId: string): Promise<string> {
  const admin = getSupabaseAdmin();
  if (!admin) return "free";
  try {
    return await resolvePlan(admin, userId, { strict: false });
  } catch {
    return "free";
  }
}

/**
 * What a scheduled job may do for a user, and where to email them. The jobs have
 * no session, so the address comes from the auth record — never from
 * public.profiles, which users can edit (a borrowed admin address there would
 * otherwise read as a comped account).
 *
 * Throws when the lookup itself fails: "we couldn't check" must not be treated
 * as "not subscribed", or a database blip silently drops a paying customer.
 */
export async function planForJob(userId: string): Promise<{ email: string | null; caps: Plan["caps"]; paid: boolean }> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Supabase service role is not configured.");
  const [{ data: auth, error: authError }, held] = await Promise.all([
    admin.auth.admin.getUserById(userId),
    resolvePlan(admin, userId, { strict: true }),
  ]);
  if (authError) throw new Error("Could not check the account's plan.");
  const email = auth.user?.email ?? null;
  const comped = isAdminEmail(email) || isPartnerEmail(email);
  const plan = comped ? "enterprise" : held;
  return { email, caps: planById(plan as PlanId).caps, paid: plan !== "free" };
}

/** The user's plan ("free" if none active). */
export async function getUserPlan(user: User | null): Promise<string> {
  return user ? getUserPlanById(user.id) : "free";
}

/** True when the user has an active paid subscription (Pro features). */
async function isSubscribed(user: User | null): Promise<boolean> {
  return (await getUserPlan(user)) !== "free";
}

/**
 * The gate used for all Pro-tier features (intelligence, Companies/Markets/
 * Industries, Watchlists/Alerts, full search results, report unlock).
 *
 * Admins and partners (e.g. DigitWarehouse) get full access WITHOUT a paid
 * subscription — they're complimentary internal/partner accounts. Everyone
 * else needs an active subscription. Keep BILLING display (Settings) on
 * isSubscribed so a comped account still reflects its true Stripe state.
 */
export async function hasProAccess(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (isAdmin(user) || isPartner(user)) return true;
  return isSubscribed(user);
}

// ---- Per-plan capabilities ---------------------------------------------------
//
// hasProAccess() answers "has any paid plan", which is the right gate for the
// paywall but the wrong one for everything above it: used alone it hands an
// Analyst every Team feature. These read the caps that lib/subscription.ts has
// always declared but that nothing enforced, so a plan's promises and its
// behaviour are the same thing.
//
// Admins and partners are comped throughout, exactly as with hasProAccess.

async function capsFor(user: User): Promise<Plan["caps"]> {
  return planById((await getUserPlan(user)) as PlanId).caps;
}

/** Daily new-company alerts — sold on Team and above, not on Analyst. */
export async function canUseAlerts(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (isAdmin(user) || isPartner(user)) return true;
  return (await capsFor(user)).alerts;
}


/** Full filing history. Free accounts see a recent window instead. */
export async function canUseHistoricalData(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (isAdmin(user) || isPartner(user)) return true;
  return (await capsFor(user)).historicalData;
}

/** How many watchlists a plan may keep. -1 means unlimited. */
export async function watchlistLimit(user: User | null): Promise<number> {
  if (!user) return 0;
  if (isAdmin(user) || isPartner(user)) return -1;
  return (await capsFor(user)).watchlists;
}

/** How many saved markets may send a daily email. 0 = not included. */
export async function dailyMarketLimit(user: User | null): Promise<number> {
  if (!user) return 0;
  if (isAdmin(user) || isPartner(user)) return planById("enterprise").caps.dailyMarkets;
  return (await capsFor(user)).dailyMarkets;
}

/** Companies per watchlist on the entry paid plan, as the pricing page states. */
export const WATCHLIST_COMPANY_LIMIT = 50;

/** Free accounts see this many of the most recent filings; paid sees all. */
export const FREE_FILING_WINDOW = 10;

// ---- Contact discovery ------------------------------------------------------
//
// Unlike the other caps, this one costs real outbound requests to somebody
// else's web server on every miss, so it is METERED rather than a boolean: a
// plan buys N distinct companies per calendar month. Re-opening a company you
// already looked up this month is free, exactly as report_unlocks works — the
// unit a customer understands is "companies I researched", not "HTTP requests".

export interface ContactAllowance {
  allowed: boolean;
  limit: number; // -1 = unlimited
  used: number;
  remaining: number; // -1 = unlimited
  reason?: "signed-out" | "plan" | "quota";
  /** This one is already in this month's count, so looking again is free. */
  counted?: boolean;
}

const UNLIMITED: ContactAllowance = { allowed: true, limit: -1, used: 0, remaining: -1 };

const utcMonth = () => new Date().toISOString().slice(0, 7);

/**
 * Director reveals share the contact_lookups meter, keyed "officer:<id>" in
 * the company_number column. Each meter counts only its own rows, so a paid
 * director reveal never spends a company lookup or the other way round.
 */
const OFFICER_KEY = "officer:";
const officerKey = (officerId: string) => `${OFFICER_KEY}${officerId}`;

type Meter = "company" | "director";

/**
 * The shared meter: how many DISTINCT keys this user has used this month
 * against `limit`, and whether `key` is already inside it. A repeat view
 * never costs a second unit.
 */
async function meteredAllowance(user: User, meter: Meter, limit: number, key?: string): Promise<ContactAllowance> {
  if (limit === 0) return { allowed: false, limit: 0, used: 0, remaining: 0, reason: "plan" };
  if (limit === -1) return UNLIMITED;

  const admin = getSupabaseAdmin();
  // Without the service role we cannot meter, and silently handing out an
  // unmetered allowance is the wrong failure: deny instead.
  if (!admin) return { allowed: false, limit, used: 0, remaining: 0, reason: "quota" };

  let q = admin.from("contact_lookups").select("company_number").eq("user_id", user.id).eq("month", utcMonth());
  q = meter === "director" ? q.like("company_number", `${OFFICER_KEY}%`) : q.not("company_number", "like", `${OFFICER_KEY}%`);
  const { data } = await q;

  const rows = data ?? [];
  const used = rows.length;
  const alreadyCounted = !!key && rows.some((r: { company_number: string }) => r.company_number === key);
  const remaining = Math.max(0, limit - used);

  if (alreadyCounted) return { allowed: true, limit, used, remaining, counted: true };
  return remaining > 0
    ? { allowed: true, limit, used, remaining }
    : { allowed: false, limit, used, remaining: 0, reason: "quota" };
}

async function recordLookup(user: User | null, key: string): Promise<void> {
  if (!user || isAdmin(user) || isPartner(user)) return;
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await admin
    .from("contact_lookups")
    .upsert({ user_id: user.id, company_number: key, month: utcMonth() }, { onConflict: "user_id,company_number,month" });
}

/**
 * What contact-discovery allowance this user has left this month, and whether
 * `number` is already inside it. Counting is by DISTINCT company per month, so
 * a repeat view never costs a second unit.
 */
export async function contactAllowance(user: User | null, number?: string): Promise<ContactAllowance> {
  if (!user) return { allowed: false, limit: 0, used: 0, remaining: 0, reason: "signed-out" };
  if (isAdmin(user) || isPartner(user)) return UNLIMITED;
  return meteredAllowance(user, "company", (await capsFor(user)).contactLookups, number);
}

/**
 * Record that this user looked up this company this month. Idempotent — the
 * primary key makes a repeat view a no-op rather than a second unit.
 */
export async function recordContactLookup(user: User | null, number: string): Promise<void> {
  await recordLookup(user, number);
}

// ---- Director contacts (third-party enrichment) -----------------------------
//
// A paid provider call per miss, so it has its own allowance (caps.directorLookups)
// rather than drawing on the company-discovery budget. Same meter, same rules.

/** Director-reveal allowance this month; `officerId` is already counted if revealed. */
export async function directorContactAllowance(user: User | null, officerId?: string): Promise<ContactAllowance> {
  if (!user) return { allowed: false, limit: 0, used: 0, remaining: 0, reason: "signed-out" };
  if (isAdmin(user) || isPartner(user)) return UNLIMITED;
  return meteredAllowance(user, "director", (await capsFor(user)).directorLookups, officerId ? officerKey(officerId) : undefined);
}

/** Record a director reveal against this month's allowance. Idempotent. */
export async function recordDirectorLookup(user: User | null, officerId: string): Promise<void> {
  await recordLookup(user, officerKey(officerId));
}
