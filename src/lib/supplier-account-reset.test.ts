import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  balanceDecision,
  balanceFailureIsZeroProof,
  closePlan,
  closureConfirmed,
  closureEventFacts,
  historicalZeroBalanceEvidence,
  manualClosureAttestation,
  publicStripeFailure,
  reconcileClosedDecision,
  resetPreflightOk,
  resetRecoveryDecision,
  resetRequestDecision,
  resetSafetyDecision,
  supplierAccountMatches,
} from '../../supabase/functions/_shared/supplier-account-reset';

const root = process.cwd();
const resetFn = readFileSync(resolve(root, 'supabase/functions/reset-supplier-account/index.ts'), 'utf8');
const connectFn = readFileSync(resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'), 'utf8');
const migration = readFileSync(resolve(root, 'supabase/migrations/20261218011000_supplier_account_reset.sql'), 'utf8');

const supplierId = '31b3537c-29bf-4589-86d8-6efbfacc23ce';
const accountId = 'acct_1UmLcUCQW54nnkvY';
const zeroSafety = {
  archive_blocker: null,
  bookings: 0,
  transfers: 0,
  bank_payouts: 0,
  payout_periods: 0,
  earning_items: 0,
  ledger_entries: 0,
  active_holds: 0,
  open_payout_exceptions: 0,
  recovery_minor: 0,
};

describe('supplier account reset decisions', () => {
  it('requires confirmation before an execute and keeps a read as preflight', () => {
    expect(resetRequestDecision({
      supplierId,
      stripeAccountId: accountId,
      reason: 'Stripe recipient closed',
    }).action).toBe('preflight');
    expect(resetRequestDecision({
      supplierId,
      stripeAccountId: accountId,
      reason: 'Stripe recipient closed',
      confirmReset: true,
    }).action).toBe('execute');
    expect(resetRequestDecision({
      supplierId,
      stripeAccountId: accountId,
      reason: 'short',
      confirmReset: true,
    })).toEqual({ action: 'block', blocker: 'reset_reason_required' });
  });

  it('matches only the named supplier and stored Stripe account', () => {
    expect(supplierAccountMatches({
      profileId: supplierId,
      profileStripeAccountId: accountId,
      requestedSupplierId: supplierId,
      requestedStripeAccountId: accountId,
    }).ok).toBe(true);
    expect(supplierAccountMatches({
      profileId: supplierId,
      profileStripeAccountId: 'acct_other',
      requestedSupplierId: supplierId,
      requestedStripeAccountId: accountId,
    })).toEqual({ ok: false, blocker: 'supplier_stripe_account_mismatch' });
  });

  it('stops on any financial dependency and allows an empty record', () => {
    expect(resetSafetyDecision(zeroSafety)).toEqual({ ok: true });
    expect(resetSafetyDecision({ ...zeroSafety, bookings: 1 }).ok).toBe(false);
    expect(resetSafetyDecision({ ...zeroSafety, recovery_minor: 12 }).ok).toBe(false);
    expect(resetSafetyDecision({ ...zeroSafety, archive_blocker: 'This supplier has bookings. Archive is blocked while booking history is attached.' }).blocker)
      .toContain('bookings');
  });

  it('requires every available and pending amount to be zero', () => {
    expect(balanceDecision({ available: [{ amount: 0 }], pending: [{ amount: 0 }] }).ok).toBe(true);
    expect(balanceDecision({ available: [{ amount: 1 }, { amount: -1 }], pending: [{ amount: 0 }] }).ok).toBe(false);
    expect(balanceDecision({ available: [{ amount: 0 }], pending: [{ amount: 25 }] })).toMatchObject({
      ok: false,
      blocker: 'pending_balance_not_zero',
    });
    expect(balanceDecision(null).ok).toBe(false);
  });

  it('skips closure when Stripe already reports the account closed and confirms that state', () => {
    expect(closePlan({
      id: accountId,
      closed: true,
      livemode: true,
      applied_configurations: ['recipient'],
    }, accountId)).toEqual({ action: 'skip', reason: 'already_closed' });
    expect(closePlan({
      id: accountId,
      closed: false,
      livemode: true,
      applied_configurations: ['recipient'],
    }, accountId)).toEqual({ action: 'close', configurations: ['recipient'] });
    expect(closePlan({ id: accountId, closed: false, livemode: true, applied_configurations: [] }, accountId).action).toBe('block');
    expect(closureConfirmed({ id: accountId, closed: true }, accountId)).toBe(true);
    expect(closureConfirmed({ id: accountId, closed: false }, accountId)).toBe(false);
  });

  it('removes secret material from Stripe errors', () => {
    expect(publicStripeFailure({
      error: { code: 'account_invalid', message: 'bad sk_live_secretvalue and rk_test_othervalue' },
    })).toEqual({ code: 'account_invalid', message: 'bad [redacted] and [redacted]' });
  });

  it('closes through the v2 API only after the safety checks and keeps the account id', () => {
    const closeAt = resetFn.indexOf('/close');
    const archiveAt = resetFn.indexOf("rpc('archive_supplier'");
    expect(closeAt).toBeGreaterThan(-1);
    expect(archiveAt).toBeGreaterThan(closeAt);
    expect(resetFn).toContain('supplier_reset_safety');
    expect(resetFn).toContain('balanceDecision');
    expect(resetFn).toContain('closedConnectPatch');
    expect(resetFn).not.toContain("stripe_connected_account_id: null");
    expect(resetFn).not.toContain('console.log');
    expect(resetFn).not.toContain('enqueueTransactionalEmail');
    expect(resetFn).toContain("app_metadata?.role !== 'admin'");
    expect(resetFn).not.toMatch(/POST',\s*'\/v2\/core\/accounts'/);
  });

  const closureAt = '2026-12-17T18:32:58.000Z';
  const eventId = 'evt_65Vx7RQ444PMbgy977u16UOvmNK3DGH74TFmUOX16ngRHE';
  const matchingEvent = {
    id: eventId,
    type: 'v2.core.account.closed',
    livemode: true,
    created: closureAt,
    relatedAccountId: accountId,
    balances: null,
  };

  it('does not treat a closed account or an inaccessible balance as zero', () => {
    expect(balanceFailureIsZeroProof('account_invalid', true)).toBe(false);
    expect(balanceFailureIsZeroProof(null, true)).toBe(false);
    expect(resetPreflightOk({ safetyOk: true, planBlocked: false, balanceOk: false })).toBe(false);
    expect(balanceDecision(null).ok).toBe(false);
    expect(closureEventFacts({ id: eventId, type: 'v2.core.account.closed', closed: true }).balances).toBeNull();
  });

  it('accepts only explicit zero balances tied to the closure event and account', () => {
    expect(historicalZeroBalanceEvidence({
      expectedAccountId: accountId,
      expectedEventId: eventId,
      event: matchingEvent,
      probes: [{
        source: 'v1_balance',
        accountId,
        retrievedAt: new Date().toISOString(),
        requestId: 'req_now',
        errorCode: 'account_invalid',
        balance: null,
      }],
    })).toMatchObject({ sufficient: false, missing: ['explicit_zero_available_and_pending'] });
    expect(historicalZeroBalanceEvidence({
      expectedAccountId: accountId,
      expectedEventId: eventId,
      event: {
        ...matchingEvent,
        balances: { available: [{ amount: 0 }], pending: [{ amount: 0 }] },
      },
      probes: [],
    })).toMatchObject({ sufficient: true, acceptedSource: 'closure_event' });
    expect(historicalZeroBalanceEvidence({
      expectedAccountId: accountId,
      expectedEventId: eventId,
      event: matchingEvent,
      probes: [{
        source: 'stored_balance',
        accountId,
        retrievedAt: '2026-12-17T18:32:00.000Z',
        requestId: 'req_before_close',
        errorCode: null,
        balance: { available: [{ amount: 0 }], pending: [{ amount: 0 }] },
      }],
    })).toMatchObject({ sufficient: true, acceptedSource: 'stored_balance' });
    expect(historicalZeroBalanceEvidence({
      expectedAccountId: accountId,
      expectedEventId: eventId,
      event: { ...matchingEvent, relatedAccountId: 'acct_other' },
      probes: [],
    }).sufficient).toBe(false);
    expect(historicalZeroBalanceEvidence({
      expectedAccountId: accountId,
      expectedEventId: eventId,
      event: {
        ...matchingEvent,
        balances: { available: [{ amount: 20 }], pending: [{ amount: 0 }] },
      },
      probes: [],
    }).missing).toContain('available_balance_not_zero');
  });

  it('keeps a closed-account reconcile idempotent and archives only after evidence', () => {
    expect(reconcileClosedDecision({
      accountId,
      expectedAccountId: accountId,
      closed: true,
      livemode: true,
      alreadyReconciled: false,
    }).action).toBe('apply');
    expect(reconcileClosedDecision({
      accountId,
      expectedAccountId: accountId,
      closed: true,
      livemode: true,
      alreadyReconciled: true,
    }).action).toBe('already_applied');
    expect(reconcileClosedDecision({
      accountId,
      expectedAccountId: accountId,
      closed: false,
      livemode: true,
      alreadyReconciled: false,
    })).toMatchObject({ action: 'block', blocker: 'stripe_account_not_closed' });
    expect(resetRecoveryDecision({
      archived: false,
      stripeClosed: true,
      evidenceSufficient: false,
      safetyOk: true,
      safetyBlocker: null,
      openRuns: 0,
    })).toMatchObject({ action: 'wait_for_evidence' });
    expect(resetRecoveryDecision({
      archived: false,
      stripeClosed: true,
      evidenceSufficient: true,
      safetyOk: true,
      safetyBlocker: null,
      openRuns: 0,
    }).action).toBe('archive');
    expect(resetRecoveryDecision({
      archived: false,
      stripeClosed: true,
      evidenceSufficient: true,
      safetyOk: true,
      safetyBlocker: null,
      openRuns: 1,
    })).toMatchObject({ action: 'stop', blocker: 'reset_in_progress' });
    expect(resetRecoveryDecision({
      archived: true,
      stripeClosed: true,
      evidenceSufficient: false,
      safetyOk: true,
      safetyBlocker: null,
      openRuns: 0,
    }).action).toBe('complete');
    expect(manualClosureAttestation({
      administrator: false,
      supportReference: 'CASE-123456',
      accountId,
      expectedAccountId: accountId,
      zeroAvailableConfirmed: true,
      zeroPendingConfirmed: true,
    }).ok).toBe(false);
    expect(resetRequestDecision({
      supplierId,
      stripeAccountId: accountId,
      reason: 'Reconcile the closed payout account',
      action: 'reconcile_closed',
    })).toMatchObject({ blocker: 'reconcile_confirmation_required' });
  });

  it('refuses to create a replacement account for a closed or archived supplier', () => {
    expect(connectFn).toContain('This payout account is closed and remains on the supplier record.');
    expect(migration).toContain("v_disabled = 'account_closed'");
    expect(migration).toContain('grant execute on function public.supplier_reset_safety(uuid) to service_role');
    expect(migration).toContain('enable row level security');
    expect(migration).not.toContain('payout_execution_enabled');
  });
});
