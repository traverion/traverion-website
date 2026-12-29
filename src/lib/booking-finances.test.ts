import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bookingFinancesHistory,
  formatBookingMoney,
  summarizeBookingFinances,
} from './booking-finances';

const liveBooking = {
  booking: {
    public_reference: 'TV-936WMHB4',
    guest_name: 'Miro Vesterinen',
    amount_paid: 0.5,
    refunded_amount: 0,
    currency: 'EUR',
    payment_status: 'paid',
    status: 'confirmed',
    dispute_status: null,
    service_fulfillment_status: null,
  },
  snapshot: {
    currency: 'EUR',
    gross_minor: 50,
    commission_minor: 7,
    supplier_minor: 43,
    remaining_gross_minor: 50,
    remaining_commission_minor: 7,
    remaining_supplier_minor: 43,
  },
  earning_item: {
    status: 'pending',
    amount_minor: 43,
    eligible_at: null,
  },
  holds: [],
  disputes: [],
  supplier_recovery_minor: 0,
  blocks_payout: false,
  payout_hold_hours: 48,
  ledger: [
    { id: '1', kind: 'booking_earnings', amount: 0.43, currency: 'EUR', created_at: '2026-12-28T12:00:00.000Z' },
    { id: '2', kind: 'platform_commission', amount: 0.07, currency: 'EUR', created_at: '2026-12-28T12:00:00.000Z' },
  ],
};

describe('booking finances summary', () => {
  it('shows the live booking amounts in euros and waits for service completion', () => {
    const summary = summarizeBookingFinances(liveBooking, { supplierName: 'Royal Nordic' });
    expect(formatBookingMoney(summary.customerPaidMinor)).toBe('€0.50');
    expect(formatBookingMoney(summary.commissionMinor)).toBe('€0.07');
    expect(formatBookingMoney(summary.supplierEarningsMinor)).toBe('€0.43');
    expect(formatBookingMoney(summary.refundedMinor)).toBe('€0.00');
    expect(formatBookingMoney(summary.supplierRecoveryMinor)).toBe('€0.00');
    expect(formatBookingMoney(summary.stripeFeeMinor)).toBe('Unavailable');
    expect(summary.payoutStatus).toBe('Pending');
    expect(summary.reason).toBe('Awaiting service completion');
    expect(summary.holdingPeriodHours).toBe(48);
    expect(summary.automaticEligibility).toBe('Waiting');
    expect(summary.manualHold).toBe('None');
    expect(summary.dispute).toBe('None');
    expect(summary.supplierName).toBe('Royal Nordic');
  });

  it('shows the original customer payment after a full refund', () => {
    const summary = summarizeBookingFinances({
      ...liveBooking,
      booking: {
        ...liveBooking.booking,
        amount_paid: 0,
        original_amount_paid: 40,
        refunded_amount: 40,
        payment_status: 'refunded',
        status: 'cancelled',
      },
      snapshot: {
        ...liveBooking.snapshot,
        remaining_gross_minor: 0,
        remaining_commission_minor: 0,
        remaining_supplier_minor: 0,
      },
      earning_item: { status: 'reversed', amount_minor: 0 },
    });
    expect(formatBookingMoney(summary.customerPaidMinor)).toBe('€40.00');
    expect(formatBookingMoney(summary.refundedMinor)).toBe('€40.00');
    expect(summary.payoutStatus).toBe('Reversed');
  });

  it('labels a support-case hold without calling it a generic manual hold', () => {
    const held = summarizeBookingFinances({
      ...liveBooking,
      holds: [{ id: 'h1', reason_code: 'customer_support_case', active: true, note: 'Support case' }],
      blocks_payout: true,
    });
    expect(held.manualHold).toBe('Support case');
    expect(held.reason).toBe('Manual payout hold');
  });

  it('shows a recorded Stripe processing fee and leaves a missing fee unavailable', () => {
    const withFee = summarizeBookingFinances({
      ...liveBooking,
      processing_fee: { stripe_fee_minor: 26, refund_fee_returned_minor: 0, fee_currency: 'EUR' },
    });
    expect(formatBookingMoney(withFee.stripeFeeMinor)).toBe('€0.26');
    const missing = summarizeBookingFinances({
      ...liveBooking,
      processing_fee: null,
    });
    expect(missing.stripeFeeMinor).toBeNull();
    expect(formatBookingMoney(missing.stripeFeeMinor)).toBe('Unavailable');
  });

  it('separates a manual hold and a dispute from automatic eligibility', () => {
    const held = summarizeBookingFinances({
      ...liveBooking,
      holds: [{ id: 'h1', reason_code: 'manual_review', active: true, note: 'Check payment' }],
      blocks_payout: true,
    });
    expect(held.reason).toBe('Manual payout hold');
    expect(held.manualHold).toBe('Manual review');

    const disputed = summarizeBookingFinances({
      ...liveBooking,
      booking: { ...liveBooking.booking, dispute_status: 'open' },
    });
    expect(disputed.reason).toBe('Payment dispute');
    expect(disputed.dispute).toBe('Open dispute');
  });

  it('keeps hold and refund actions on the Batch E permission matrix', () => {
    const edge = readFileSync(
      join(process.cwd(), 'supabase/functions/admin-supplier-verification/index.ts'),
      'utf8'
    );
    expect(edge).toContain("'financial_hold_set'");
    expect(edge).toContain("'prepare_refund_instruction'");
    expect(edge).toContain('actionAllowed');
    expect(edge).toContain("if (body.action && !actionAllowed(String(body.action), staffRole, permissions))");
    expect(edge).not.toContain("OWNER_ONLY_ACTIONS.has(body.action) && staffRole !== 'owner'");
    const panel = readFileSync(
      join(process.cwd(), 'src/components/admin/BookingFinancesPanel.tsx'),
      'utf8'
    );
    expect(panel).toContain('Booking finances');
    expect(panel).toContain('Place payout on hold');
    expect(panel).toContain('Prepare refund');
    expect(panel).toContain('View transaction history');
    expect(panel).toContain('adminRoleCanUseOwnerControls');
    expect(panel).toContain('canPrepareRefund');
    expect(panel).not.toContain('Booking financial investigation');
  });

  it('labels transaction history without ledger field names', () => {
    const rows = bookingFinancesHistory(liveBooking.ledger);
    expect(rows.map((row) => row.label)).toEqual(['Supplier earnings recorded', 'Traverion commission']);
    expect(rows[0]?.amount).toBe('€0.43');
    expect(JSON.stringify(rows)).not.toContain('amount_minor');
    expect(JSON.stringify(rows)).not.toContain('eligible_at');
  });
});
