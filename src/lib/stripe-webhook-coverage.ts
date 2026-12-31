/** Mirror of supabase/functions/_shared/stripe-webhook-coverage.ts for Vitest. */

export const PLATFORM_WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.expired',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
  'transfer.created',
  'transfer.updated',
  'transfer.reversed',
] as const;

export const CONNECT_WEBHOOK_EVENTS = [
  'account.updated',
  'capability.updated',
  'account.application.deauthorized',
  'payout.created',
  'payout.updated',
  'payout.paid',
  'payout.failed',
  'payout.canceled',
] as const;

export const ACCOUNTS_V2_WEBHOOK_EVENTS = [
  'v2.core.account.created',
  'v2.core.account.updated',
  'v2.core.account.closed',
  'v2.core.account[configuration.recipient].updated',
  'v2.core.account[configuration.recipient].capability_status_updated',
  'v2.core.account[defaults].updated',
  'v2.core.account[identity].updated',
  'v2.core.account[requirements].updated',
  'v2.core.account[future_requirements].updated',
] as const;

export function missingWebhookEvents(
  enabled: readonly string[] | null | undefined,
  required: readonly string[]
): string[] {
  const events = enabled ?? [];
  if (events.includes('*')) return [];
  return required.filter((event) => !events.includes(event));
}

export function mergeWebhookEvents(
  enabled: readonly string[] | null | undefined,
  required: readonly string[]
): string[] {
  const events = [...(enabled ?? [])];
  if (events.includes('*')) return events;
  for (const event of required) {
    if (!events.includes(event)) events.push(event);
  }
  return events;
}
