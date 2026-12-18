/**
 * Edge copy of src/lib/stripe-traverion-reconcile.ts.
 * Optional fee, transfer, and reversal amounts are compared only when both sides recorded a number.
 */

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

export function reconcileStripeToTraverion(stripe: {
  currency: string;
  chargeAmountMinor: number;
  capturedAmountMinor: number;
  refundedAmountMinor: number;
  feeMinor?: number | null;
  transferAmountMinor?: number | null;
  reversalAmountMinor?: number | null;
}, traverion: {
  currency: string;
  grossMinor: number;
  remainingGrossMinor: number;
  commissionMinor: number;
  supplierMinor: number;
  feeMinor?: number | null;
  transferAmountMinor?: number | null;
  reversalAmountMinor?: number | null;
  commissionBps?: number | null;
}): { ok: boolean; codes: StripeReconcileCode[] } {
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
    const commissionMinor = Math.floor((traverion.remainingGrossMinor * traverion.commissionBps) / 10000);
    const supplierMinor = traverion.remainingGrossMinor - commissionMinor;
    if (commissionMinor !== traverion.commissionMinor) codes.push('commission_mismatch');
    if (supplierMinor !== traverion.supplierMinor) codes.push('supplier_earning_mismatch');
  }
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
