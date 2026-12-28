import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('Booking message notification emails', () => {
  const html = read('supabase/functions/_shared/transactional-html.ts');
  const customer = read('supabase/functions/notify-customer-booking/index.ts');
  const supplier = read('supabase/functions/notify-supplier-event/index.ts');
  const notify = read('src/data/supabase-booking-ops.ts');

  it('shares one booking-message template with preserved line breaks', () => {
    expect(html).toContain('export function bookingMessageEmailDocument');
    expect(html).toContain('white-space:pre-wrap');
    expect(html).toContain("ctaLabel: 'View message'");
    expect(customer).toContain('bookingMessageEmailDocument');
    expect(supplier).toContain('bookingMessageEmailDocument');
  });

  it('renders traveler mail as Message from the operator without a comparison table', () => {
    expect(customer).toContain('Message from ${operatorName}');
    expect(customer).toContain("label: 'Operator'");
    expect(customer).toContain("label: 'Booking reference'");
    expect(customer).toContain('tab=messages');
    expect(customer).toContain("kind === 'new_booking_message'");
    const messageBranch = customer.slice(
      customer.indexOf("} else if (kind === 'new_booking_message')"),
      customer.indexOf("} else if (kind === 'pickup_action_required')"),
    );
    expect(messageBranch).not.toContain('fieldDiffTableHtml');
    expect(messageBranch).not.toContain('Open My bookings to read and reply');
  });

  it('keeps booking-modification mail on the comparison table', () => {
    expect(customer).toContain("kind === 'your_details_updated'");
    expect(customer).toContain('extraHtml = fieldDiffTableHtml(diffs)');
    expect(supplier).toContain("headline = 'Guest updated their booking details'");
    expect(supplier).toContain('fieldDiffTableHtml(payload.fieldDiffs)');
  });

  it('sends supplier guest-message mail to the Inbox conversation', () => {
    expect(supplier).toContain("heading: 'Message from a guest'");
    expect(supplier).toContain('/partner/inbox/');
    expect(notify).toContain('customer:new_booking_message:${params.bookingId}:');
    expect(notify).toContain('supplier:guest_message:${params.bookingId}:inbox:');
  });
});
