import { describe, expect, it } from 'vitest';
import { PARTNER_PICKUP_CSV_HEADER, partnerPickupCsvValues } from './partner-pickup-csv';

describe('partner pickup CSV', () => {
  it('exports payment_label Paid for confirmed paid trips and Pending for unpaid holds', () => {
    expect(PARTNER_PICKUP_CSV_HEADER).toContain('payment_label');
    expect(PARTNER_PICKUP_CSV_HEADER).toContain('payment_status');
    expect(PARTNER_PICKUP_CSV_HEADER).toContain('participants');
    expect(PARTNER_PICKUP_CSV_HEADER).toContain('guest_phone');
    const paid = partnerPickupCsvValues(
      {
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 189,
        booking_date: '2026-09-11',
        booking_number: 5,
        guests: 3,
        guest_name: 'Guest',
        special_requests: 'Guest phone: +358458803060\n\nParticipants: 2 Adults · 1 Child',
        guest_breakdown: [
          { label: 'Adult', quantity: 2 },
          { label: 'Child', quantity: 1 },
        ],
      },
      'Aurora tour',
      '09:00',
      '08:30',
      'Hotel lobby',
      'Bring warm layers'
    );
    const labelIdx = PARTNER_PICKUP_CSV_HEADER.indexOf('payment_label');
    const payIdx = PARTNER_PICKUP_CSV_HEADER.indexOf('payment_status');
    const paxIdx = PARTNER_PICKUP_CSV_HEADER.indexOf('participants');
    expect(paid[labelIdx]).toBe('Paid');
    expect(paid[payIdx]).toBe('paid');
    expect(paid[paxIdx]).toBe('2 Adults · 1 Child');
    expect(paid[PARTNER_PICKUP_CSV_HEADER.indexOf('guest_phone')]).toBe('+358458803060');

    const unpaid = partnerPickupCsvValues(
      {
        status: 'pending',
        payment_status: 'pending',
        amount_paid: 0,
        booking_date: '2026-09-12',
        guests: 1,
      },
      'Aurora tour',
      '',
      '',
      '',
      ''
    );
    expect(unpaid[labelIdx].toLowerCase()).not.toBe('paid');
    expect(unpaid[payIdx]).toBe('pending');
    expect(unpaid[paxIdx]).toBe('1 guest');
  });
});
