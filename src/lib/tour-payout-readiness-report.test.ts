import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyTourPayoutReadiness,
  tourPayoutBucketLabel,
  tourPayoutReasonLabel,
} from './tour-payout-readiness';

const root = process.cwd();
const mig = readFileSync(
  join(root, 'supabase/migrations/20261228230000_tour_payout_readiness_attestation.sql'),
  'utf8'
);
const panel = readFileSync(join(root, 'src/components/admin/AdminCommercialPanel.tsx'), 'utf8');

const paidAttested = {
  inventoryFamily: 'tour',
  supplierId: '11111111-1111-4111-8111-111111111111',
  supplierExists: true,
  paymentStatus: 'paid',
  bookingStatus: 'confirmed',
  amountPaidMajor: 0.5,
  grossMinor: 50,
  commissionMinor: 7,
  supplierMinor: 43,
  earningCount: 1,
  earningStatus: 'pending',
  earningAmountMinor: 43,
  paymentIntentBookingCount: 1,
  checkoutSessionBookingCount: 1,
  serviceCompletedAt: '2026-12-29T21:30:00.000Z',
  eligibleAt: '2026-12-31T21:30:00.000Z',
  serviceFulfillmentStatus: 'completed',
  blocksPayout: false,
  nowIso: '2026-12-28T19:00:00.000Z',
};

describe('tour payout readiness reporting', () => {
  it('replaces the three outdated missing-policy warnings with the live safeguards', () => {
    expect(mig).toContain("missing_policies', '[]'::jsonb");
    expect(mig).not.toContain('tour_service_completion_is_inferred_from_official_start_plus_duration_default_3h_not_operator_attested');
    expect(mig).not.toContain('prepare_due_supplier_payouts_does_not_yet_require_b2b92_ledger_reconcile_ok');
    expect(mig).not.toContain('no_explicit_no_show_or_completion_attestation_gate_for_tour_payouts');
    expect(mig).toContain('tour_fulfillment_not_attested');
    expect(mig).toContain('booking_payout_include_blocked_reasons');
    expect(mig).toContain('supplier_display_name');
    expect(mig).not.toContain('booking_service_completion_at');
    expect(mig).not.toMatch(/update public\.(bookings|supplier_earning_items|supplier_payout_periods)/i);
    expect(mig).not.toMatch(/insert into public\.(supplier_payout_periods|supplier_earning_items)/i);
  });

  it('does not treat a future attested tour as available before completion and hold', () => {
    const r = classifyTourPayoutReadiness(paidAttested);
    expect(r.ready).toBe(false);
    expect(r.bucket).toBe('pending_not_eligible');
    expect(r.blockingReasons).toContain('service_not_completed');
    expect(r.blockingReasons).toContain('hold_period_active');
  });

  it('holds a tour whose scheduled end has passed until the supplier attests completion', () => {
    const r = classifyTourPayoutReadiness({
      ...paidAttested,
      serviceFulfillmentStatus: null,
      serviceCompletedAt: '2026-12-20T12:00:00.000Z',
      eligibleAt: '2026-12-22T12:00:00.000Z',
    });
    expect(r.ready).toBe(false);
    expect(r.bucket).toBe('held');
    expect(r.blockingReasons).toContain('tour_fulfillment_not_attested');
  });

  it('holds no-show, disputed, unreconciled, and already included earnings', () => {
    expect(
      classifyTourPayoutReadiness({ ...paidAttested, serviceFulfillmentStatus: 'no_show', nowIso: '2027-01-05T00:00:00.000Z' }).blockingReasons
    ).toContain('no_show');
    expect(
      classifyTourPayoutReadiness({ ...paidAttested, disputeStatus: 'open', nowIso: '2027-01-05T00:00:00.000Z' }).blockingReasons
    ).toContain('disputed');
    expect(
      classifyTourPayoutReadiness({ ...paidAttested, earningAmountMinor: 10, nowIso: '2027-01-05T00:00:00.000Z' }).blockingReasons
    ).toContain('earning_net_mismatch');
    expect(
      classifyTourPayoutReadiness({ ...paidAttested, earningStatus: 'included', nowIso: '2027-01-05T00:00:00.000Z' }).bucket
    ).toBe('already_paid');
  });

  it('marks an attested, reconciled tour available only after the hold', () => {
    const r = classifyTourPayoutReadiness({
      ...paidAttested,
      nowIso: '2027-01-05T00:00:00.000Z',
    });
    expect(r.ready).toBe(true);
    expect(r.bucket).toBe('eligible');
  });

  it('shows plain-language reasons and balance labels', () => {
    expect(tourPayoutReasonLabel('tour_fulfillment_not_attested')).toBe('The supplier has not marked the tour as completed.');
    expect(tourPayoutReasonLabel('hold_period_active')).toBe('The payout hold period is still open.');
    expect(tourPayoutBucketLabel('eligible')).toBe('Available');
    expect(tourPayoutBucketLabel('pending_not_eligible')).toBe('Pending');
    expect(tourPayoutBucketLabel('held')).toBe('On hold');
    expect(tourPayoutBucketLabel('already_paid')).toBe('Paid');
  });

  it('admin readiness UI uses supplier names, balance buckets, and owner diagnostics', () => {
    expect(panel).toContain('Tour payout readiness');
    expect(panel).toContain('supplier_display_name');
    expect(panel).toContain('Pending');
    expect(panel).toContain('Available');
    expect(panel).toContain('On hold');
    expect(panel).toContain('Paid');
    expect(panel).toContain('Technical diagnostics');
    expect(panel).toContain('adminRoleCanUseOwnerControls');
    expect(panel).toContain('tourPayoutReasonLabel');
    expect(panel).not.toContain('Supplier ID (optional)');
  });
});
