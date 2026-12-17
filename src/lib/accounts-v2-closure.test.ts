import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mirrorConnectAccount } from '../../supabase/functions/_shared/connect-account-mirror';
import {
  closedConnectPatch,
  mirrorRetainsClosedAccount,
  v2ClosureDecision,
} from '../../supabase/functions/_shared/accounts-v2-webhook';

const webhook = readFileSync(
  resolve(process.cwd(), 'supabase/functions/stripe-webhook/index.ts'),
  'utf8'
);

function readyMirror() {
  return mirrorConnectAccount({
    id: 'acct_test',
    type: 'none',
    livemode: true,
    payouts_enabled: true,
    charges_enabled: true,
    details_submitted: true,
    country: 'FI',
    capabilities: { transfers: 'active', card_payments: null },
    requirements: { currently_due: [], past_due: [], disabled_reason: null },
  });
}

describe('v2 account closure', () => {
  it('closes from the connected account id and ignores a missing or mismatched supplier', () => {
    expect(v2ClosureDecision({
      supplierId: '31b3537c-29bf-4589-86d8-6efbfacc23ce',
      supplierLivemode: true,
      eventLivemode: true,
    })).toEqual({ action: 'close', reason: 'v2_account_closed' });
    expect(v2ClosureDecision({
      supplierId: null,
      supplierLivemode: null,
      eventLivemode: true,
    })).toEqual({ action: 'ignore', reason: 'unlinked_connect_account' });
    expect(v2ClosureDecision({
      supplierId: 'supplier-a',
      supplierLivemode: true,
      eventLivemode: false,
    })).toEqual({ action: 'ignore', reason: 'test_event_on_live_supplier' });
    expect(v2ClosureDecision({
      supplierId: 'supplier-a',
      supplierLivemode: false,
      eventLivemode: true,
    })).toEqual({ action: 'ignore', reason: 'live_event_on_test_supplier' });
  });

  it('disables payouts without clearing verification or the stored account id', () => {
    const patch = closedConnectPatch('2026-12-17T18:32:58.000Z');
    expect(patch).toEqual({
      connect_onboarding_status: 'rejected',
      connect_payouts_enabled: false,
      connect_charges_enabled: false,
      connect_disabled_reason: 'account_closed',
      payout_rail: 'manual_iban',
      connect_last_synced_at: '2026-12-17T18:32:58.000Z',
      updated_at: '2026-12-17T18:32:58.000Z',
    });
    expect(closedConnectPatch('2026-12-17T18:32:58.000Z')).toEqual(patch);
  });

  it('keeps a later active snapshot from restoring a closed account', () => {
    const restored = mirrorRetainsClosedAccount('account_closed', {
      ...readyMirror(),
      connect_onboarding_status: 'complete',
      connect_payouts_enabled: true,
      connect_charges_enabled: true,
      connect_disabled_reason: null,
      payout_rail: 'stripe_connect',
    });
    expect(restored.connect_payouts_enabled).toBe(false);
    expect(restored.connect_charges_enabled).toBe(false);
    expect(restored.connect_onboarding_status).toBe('rejected');
    expect(restored.connect_disabled_reason).toBe('account_closed');
    expect(restored.payout_rail).toBe('manual_iban');
    expect(restored.stripe_connected_account_id).toBe('acct_test');
    expect(mirrorRetainsClosedAccount(null, readyMirror()).connect_payouts_enabled).toBe(true);
  });

  it('handles closure before any v1 account retrieve', () => {
    const closeAt = webhook.indexOf("event.type === 'v2.core.account.closed'");
    const retrieveAt = webhook.indexOf('stripe.accounts.retrieve');
    expect(closeAt).toBeGreaterThan(-1);
    expect(retrieveAt).toBeGreaterThan(closeAt);
    expect(webhook).toContain('v2ClosureDecision');
    expect(webhook).toContain('closedConnectPatch');
    expect(webhook).toContain('closed_account_retained');
    expect(webhook).not.toContain("verification_status: 'verified'");
    expect(webhook).not.toContain('stripe_connected_account_id: null');
  });
});
