import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import TourOpsBookingDetail from './TourOpsBookingDetail';

const model = {
  referenceLabel: 'TV-ABCDEF',
  statusLabel: 'Confirmed',
  statusClass: '',
  listingTitle: 'Northern Lights Tour',
  optionLabel: 'Small group',
  imageUrl: null,
  whenLabel: 'Tue, 29 Dec 2026 · 18:30',
  durationLabel: '6 hours',
  participantLabel: '1 Adult',
  departureNote: null,
  guestName: 'Ada Lovelace',
  guestEmail: 'ada@example.com',
  guestPhone: '+358 40 123 4567',
  requestNotes: null,
  arrivalSectionLabel: 'Pickup',
  arrivalPlace: 'Hotel lobby',
  arrivalInstructions: 'Wait outside',
  pickupTimeHm: null,
  transferLine: null,
  unpaidHoldMessage: null,
  cancelWaitingMessage: null,
  finance: {
    state: 'ready' as const,
    customerPaid: '€119.00',
    commission: '€17.85',
    commissionRate: '15%',
    supplierEarnings: '€101.15',
    paymentStatus: 'Paid',
  },
  fulfillmentStatus: 'scheduled',
  fulfillmentHint: 'Outcome actions become available after departure.',
  serviceStarted: false,
};

describe('Tour booking details', () => {
  it('keeps guest facts once and uses supplier-facing outcome language', () => {
    const html = renderToStaticMarkup(
      createElement(TourOpsBookingDetail, {
        model,
        canEdit: true,
        onBack: () => undefined,
        onCopyReference: () => undefined,
        onMessageGuest: () => undefined,
        onFulfillmentChange: () => undefined,
      })
    );
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('ada@example.com');
    expect(html.match(/1 Adult/g)?.length).toBe(1);
    expect(html).toContain('Tour outcome');
    expect(html).toContain('Guest did not arrive');
    expect(html).toContain('Flag for review');
    expect(html).toContain('You can mark this tour completed or record a no-show after departure.');
    expect(html).toContain('Your earnings');
    expect(html).not.toContain('Service fulfillment');
    expect(html).not.toContain('ledger reconcile');
    expect(html).not.toContain('settlement policy');
    expect(html).toContain('disabled=""');
  });

  it('does not keep technical fulfillment copy in the bookings page', () => {
    const src = readFileSync(resolve(__dirname, '../../pages/supplier/SupplierBookings.tsx'), 'utf8');
    expect(src).not.toContain('ledger reconcile');
    expect(src).not.toContain('Service attested');
    expect(src).toContain('tourDepartureHasStarted');
    expect(src).toContain('pickupHistorySlot');
  });
});
