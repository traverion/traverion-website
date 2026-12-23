import { describe, expect, it } from 'vitest';
import { buildSupplierPayoutReconciliation } from './supplier-payout-reconciliation';

describe('supplier payout reconciliation', () => {
  it('reconciles included earnings minus recovered debt to the period payable', () => {
    const recon = buildSupplierPayoutReconciliation({
      periodId: 'period-1',
      periodAmountMinor: 8400,
      bookings: [
        {
          bookingId: 'a',
          reference: 'TV-A',
          experience: 'Tour',
          itemAmountMinor: 6000,
          grossMinor: 10000,
          remainingGrossMinor: 7500,
          remainingCommissionMinor: 1500,
          remainingSupplierMinor: 6000,
          commissionBps: 2000,
        },
        {
          bookingId: 'b',
          reference: 'TV-B',
          experience: 'Tour',
          itemAmountMinor: 5200,
          grossMinor: 10000,
          remainingGrossMinor: 6500,
          remainingCommissionMinor: 1300,
          remainingSupplierMinor: 5200,
          commissionBps: 2000,
        },
        {
          bookingId: 'c',
          reference: 'TV-C',
          experience: 'Tour',
          itemAmountMinor: 5200,
          grossMinor: 10000,
          remainingGrossMinor: 6500,
          remainingCommissionMinor: 1300,
          remainingSupplierMinor: 5200,
          commissionBps: 2000,
        },
      ],
      ledger: [
        { kind: 'supplier_recovery', amount: -80, source_id: 'e477:recovery:8000' },
        { kind: 'supplier_recovery', amount: 80, source_id: 'payout-debt-apply:period-1' },
      ],
    });

    expect(recon.originalBookingRevenueMinor).toBe(30000);
    expect(recon.customerRefundsMinor).toBe(9500);
    expect(recon.remainingBookingRevenueMinor).toBe(20500);
    expect(recon.platformCommissionMinor).toBe(4100);
    expect(recon.supplierEarningsMinor).toBe(16400);
    expect(recon.previousNegativeBalanceMinor).toBe(8000);
    expect(recon.recoveryAppliedMinor).toBe(8000);
    expect(recon.otherAdjustmentsMinor).toBe(0);
    expect(recon.finalPayableMinor).toBe(8400);
    expect(recon.outstandingDebtMinor).toBe(0);
    expect(recon.reconciles).toBe(true);
  });

  it('does not invent booking revenue when the snapshot is missing', () => {
    const recon = buildSupplierPayoutReconciliation({
      periodId: 'period-2',
      periodAmountMinor: 5200,
      bookings: [
        {
          bookingId: 'missing',
          reference: 'TV-M',
          experience: 'Tour',
          itemAmountMinor: 5200,
          grossMinor: null,
          remainingGrossMinor: null,
          remainingCommissionMinor: null,
          remainingSupplierMinor: null,
          commissionBps: null,
        },
      ],
      ledger: [],
    });
    expect(recon.originalBookingRevenueMinor).toBeNull();
    expect(recon.customerRefundsMinor).toBeNull();
    expect(recon.reconciles).toBe(true);
  });
});
