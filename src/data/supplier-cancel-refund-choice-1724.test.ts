import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB,
  SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB,
  SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB,
  SUPPLIER_REFUND_INITIATED_NOTIFY_SUB,
} from '../lib/booking-confirmation-copy';

const root = resolve(__dirname, '../..');

function read(path: string): string {
  return readFileSync(resolve(root, path), 'utf8');
}

describe('Phase 1724: supplier cancel notify follows DB refund_choice', () => {
  it('keeps notify-supplier-event HTML, plain text, and shared constants in sync', () => {
    const edge = read('supabase/functions/notify-supplier-event/index.ts');
    expect(edge).toContain('Phase 1139/1724');
    expect(edge).toContain('refund_choice');
    expect(edge).toContain("refundChoice === 'full_refund'");
    expect(edge).toContain("refundChoice === 'no_refund'");
    expect(edge).toContain('Cancelled — full refund due until Stripe records it');
    expect(edge).not.toContain('Cancelled — full refund due until Stripe records it (not automatic)');
    expect(edge).toContain('Cancelled — no refund for this traveler-initiated cancellation');
    expect(edge).toContain(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB);
    expect(edge).toContain(SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB);
    expect(edge).toContain(SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB);
    expect(edge).toContain('effectivePayload.refundChoice = refundChoice');
    expect(edge).toContain('bookingRow?.refund_choice');
  });

  it('describes tour, stay, and rental refund responsibility without claiming Stripe success', () => {
    const edge = read('supabase/functions/notify-supplier-event/index.ts');
    const traveler = read('supabase/functions/notify-customer-booking/index.ts');
    const rental = read('supabase/functions/execute-booking-refund/index.ts');
    const tour = read('src/lib/tour-auto-refund.cert.test.ts');
    const stay = read('src/lib/stay-auto-refund.cert.test.ts');

    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('tours and stays');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('rental refunds are reviewed');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain(
      'only after stripe confirms'
    );
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).not.toContain(
      'does not send refunds automatically'
    );
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).not.toContain('has been refunded');
    expect(edge).not.toContain('Traverion does not send refunds automatically');
    expect(edge).toContain("eventType === 'refund_initiated'");
    expect(edge).toContain(SUPPLIER_REFUND_INITIATED_NOTIFY_SUB);
    expect(edge).toContain('A refund was submitted to Stripe for this cancelled booking.');
    expect(edge).toContain('Bookings will show Refunded when Stripe confirms the refund.');
    expect(SUPPLIER_REFUND_INITIATED_NOTIFY_SUB.toLowerCase()).not.toContain('has been refunded');
    expect(edge).toContain('refund_completed');
    expect(edge).toContain('Stripe recorded a full refund for this booking.');
    expect(traveler).toContain('Cancelled — a refund is due');
    expect(traveler).not.toContain('Cancelled — refund completed');
    expect(rental).toContain('rental_no_auto_refund');
    expect(tour).toContain('traveler eligible cancel queues refund for tours and stays');
    expect(stay).toContain('client cancel invokes execute-booking-refund after full_refund');
  });

  it('reconstructs a captured paid-cancel payload without claiming the money moved', () => {
    const captured = {
      eventType: 'booking_cancelled',
      unpaidCheckout: false,
      refundChoice: 'full_refund',
      htmlSub: SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB,
      plain:
        'A full refund is due. For tours and stays Traverion submits the refund to Stripe automatically. Rental refunds are reviewed by Traverion and are not submitted automatically. Status becomes Refunded only after Stripe confirms. Inventory is released.',
      fieldDiff: 'Cancelled — full refund due until Stripe records it',
    };
    const edge = read('supabase/functions/notify-supplier-event/index.ts');
    expect(edge).toContain(captured.htmlSub);
    expect(edge).toContain(captured.plain);
    expect(edge).toContain(captured.fieldDiff);
    expect(captured.htmlSub.toLowerCase()).not.toMatch(/refunded(?! only after)/);
    expect(captured.plain.toLowerCase()).toContain('refunded only after stripe confirms');
  });
});
