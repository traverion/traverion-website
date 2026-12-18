import { describe, expect, it } from 'vitest';
import { reconcileStripeToTraverion, type StripeMoneySnapshot, type TraverionMoneySnapshot } from './stripe-traverion-reconcile';

const stripe: StripeMoneySnapshot = {
  currency: 'eur',
  chargeAmountMinor: 10000,
  capturedAmountMinor: 10000,
  refundedAmountMinor: 2500,
  feeMinor: 175,
  transferAmountMinor: 6375,
  reversalAmountMinor: 0,
};

const ledger: TraverionMoneySnapshot = {
  currency: 'EUR',
  grossMinor: 10000,
  remainingGrossMinor: 7500,
  commissionMinor: 1125,
  supplierMinor: 6375,
  feeMinor: 175,
  transferAmountMinor: 6375,
  reversalAmountMinor: 0,
  commissionBps: 1500,
};

describe('Stripe to Traverion reconciliation', () => {
  it('accepts a 15% split after a partial refund when Stripe matches the ledger', () => {
    expect(reconcileStripeToTraverion(stripe, ledger)).toEqual({ ok: true, codes: [] });
  });

  it('flags currency, refund, fee, transfer, and reversal differences', () => {
    const result = reconcileStripeToTraverion(
      { ...stripe, currency: 'usd', refundedAmountMinor: 2000, feeMinor: 200, transferAmountMinor: 6000, reversalAmountMinor: 100 },
      ledger,
    );
    expect(result.ok).toBe(false);
    expect(result.codes).toEqual([
      'currency_mismatch',
      'refund_amount_mismatch',
      'fee_mismatch',
      'transfer_mismatch',
      'reversal_mismatch',
    ]);
  });

  it('does not block when the ledger has no fee and no transfer was executed', () => {
    const pendingFee = reconcileStripeToTraverion(
      { ...stripe, feeMinor: null, transferAmountMinor: null, reversalAmountMinor: null },
      { ...ledger, feeMinor: null, transferAmountMinor: null, reversalAmountMinor: null },
    );
    const unstoredFee = reconcileStripeToTraverion(
      { ...stripe, feeMinor: 175, transferAmountMinor: null, reversalAmountMinor: null },
      { ...ledger, feeMinor: null, transferAmountMinor: null, reversalAmountMinor: null },
    );
    expect(pendingFee.ok).toBe(true);
    expect(unstoredFee.codes).not.toContain('fee_mismatch');
    expect(unstoredFee.codes).not.toContain('transfer_mismatch');
  });

  it('flags a commission that does not match the floor of the remaining gross', () => {
    const result = reconcileStripeToTraverion(stripe, { ...ledger, commissionMinor: 1100, supplierMinor: 6400 });
    expect(result.codes).toContain('commission_mismatch');
    expect(result.codes).toContain('supplier_earning_mismatch');
  });
});
