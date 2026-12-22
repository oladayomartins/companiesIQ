// ============================================================
// Team seats: teammates who share one Team or Enterprise subscription.
//
// Each person keeps their own sign-in, watchlists, saved markets, alerts and
// monthly allowances; what they share is the plan and the bill. lib/access.ts
// asks teamSeat() for anyone without such a plan of their own.
// ============================================================
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { planById, type PlanId } from "@/lib/subscription";
import { sendProductEmail } from "@/lib/send-email";
import { SITE_URL } from "@/lib/site";
import { INVITE_DAYS, cleanEmail, isPaidUp, seatedMembers, type Member } from "@/lib/team-rules";

type Db = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
type MemberRow = Member & { email: string };
interface OwnerSub {
  plan: string;
  status: string;
  seats: number;
  stripe_subscription_id: string | null;
}

export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const refuse = (status: number, error: string) => ({ ok: false as const, status, error });

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const hasTeammates = (plan: string) => planById(plan as PlanId).caps.teammates;

/** Reads that fail throw: "couldn't check" must never be taken for "nobody". */
function must<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(`Team lookup failed: ${error.message}`);
  return data;
}

/** The subscription, if it is paid up and its plan includes teammates. */
async function teamSub(db: Db, ownerId: string): Promise<OwnerSub | null> {
  const sub = must(
    await db.from("subscriptions").select("plan,status,seats,stripe_subscription_id").eq("user_id", ownerId).maybeSingle()
  ) as OwnerSub | null;
  return sub && isPaidUp(sub.status) && hasTeammates(sub.plan) ? { ...sub, seats: sub.seats ?? 1 } : null;
}

async function membersOf(db: Db, ownerId: string): Promise<MemberRow[]> {
  return (must(await db.from("team_members").select("member_id,email,joined_at").eq("owner_id", ownerId)) ?? []) as MemberRow[];
}

/** The plan this person gets from somebody else's subscription, if any. */
export async function teamSeat(db: Db, userId: string): Promise<{ plan: string; ownerId: string } | null> {
  const row = must(await db.from("team_members").select("owner_id").eq("member_id", userId).maybeSingle()) as { owner_id: string } | null;
  if (!row) return null;
  const [sub, members] = await Promise.all([teamSub(db, row.owner_id), membersOf(db, row.owner_id)]);
  return sub && seatedMembers(members, sub.seats).has(userId) ? { plan: sub.plan, ownerId: row.owner_id } : null;
}

export interface TeamOwnerView {
  role: "owner";
  seats: number;
  used: number; // the owner, their teammates and open invitations
  /** False on Enterprise, where seats are agreed with sales. */
  selfServe: boolean;
  members: { id: string; email: string; joinedAt: string; seated: boolean }[];
  invites: { id: string; email: string; expired: boolean }[];
}
export interface TeamMemberView {
  role: "member";
  ownerEmail: string | null;
  /** Null when the team no longer has a paid seat for them. */
  plan: string | null;
}
export type TeamView = TeamOwnerView | TeamMemberView | null;

/** What Settings shows. */
export async function getTeamView(user: User | null): Promise<TeamView> {
  const db = getSupabaseAdmin();
  if (!user || !db) return null;
  const sub = await teamSub(db, user.id);
  if (sub) {
    const { members, invites } = await roster(db, user.id);
    const seated = seatedMembers(members, sub.seats);
    return {
      role: "owner",
      seats: sub.seats,
      used: 1 + members.length + invites.filter((i) => !i.expired).length,
      selfServe: !!sub.stripe_subscription_id && sub.plan === "team",
      members: members.map((m) => ({ id: m.member_id, email: m.email, joinedAt: m.joined_at, seated: seated.has(m.member_id) })),
      invites,
    };
  }
  const row = must(await db.from("team_members").select("owner_id").eq("member_id", user.id).maybeSingle()) as { owner_id: string } | null;
  if (!row) return null;
  const [seat, owner] = await Promise.all([teamSeat(db, user.id), db.auth.admin.getUserById(row.owner_id)]);
  return { role: "member", ownerEmail: owner.data.user?.email ?? null, plan: seat?.plan ?? null };
}

async function roster(db: Db, ownerId: string) {
  const [members, rows] = await Promise.all([
    membersOf(db, ownerId),
    db.from("team_invites").select("id,email,expires_at").eq("owner_id", ownerId).then((r) => (must(r) ?? []) as { id: string; email: string; expires_at: string }[]),
  ]);
  const now = Date.now();
  return { members, invites: rows.map((i) => ({ id: i.id, email: i.email, expired: Date.parse(i.expires_at) <= now })) };
}

/** Seats spoken for: the owner, teammates and open invitations. */
export async function seatsInUse(ownerId: string): Promise<number> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  const { members, invites } = await roster(db, ownerId);
  return 1 + members.length + invites.filter((i) => !i.expired).length;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function inviteEmailHtml(ownerEmail: string, link: string): string {
  return `<div style="background:#FAF6EF;padding:32px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1C1815">
    <div style="max-width:560px;margin:0 auto">
      <div style="font-size:20px;font-weight:800">Companies<span style="color:#D9531F">IQ</span></div>
      <div style="font-size:22px;font-weight:800;margin:16px 0 8px">Join your team on CompaniesIQ</div>
      <div style="font-size:15px;line-height:1.5;margin-bottom:22px">${esc(ownerEmail)} has invited you to their CompaniesIQ plan. You get your own sign-in, and there is nothing for you to pay.</div>
      <a href="${esc(link)}" style="display:inline-block;background:#B5491B;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">Accept the invitation</a>
      <div style="color:#6b635b;font-size:12px;margin-top:26px;border-top:1px solid #ECE4D8;padding-top:14px">Sign in with this email address to accept. The link works for ${INVITE_DAYS} days. If you weren't expecting it, you can ignore this email.</div>
    </div>
  </div>`;
}

/** Invite somebody, or send a fresh link to somebody already invited. */
export async function inviteTeammate(owner: User, input: unknown): Promise<Outcome<{ email: string; link: string; emailed: boolean }>> {
  const db = getSupabaseAdmin();
  if (!db) return refuse(503, "Not configured.");
  const email = cleanEmail(input);
  if (!email) return refuse(400, "Enter a valid email address.");
  if (email === owner.email?.toLowerCase()) return refuse(400, "That's your own address. You already have a seat.");
  const sub = await teamSub(db, owner.id);
  if (!sub) return refuse(403, "Teammates are included on the Team and Enterprise plans.");
  const { members, invites } = await roster(db, owner.id);
  if (members.some((m) => m.email === email)) return refuse(409, "They're already on your team.");
  const others = invites.filter((i) => !i.expired && i.email !== email).length;
  if (1 + members.length + others >= sub.seats) return refuse(409, "All your seats are in use. Add a seat first.");

  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const { error } = await db.from("team_invites").upsert(
    {
      owner_id: owner.id,
      email,
      token_hash: hash(token),
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + INVITE_DAYS * 86_400_000).toISOString(),
    },
    { onConflict: "owner_id,email" }
  );
  if (error) throw new Error(`Could not save the invitation: ${error.message}`);
  const link = `${SITE_URL}/join/${token}`;
  const sent = await sendProductEmail("team invitation", email, "You're invited to a CompaniesIQ team", inviteEmailHtml(owner.email ?? "A colleague", link));
  return { ok: true, email, link, emailed: sent.ok };
}

export async function cancelInvite(ownerId: string, id: string): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  must(await db.from("team_invites").delete().eq("id", id).eq("owner_id", ownerId));
}

export async function removeTeammate(ownerId: string, memberId: string): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  must(await db.from("team_members").delete().eq("member_id", memberId).eq("owner_id", ownerId));
}

export async function leaveTeam(memberId: string): Promise<void> {
  const db = getSupabaseAdmin();
  if (!db) throw new Error("Supabase service role is not configured.");
  must(await db.from("team_members").delete().eq("member_id", memberId));
}

interface InviteRow {
  id: string;
  owner_id: string;
  email: string;
  expires_at: string;
}

async function openInvite(db: Db, token: string): Promise<InviteRow | null> {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const row = must(
    await db.from("team_invites").select("id,owner_id,email,expires_at").eq("token_hash", hash(token)).maybeSingle()
  ) as InviteRow | null;
  return row && Date.parse(row.expires_at) > Date.now() ? row : null;
}

/** Who sent an invitation and to whom, for the page its link opens. */
export async function readInvite(token: string): Promise<{ email: string; ownerEmail: string | null } | null> {
  const db = getSupabaseAdmin();
  if (!db) return null;
  const invite = await openInvite(db, token);
  if (!invite) return null;
  const { data } = await db.auth.admin.getUserById(invite.owner_id);
  return { email: invite.email, ownerEmail: data.user?.email ?? null };
}

/** Take up an invitation. The link alone isn't enough: it has to be used by the
 *  person it was sent to, so a forwarded email can't hand out a paid seat. */
export async function acceptInvite(user: User, token: string): Promise<Outcome<{ ownerId: string }>> {
  const db = getSupabaseAdmin();
  if (!db) return refuse(503, "Not configured.");
  const invite = await openInvite(db, token);
  if (!invite) return refuse(410, "This invitation has expired or been withdrawn. Ask for a new one.");
  if (user.email?.toLowerCase() !== invite.email) return refuse(403, `This invitation is for ${invite.email}. Sign in with that address to accept it.`);

  const current = must(await db.from("team_members").select("owner_id").eq("member_id", user.id).maybeSingle()) as { owner_id: string } | null;
  if (current && current.owner_id !== invite.owner_id) return refuse(409, "You're already on another team. Leave it in Settings first.");
  if (!current) {
    if (await teamSub(db, user.id)) return refuse(409, "You have a Team plan of your own, so you don't need this seat.");
    const [sub, members] = await Promise.all([teamSub(db, invite.owner_id), membersOf(db, invite.owner_id)]);
    if (!sub || 1 + members.length >= sub.seats) return refuse(409, "This team has no free seat at the moment. Ask the person who invited you to add one.");
    const { error } = await db
      .from("team_members")
      .insert({ member_id: user.id, owner_id: invite.owner_id, email: invite.email, joined_at: new Date().toISOString() });
    if (error) throw new Error(`Could not join the team: ${error.message}`);
  }
  must(await db.from("team_invites").delete().eq("id", invite.id));
  return { ok: true, ownerId: invite.owner_id };
}
