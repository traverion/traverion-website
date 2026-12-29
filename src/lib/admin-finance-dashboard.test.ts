import { describe, expect, it } from 'vitest';
import { buildFinanceDashboard, financeDateRange, formatFinanceMinor } from './admin-finance-dashboard';

const range = financeDateRange('this_year', new Date('2026-12-28T12:00:00'));

describe('Admin finance dashboard', () => {
  it('keeps customer payments, supplier entitlement, and Traverion commission separate', () => {
    const model = buildFinanceDashboard({
      range,
      bookings: [
        {
          id: 'b1',
          public_reference: 'TV-936WMHB4',
          supplier_id: 's1',
          supplier_name: 'Royal Nordic',
          status: 'confirmed',
          payment_status: 'paid',
          amount_paid: 0.5,
          original_amount_paid: 0.5,
          refunded_amount: 0,
          currency: 'EUR',
          created_at: '2026-12-28T16:12:13.938Z',
        },
      ],
      snapshots: [
        {
          booking_id: 'b1',
          supplier_id: 's1',
          currency: 'EUR',
          gross_minor: 50,
          commission_minor: 7,
          supplier_minor: 43,
          remaining_gross_minor: 50,
          remaining_commission_minor: 7,
          remaining_supplier_minor: 43,
          settled_at: '2026-12-28T16:12:31.831Z',
        },
      ],
      fees: [],
      earningItems: [
        {
          booking_id: 'b1',
          supplier_id: 's1',
          currency: 'EUR',
          amount_minor: 43,
          status: 'pending',
        },
      ],
      payoutPeriods: [],
      ledger: [],
      suppliers: [{ id: 's1', display_name: 'Royal Nordic' }],
    });

    const eur = model.overviewByCurrency.EUR;
    expect(eur.customerPaymentsMinor).toBe(50);
    expect(eur.commissionRevenueMinor).toBe(7);
    expect(eur.outstandingSupplierMinor).toBe(43);
    expect(eur.awaitingClearanceMinor).toBe(43);
    expect(eur.customerPaymentsMinor).not.toBe(eur.commissionRevenueMinor);
    expect(eur.processingFeesIncomplete).toBe(true);
    expect(eur.netTraverionEarningsMinor).toBeNull();
    expect(model.missingFeeBookingIds).toEqual(['b1']);
    expect(formatFinanceMinor(eur.commissionRevenueMinor, 'EUR')).toBe('€0.07');
  });

  it('does not treat a missing fee table as zero fees', () => {
    const model = buildFinanceDashboard({
      range,
      bookings: [],
      snapshots: [],
      fees: null,
      earningItems: [],
      payoutPeriods: [],
      ledger: null,
      suppliers: [],
    });
    expect(model.feesAvailable).toBe(false);
    expect(model.ledgerAvailable).toBe(false);
    expect(model.overviewByCurrency.EUR.processingFeesMinor).toBeNull();
    expect(model.overviewByCurrency.EUR.netTraverionEarningsMinor).toBeNull();
    expect(model.overviewByCurrency.EUR.customerPaymentsMinor).toBe(0);
  });

  it('subtracts recorded aligned fees from commission for net Traverion earnings', () => {
    const model = buildFinanceDashboard({
      range,
      bookings: [
        {
          id: 'b1',
          public_reference: 'TV-1',
          status: 'confirmed',
          payment_status: 'paid',
          amount_paid: 10,
          original_amount_paid: 10,
          refunded_amount: 0,
          currency: 'EUR',
          created_at: '2026-12-28T10:00:00Z',
        },
      ],
      snapshots: [
        {
          booking_id: 'b1',
          supplier_id: 's1',
          currency: 'EUR',
          gross_minor: 1000,
          commission_minor: 150,
          supplier_minor: 850,
          remaining_gross_minor: 1000,
          remaining_commission_minor: 150,
          remaining_supplier_minor: 850,
        },
      ],
      fees: [
        {
          booking_id: 'b1',
          fee_currency: 'EUR',
          stripe_fee_minor: 35,
          conversion_required: false,
          recorded_at: '2026-12-28T10:01:00Z',
        },
      ],
      earningItems: [],
      payoutPeriods: [],
      ledger: [],
      suppliers: [],
    });
    expect(model.overviewByCurrency.EUR.processingFeesMinor).toBe(35);
    expect(model.overviewByCurrency.EUR.netTraverionEarningsMinor).toBe(115);
  });

  it('shows the live booking fee and negative earnings after fees without treating a missing ledger as zero fees', () => {
    const model = buildFinanceDashboard({
      range,
      bookings: [
        {
          id: 'b1',
          public_reference: 'TV-936WMHB4',
          supplier_id: 's1',
          supplier_name: 'Royal Nordic',
          status: 'confirmed',
          payment_status: 'paid',
          amount_paid: 0.5,
          original_amount_paid: 0.5,
          refunded_amount: 0,
          currency: 'EUR',
          created_at: '2026-12-28T16:12:13.938Z',
        },
      ],
      snapshots: [
        {
          booking_id: 'b1',
          supplier_id: 's1',
          currency: 'EUR',
          gross_minor: 50,
          commission_minor: 7,
          supplier_minor: 43,
          remaining_gross_minor: 50,
          remaining_commission_minor: 7,
          remaining_supplier_minor: 43,
        },
      ],
      fees: [
        {
          booking_id: 'b1',
          fee_currency: 'EUR',
          stripe_fee_minor: 26,
          commission_minor: 7,
          platform_revenue_after_fee_minor: -19,
          conversion_required: false,
          refund_fee_returned_minor: 0,
        },
      ],
      earningItems: [
        {
          booking_id: 'b1',
          supplier_id: 's1',
          currency: 'EUR',
          amount_minor: 43,
          status: 'pending',
        },
      ],
      payoutPeriods: [],
      ledger: null,
      suppliers: [{ id: 's1', display_name: 'Royal Nordic' }],
    });
    const eur = model.overviewByCurrency.EUR;
    expect(eur.customerPaymentsMinor).toBe(50);
    expect(eur.supplierEarningsMinor).toBe(43);
    expect(eur.commissionRevenueMinor).toBe(7);
    expect(eur.processingFeesMinor).toBe(26);
    expect(eur.otherPlatformFeesMinor).toBeNull();
    expect(eur.earningsAfterFeesMinor).toBe(-19);
    expect(eur.outstandingSupplierMinor).toBe(43);
    expect(eur.availableSupplierPayoutsMinor).toBe(0);
    expect(formatFinanceMinor(eur.earningsAfterFeesMinor, 'EUR')).toBe('-€0.19');
    expect(model.bookingBreakdowns[0]?.processingFeeMinor).toBe(26);
    expect(model.bookingBreakdowns[0]?.earningsAfterFeesMinor).toBe(-19);
  });

  it('keeps supplier earnings unavailable when a later booking has a snapshot and an earlier one does not', () => {
    const model = buildFinanceDashboard({
      range,
      bookings: [
        {
          id: 'missing',
          public_reference: 'TV-MISS',
          status: 'confirmed',
          payment_status: 'paid',
          amount_paid: 40,
          original_amount_paid: 40,
          refunded_amount: 0,
          currency: 'USD',
          created_at: '2026-12-28T10:00:00Z',
        },
        {
          id: 'complete',
          public_reference: 'TV-OK',
          status: 'confirmed',
          payment_status: 'paid',
          amount_paid: 50,
          original_amount_paid: 50,
          refunded_amount: 0,
          currency: 'USD',
          created_at: '2026-12-28T11:00:00Z',
        },
      ],
      snapshots: [
        {
          booking_id: 'complete',
          supplier_id: 's1',
          currency: 'USD',
          gross_minor: 5000,
          commission_minor: 750,
          supplier_minor: 4250,
          remaining_gross_minor: 5000,
          remaining_commission_minor: 750,
          remaining_supplier_minor: 4250,
        },
      ],
      fees: [],
      earningItems: [],
      payoutPeriods: [],
      ledger: [],
      suppliers: [],
    });
    expect(model.overviewByCurrency.USD.supplierEarningsMinor).toBeNull();
    expect(model.overviewByCurrency.USD.commissionRevenueMinor).toBeNull();
    expect(model.missingSnapshotBookingIds).toEqual(['missing']);
  });
});
