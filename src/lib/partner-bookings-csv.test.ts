import { describe, expect, it } from 'vitest';
import { PARTNER_BOOKINGS_CSV_HEADER, partnerBookingCsvValues } from './partner-bookings-csv';

describe('partner bookings CSV', () => {
  it('exports payment_label Refund due for cancelled+paid, not raw refund_choice alone', () => {
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('payment_label');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('payment_status');
    const values = partnerBookingCsvValues(
      {
        id: 'b19',
        listing_id: 'tour',
        booking_number: 19,
        status: 'cancelled',
        payment_status: 'paid',
        amount_paid: 189,
        currency: 'EUR',
        refund_choice: 'full_refund',
        booking_date: '2026-11-04',
        guests: 1,
      },
      'Test tour',
      '',
      ''
    );
    const labelIdx = PARTNER_BOOKINGS_CSV_HEADER.indexOf('payment_label');
    const payIdx = PARTNER_BOOKINGS_CSV_HEADER.indexOf('payment_status');
    expect(values[labelIdx]).toBe('Refund due');
    expect(values[payIdx]).toBe('paid');
    expect(values[labelIdx]).not.toBe('full_refund');
  });

  it('exports stay inventory, check_out, nights and blanks pickup', () => {
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('inventory');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('check_out');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('nights');
    const values = partnerBookingCsvValues(
      {
        id: 'stay1',
        listing_id: 'prop',
        booking_number: 7,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 420,
        currency: 'EUR',
        booking_date: '2026-11-10',
        check_out: '2026-11-13',
        guests: 2,
      },
      'Lake cabin',
      '15:00',
      '08:00',
      { inventory: 'stay', nights: 3 }
    );
    const invIdx = PARTNER_BOOKINGS_CSV_HEADER.indexOf('inventory');
    const outIdx = PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out');
    const nightsIdx = PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights');
    const pickupIdx = PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_time');
    expect(values[invIdx]).toBe('stay');
    expect(values[outIdx]).toBe('2026-11-13');
    expect(values[nightsIdx]).toBe('3');
    expect(values[pickupIdx]).toBe('');
  });

  it('defaults inventory to tour when no check_out and keeps pickup', () => {
    const values = partnerBookingCsvValues(
      {
        id: 't1',
        listing_id: 'tour',
        booking_number: 1,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 99,
        currency: 'EUR',
        booking_date: '2026-11-04',
        guests: 2,
      },
      'Fjord hike',
      '09:00',
      '08:30'
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('inventory')]).toBe('tour');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_time')]).toBe('08:30');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('');
  });

  it('Phase 1538: nights-only stay exports check_out and inventory without column', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'stay-n',
        listing_id: 'prop',
        booking_number: 8,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 300,
        currency: 'EUR',
        booking_date: '2026-12-01',
        nights: 3,
        guests: 2,
      },
      'Cabin',
      '',
      '08:00'
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('inventory')]).toBe('stay');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out')]).toBe('2026-12-04');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('3');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_time')]).toBe('');
  });

  it('Phase 1538: snapshot-only stay exports check_out from purchase_snapshot', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'stay-s',
        listing_id: 'prop',
        booking_number: 9,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 280,
        currency: 'EUR',
        booking_date: '2026-12-01',
        guests: 2,
        purchase_snapshot: { checkOut: '2026-12-05' },
      },
      'Cabin',
      '',
      ''
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('inventory')]).toBe('stay');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out')]).toBe('2026-12-05');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('4');
  });

  it('Phase 1552: nights follow purchased range, not stale nights column', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'stay-stale',
        listing_id: 'prop',
        booking_number: 10,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 400,
        currency: 'EUR',
        booking_date: '2026-12-01',
        check_out: '2026-12-05',
        nights: 2,
        guests: 2,
      },
      'Cabin',
      '',
      ''
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out')]).toBe('2026-12-05');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('4');
  });

  it('Phase 1573: range nights beat stale opts.nights beside longer snap check_out', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'stay-opts',
        listing_id: 'prop',
        booking_number: 11,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 500,
        currency: 'EUR',
        booking_date: '2026-12-01',
        check_out: '2026-12-03',
        nights: 2,
        guests: 2,
        purchase_snapshot: { checkOut: '2026-12-06' },
      },
      'Cabin',
      '',
      '',
      { inventory: 'stay', nights: 2 }
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out')]).toBe('2026-12-06');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('5');
  });

  it('Phase 1591: paid+nightly nights column reconciles to amount_paid (check_out stays range)', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'stay-paid-nights',
        listing_id: 'prop',
        booking_number: 12,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 300,
        nightly_amount: 100,
        cleaning_fee: 0,
        currency: 'EUR',
        booking_date: '2026-12-01',
        check_out: '2026-12-03',
        nights: 3,
        guests: 2,
        purchase_snapshot: { checkOut: '2026-12-06', nights: 3 },
      },
      'Cabin',
      '',
      '',
      { inventory: 'stay' }
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out')]).toBe('2026-12-06');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('3');
  });

  it('Phase 1591: omit nights when paid+nightly cannot reconcile to amount_paid', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'stay-mismatch',
        listing_id: 'prop',
        booking_number: 13,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 250,
        nightly_amount: 100,
        currency: 'EUR',
        booking_date: '2026-12-01',
        nights: 3,
        guests: 2,
        purchase_snapshot: { checkOut: '2026-12-06' },
      },
      'Cabin',
      '',
      '',
      { inventory: 'stay' }
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('check_out')]).toBe('2026-12-06');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('nights')]).toBe('');
  });

  it('listing_title column carries purchased title when caller prefers snapshot (Phase 1069)', () => {
    const values = partnerBookingCsvValues(
      {
        id: 't2',
        listing_id: 'tour',
        booking_number: 2,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 120,
        currency: 'EUR',
        booking_date: '2026-12-01',
        guests: 1,
      },
      'Purchased Aurora Walk',
      '20:00',
      '19:30'
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('listing_title')]).toBe('Purchased Aurora Walk');
  });

  it('exports traveler phone from booking notes and genuine requests only', () => {
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('guest_phone');
    const values = partnerBookingCsvValues(
      {
        id: 'tv-phone',
        listing_id: 'tour',
        booking_number: 3,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 1,
        currency: 'EUR',
        booking_date: '2026-12-29',
        guests: 1,
        guest_name: 'Traveler',
        guest_email: 'guest@example.com',
        special_requests:
          'Place of stay: Siljotie\n\nGuest phone: +358458803060\n\nNeed a child seat\n\nParticipants: 1 Adult\n\nbooking_option_id: opt-1',
      },
      'Aurora Walk',
      '18:30',
      '18:00'
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('guest_phone')]).toBe('+358458803060');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('special_requests')]).toBe('Need a child seat');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('guest_phone')]).not.toBe('+3584578345138');
  });

  it('exports operational reference, option, participants, pickup, and commercial columns', () => {
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('public_reference');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('listing_option');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('adults');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('children');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('infants');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('pickup_address');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('pickup_instructions');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('gross_payment');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('commission_amount');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('commission_percentage');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('supplier_net_earnings');
    expect(PARTNER_BOOKINGS_CSV_HEADER).toContain('refund_amount');
    expect(PARTNER_BOOKINGS_CSV_HEADER).not.toContain('ops_note');
    expect(PARTNER_BOOKINGS_CSV_HEADER).not.toContain('private_note');

    const values = partnerBookingCsvValues(
      {
        id: 'ops-1',
        listing_id: 'tour',
        booking_number: 42,
        public_reference: 'TV-AB23CD45',
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 189,
        refunded_amount: 20,
        currency: 'EUR',
        booking_date: '2026-12-29',
        guests: 4,
        guest_breakdown: [
          { kind: 'adult', label: 'Adult', quantity: 2 },
          { kind: 'child', label: 'Child', quantity: 1 },
          { kind: 'infant', label: 'Infant', quantity: 1 },
        ],
        booking_option_id: 'opt-aurora',
        pickup_time: '18:00:00',
        purchase_snapshot: {
          listingTitle: 'Aurora Walk',
          optionLabel: 'Small group',
          meetingPoint: 'Hotel lobby',
          pickupInstructions: 'Wait by the main door',
          startTimeHm: '18:30',
          capturedAt: '2026-12-01T00:00:00Z',
          fulfillment: 'pickup',
          travelerPickupAddress: 'Arctic Hotel, Rovaniemi',
        },
        special_requests:
          'Place of stay: Arctic Hotel, Rovaniemi\n\nGuest phone: +358458803060\n\nNeed a child seat\n\nParticipants: 2 Adults · 1 Child · 1 Infant\n\nbooking_option_id: 8f6c92e2-f76f-490b-a391-a977374fe1de\n\n8f6c92e2-f76f-490b-a391-a977374fe1de\n\nsupplier_pickup_address: Arctic Hotel, Rovaniemi',
      },
      'Aurora Walk',
      '18:30',
      '18:00',
      {
        inventory: 'tour',
        commercial: {
          currency: 'EUR',
          gross_minor: 18900,
          commission_minor: 2835,
          supplier_minor: 16065,
          remaining_gross_minor: 16900,
          remaining_commission_minor: 2535,
          remaining_supplier_minor: 14365,
          commission_bps: 1500,
        },
      }
    );

    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('public_reference')]).toBe('TV-AB23CD45');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('listing_option')]).toBe('Small group');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('adults')]).toBe('2');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('children')]).toBe('1');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('infants')]).toBe('1');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_time')]).toBe('18:00');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_address')]).toBe('Arctic Hotel, Rovaniemi');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_instructions')]).toBe('Wait by the main door');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('gross_payment')]).toBe('189.00');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('commission_amount')]).toBe('25.35');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('commission_percentage')]).toBe('15%');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('supplier_net_earnings')]).toBe('143.65');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('refund_amount')]).toBe('20');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('currency')]).toBe('EUR');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('special_requests')]).toBe('Need a child seat');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('special_requests')]).not.toMatch(
      /8f6c92e2-f76f-490b-a391-a977374fe1de|booking_option_id|supplier_pickup/
    );
  });

  it('leaves pickup time blank when it was not explicitly recorded', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'no-pickup-time',
        listing_id: 'tour',
        booking_number: 4,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 99,
        currency: 'EUR',
        booking_date: '2026-12-29',
        guests: 2,
        start_time: '18:30:00',
      },
      'Aurora Walk',
      '18:30',
      ''
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('pickup_time')]).toBe('');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('start_time')]).toBe('18:30');
  });

  it('does not invent commission when the commercial snapshot is missing', () => {
    const values = partnerBookingCsvValues(
      {
        id: 'no-snap',
        listing_id: 'tour',
        booking_number: 5,
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 99,
        currency: 'EUR',
        booking_date: '2026-12-29',
        guests: 1,
      },
      'Aurora Walk',
      '18:30',
      ''
    );
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('gross_payment')]).toBe('99');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('commission_amount')]).toBe('');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('commission_percentage')]).toBe('');
    expect(values[PARTNER_BOOKINGS_CSV_HEADER.indexOf('supplier_net_earnings')]).toBe('');
  });
});
