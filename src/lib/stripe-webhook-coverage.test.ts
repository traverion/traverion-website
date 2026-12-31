import { describe, expect, it } from 'vitest';
import {
  ACCOUNTS_V2_WEBHOOK_EVENTS,
  CONNECT_WEBHOOK_EVENTS,
  PLATFORM_WEBHOOK_EVENTS,
  mergeWebhookEvents,
  missingWebhookEvents,
} from './stripe-webhook-coverage';

describe('Stripe webhook destination coverage', () => {
  it('keeps payment and dispute events on the platform destination', () => {
    expect(PLATFORM_WEBHOOK_EVENTS).toContain('checkout.session.completed');
    expect(PLATFORM_WEBHOOK_EVENTS).toContain('charge.dispute.created');
    expect(PLATFORM_WEBHOOK_EVENTS).toContain('transfer.reversed');
    expect(PLATFORM_WEBHOOK_EVENTS).not.toContain('payout.paid');
    expect(PLATFORM_WEBHOOK_EVENTS).not.toContain('account.updated');
  });

  it('keeps connected-account payout and capability events on the Connect destination', () => {
    expect(CONNECT_WEBHOOK_EVENTS).toContain('capability.updated');
    expect(CONNECT_WEBHOOK_EVENTS).toContain('payout.canceled');
    expect(CONNECT_WEBHOOK_EVENTS).not.toContain('charge.dispute.created');
    expect(CONNECT_WEBHOOK_EVENTS).not.toContain('transfer.created');
    expect(CONNECT_WEBHOOK_EVENTS).not.toContain('checkout.session.completed');
  });

  it('lists Accounts v2 recipient capability events separately', () => {
    expect(ACCOUNTS_V2_WEBHOOK_EVENTS).toContain(
      'v2.core.account[configuration.recipient].capability_status_updated'
    );
  });

  it('adds only missing events and preserves existing subscriptions', () => {
    expect(missingWebhookEvents(['account.updated', 'payout.paid'], CONNECT_WEBHOOK_EVENTS)).toContain(
      'capability.updated'
    );
    expect(mergeWebhookEvents(['checkout.session.completed', 'charge.refunded'], PLATFORM_WEBHOOK_EVENTS)).toEqual(
      expect.arrayContaining(['checkout.session.completed', 'charge.refunded', 'transfer.created'])
    );
  });
});
