/**
 * Partner Money balance helpers.
 *
 * Commercial V1: supplier entitlement lives on booking_earnings (net of commission).
 * platform_commission rows are Traverion revenue — never part of supplier Available.
 * booking_earnings / refund journal mirrors are excluded when Available is derived from GMV;
 * prefer supplier_earning_items for pending/eligible/paid when present.
 */

export type LedgerAmountRow = {
  kind: string;
  amount: number | string;
  source_id?: string | null;
  reason?: string | null;
};

/** Partial-refund supplier adjustment. Collected already dropped, so Available must not subtract it again. */
export function isSupplierRefundAdjustment(row: LedgerAmountRow): boolean {
  const source = String(row.source_id ?? '');
  return row.kind.trim().toLowerCase() === 'adjustment' && source.endsWith(':supplier');
}

/** Partial-refund or full-refund commission adjustment. */
export function isCommissionAdjustment(row: LedgerAmountRow): boolean {
  const source = String(row.source_id ?? '');
  const kind = row.kind.trim().toLowerCase();
  if (kind !== 'adjustment') return false;
  return source.endsWith(':commission') || source.endsWith(':commission_rev');
}

/** Journal rows that mirror Collected (paid booking or its full reversal). */
export function isCollectedEarningKind(kind: string): boolean {
  const k = kind.trim().toLowerCase();
  return k === 'booking_earnings' || k === 'refund';
}

/** Traverion take — must not inflate supplier available balance. */
export function isPlatformCommissionKind(kind: string): boolean {
  const k = kind.trim().toLowerCase();
  return k === 'platform_commission';
}

export function isSupplierRecoveryKind(kind: string): boolean {
  return kind.trim().toLowerCase() === 'supplier_recovery';
}

export function isSupplierAdjustmentKind(kind: string): boolean {
  const k = kind.trim().toLowerCase();
  if (isCollectedEarningKind(k) || isPlatformCommissionKind(k)) return false;
  // Includes cancellation_penalty, adjustment, supplier_recovery, payout.
  // Amount sign handles economics (recovery is negative).
  return true;
}

export function ledgerRecoveryTotal(rows: LedgerAmountRow[]): number {
  return rows
    .filter((row) => isSupplierRecoveryKind(row.kind))
    .reduce((sum, row) => sum + Number(row.amount), 0);
}

export function ledgerNetTotal(rows: LedgerAmountRow[]): number {
  return rows.reduce((sum, row) => sum + Number(row.amount), 0);
}

export function ledgerAdjustmentTotal(rows: LedgerAmountRow[]): number {
  return rows
    .filter((row) => isSupplierAdjustmentKind(row.kind))
    .filter((row) => !isSupplierRefundAdjustment(row) && !isCommissionAdjustment(row))
    .reduce((sum, row) => sum + Number(row.amount), 0);
}

export function ledgerPlatformCommissionTotal(rows: LedgerAmountRow[]): number {
  return rows
    .filter((row) => isPlatformCommissionKind(row.kind) || isCommissionAdjustment(row))
    .reduce((sum, row) => sum + Number(row.amount), 0);
}

/** Running supplier entitlement: original earnings + refund adjustments + full reversals. */
export function ledgerSupplierEntitlementTotal(rows: LedgerAmountRow[]): number {
  return rows
    .filter((row) => {
      const kind = row.kind.trim().toLowerCase();
      return kind === 'booking_earnings' || kind === 'refund' || isSupplierRefundAdjustment(row);
    })
    .reduce((sum, row) => sum + Number(row.amount), 0);
}

/**
 * Legacy Available = collected GMV + supplier adjustments − recorded payouts.
 * Does NOT add platform_commission. Prefer earning-item breakdown in UI when available.
 */
export function supplierAvailableBalance(params: {
  collected: number;
  ledger: LedgerAmountRow[];
  paidOut?: number;
}): number {
  return params.collected + ledgerAdjustmentTotal(params.ledger) - (params.paidOut ?? 0);
}

/** Commercial V1: available-to-include ≈ eligible earning items (major units). */
export function supplierEligibleAvailable(eligibleMajor: number): number {
  return Number.isFinite(eligibleMajor) ? eligibleMajor : 0;
}
