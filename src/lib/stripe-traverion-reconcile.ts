/**
 * Compare a Stripe payment with the Traverion ledger for one booking.
 * Amounts are integer minor units. Commission uses the same floor split as settlement.
 * A discrepancy blocks payout inclusion until it is resolved.
 */

import { splitGrossByCommissionBps } from './commercial-money';

export type StripeMoneySnapshot = {
  currency: string;
  /** PaymentIntent.amount — the amount the traveler was charged. */
  chargeAmountMinor: number;
  /** Amount captured on the charge. */
  capturedAmountMinor: number;
  /** Amount refunded on the charge, including partial refunds. */
  refundedAmountMinor: number;
  /** Stripe processing fee, when the balance transaction is known. */
  feeMinor?: number | null;
  /** Connect transfer amount, when a transfer exists. */
  transferAmountMinor?: number | null;
  /** Transfer reversal amount, when a reversal exists. */
  reversalAmountMinor?: number | null;
};

export type TraverionMoneySnapshot = {
  currency: string;
  /** Original charged gross, before refunds. */
  grossMinor: number;
  /** Gross still owed to the split after refunds. */
  remainingGrossMinor: number;
  commissionMinor: number;
  supplierMinor: number;
  /** Recorded Stripe fee, when Traverion has stored one. */
  feeMinor?: number | null;
  transferAmountMinor?: number | null;
  reversalAmountMinor?: number | null;
  /** Frozen plan rate. When set, the split is checked against the floor formula. */
  commissionBps?: number | null;
};

export type StripeReconcileCode =
  | 'currency_mismatch'
  | 'charge_amount_mismatch'
  | 'captured_amount_mismatch'
  | 'refund_amount_mismatch'
  | 'rounding_mismatch'
  | 'commission_mismatch'
  | 'supplier_earning_mismatch'
  | 'fee_mismatch'
  | 'transfer_mismatch'
  | 'reversal_mismatch';

export function reconcileStripeToTraverion(
  stripe: StripeMoneySnapshot,
  traverion: TraverionMoneySnapshot,
): { ok: boolean; codes: StripeReconcileCode[] } {
  const codes: StripeReconcileCode[] = [];
  const stripeCurrency = stripe.currency.trim().toLowerCase();
  const ledgerCurrency = traverion.currency.trim().toLowerCase();
  if (!stripeCurrency || stripeCurrency !== ledgerCurrency) codes.push('currency_mismatch');

  if (stripe.chargeAmountMinor !== traverion.grossMinor) codes.push('charge_amount_mismatch');
  if (stripe.capturedAmountMinor !== traverion.grossMinor) codes.push('captured_amount_mismatch');

  const expectedRemaining = traverion.grossMinor - stripe.refundedAmountMinor;
  if (expectedRemaining !== traverion.remainingGrossMinor) codes.push('refund_amount_mismatch');
  if (traverion.commissionMinor + traverion.supplierMinor !== traverion.remainingGrossMinor) {
    codes.push('rounding_mismatch');
  }

  if (traverion.commissionBps != null) {
    const split = splitGrossByCommissionBps(traverion.remainingGrossMinor, traverion.commissionBps);
    if (split.commissionMinor !== traverion.commissionMinor) codes.push('commission_mismatch');
    if (split.supplierMinor !== traverion.supplierMinor) codes.push('supplier_earning_mismatch');
  }

  // Optional provider fields are compared only when both sides have recorded a number.
  // A fee that Stripe has not posted yet, or a transfer that was never executed,
  // must not become a permanent settlement block.
  if (stripe.feeMinor != null && traverion.feeMinor != null && stripe.feeMinor !== traverion.feeMinor) {
    codes.push('fee_mismatch');
  }
  if (
    stripe.transferAmountMinor != null &&
    traverion.transferAmountMinor != null &&
    stripe.transferAmountMinor !== traverion.transferAmountMinor
  ) {
    codes.push('transfer_mismatch');
  }
  if (
    stripe.reversalAmountMinor != null &&
    traverion.reversalAmountMinor != null &&
    stripe.reversalAmountMinor !== traverion.reversalAmountMinor
  ) {
    codes.push('reversal_mismatch');
  }

  return { ok: codes.length === 0, codes };
}
