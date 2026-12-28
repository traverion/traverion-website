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
});
