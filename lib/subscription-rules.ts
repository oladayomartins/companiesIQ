// Pure rules about Stripe subscriptions, unit-tested in
// scripts/test-subscriber-jobs.mjs.

export interface SubscriptionState {
  status: string;
  subscriptionId: string | null;
}

const PAID_UP = new Set(["active", "trialing"]);
// Still a running subscription, whether or not the last payment worked. An
// "incomplete" one is a checkout that was never paid; Stripe expires it.
const LIVE = new Set([...PAID_UP, "past_due", "unpaid", "paused"]);

export const isLive = (status: string): boolean => LIVE.has(status);

/**
 * Should an event about `incoming` update a row that describes `current`?
 * The same subscription, always. A different one only when it is paid up and
 * the current one isn't: the user has moved to it.
 */
export function shouldApply(current: SubscriptionState | null, incoming: SubscriptionState): boolean {
  if (!current?.subscriptionId || current.subscriptionId === incoming.subscriptionId) return true;
  return PAID_UP.has(incoming.status) && !PAID_UP.has(current.status);
}
