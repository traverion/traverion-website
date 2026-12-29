import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  adminBookingAmountCaption,
  adminPaymentExplanation,
  buildAdminBookingTimeline,
} from './admin-booking-ops';

describe('admin booking operations', () => {
  it('does not label a failed payment as paid', () => {
    const failed = { status: 'pending', payment_status: 'failed', amount_paid: 119, currency: 'EUR' };
    expect(adminBookingAmountCaption(failed)).toBe('Not collected');
    expect(adminPaymentExplanation(failed).toLowerCase()).toContain('not a confirmed booking');
    expect(adminPaymentExplanation(failed).toLowerCase()).toContain('not supplier revenue');
  });

  it('builds a timeline only from stored events', () => {
    const events = buildAdminBookingTimeline({
      createdAt: '2026-10-01T10:00:00.000Z',
      paymentEvents: [
        { id: '1', event_type: 'payment_intent.payment_failed', event_id: 'evt_1', created_at: '2026-10-01T10:05:00.000Z' },
      ],
      emails: [{ id: 'm1', template_key: 'booking_confirmed_paid', status: 'failed', created_at: '2026-10-01T10:06:00.000Z' }],
      refundInstructions: [{ id: 'r1', status: 'ready', created_at: '2026-10-02T10:00:00.000Z' }],
    });
    expect(events.map((event) => event.label)).toEqual([
      'Booking created',
      'Payment failed',
      'Confirmation could not be sent',
      'Refund prepared',
    ]);
    expect(events.some((event) => /delivered/i.test(event.label))).toBe(false);
    expect(events.some((event) => /evt_/.test(event.detail ?? ''))).toBe(false);
  });

  it('groups consecutive duplicate payment events', () => {
    const events = buildAdminBookingTimeline({
      createdAt: '2026-10-01T10:00:00.000Z',
      paymentEvents: [
        { id: '1', event_type: 'checkout.session.completed', created_at: '2026-10-01T10:05:00.000Z' },
        { id: '2', event_type: 'payment_intent.succeeded', created_at: '2026-10-01T10:05:01.000Z' },
        { id: '3', event_type: 'charge.succeeded', created_at: '2026-10-01T10:05:02.000Z' },
      ],
      messages: [{ id: 'm1', sender_role: 'traveler', created_at: '2026-10-01T11:00:00.000Z' }],
      pickupChanges: [{ id: 'p1', created_at: '2026-10-01T12:00:00.000Z', new_address: 'Harbor 4' }],
    });
    expect(events.map((event) => event.label)).toEqual([
      'Booking created',
      'Payment received',
      'Customer messaged supplier',
      'Pickup changed',
    ]);
  });

  it('hides internal notify events and uses readable email labels', () => {
    const events = buildAdminBookingTimeline({
      createdAt: '2026-10-01T10:00:00.000Z',
      paymentEvents: [
        { id: '1', event_type: 'checkout.session.completed', created_at: '2026-10-01T10:05:00.000Z' },
        { id: '2', event_type: 'notify_side_effects_entered', created_at: '2026-10-01T10:05:01.000Z' },
        { id: '3', event_type: 'notify_customer_result', created_at: '2026-10-01T10:05:02.000Z' },
      ],
      emails: [
        { id: 'm1', template_key: 'new_booking', status: 'sent', created_at: '2026-10-01T10:05:03.000Z' },
        { id: 'm2', template_key: 'booking_confirmed_paid', status: 'sent', created_at: '2026-10-01T10:05:04.000Z' },
      ],
    });
    expect(events.map((event) => event.label)).toEqual([
      'Booking created',
      'Payment received',
      'Supplier notified',
      'Confirmation sent',
    ]);
  });

  it('keeps list search and the admin API on the public reference', () => {
    const edge = readFileSync(
      resolve(__dirname, '../../supabase/functions/admin-supplier-verification/index.ts'),
      'utf8'
    );
    expect(edge).toContain("action === 'booking_ops_detail'");
    expect(edge).toContain('public_reference.ilike');
    expect(edge).not.toContain('stripe.refunds.create');
  });
});
