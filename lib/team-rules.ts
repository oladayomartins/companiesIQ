// Pure rules about team seats, unit-tested in scripts/test-team-seats.mjs.

/** Most seats a customer can buy online; more is a conversation with sales. */
export const MAX_SEATS = 50;
export const INVITE_DAYS = 14;

const PAID_UP = new Set(["active", "trialing"]);
export const isPaidUp = (status: string | null | undefined): boolean => !!status && PAID_UP.has(status);

export interface Member {
  member_id: string;
  joined_at: string;
}

/**
 * Who a subscription's seats cover. The account holder has the first; the rest
 * go to teammates in the order they joined. Deciding it here, whenever access is
 * checked, means a team can never have more people in than seats paid for,
 * however the seat count changed.
 */
export function seatedMembers(members: Member[], seats: number): Set<string> {
  const order = [...members].sort((a, b) =>
    a.joined_at !== b.joined_at ? (a.joined_at < b.joined_at ? -1 : 1) : a.member_id < b.member_id ? -1 : 1
  );
  return new Set(order.slice(0, Math.max(0, seats - 1)).map((m) => m.member_id));
}

/** A lower-cased address, or null when it can't be one. */
export function cleanEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email) ? email : null;
}

/** Stripe prorates to the second, so the charge shown is only the charge made
 *  if both use one moment. Never trust an old or future one: it would let the
 *  caller choose a cheaper price. */
export function validProrationDate(value: unknown, nowSeconds: number): value is number {
  return Number.isInteger(value) && (value as number) <= nowSeconds && nowSeconds - (value as number) <= 15 * 60;
}
