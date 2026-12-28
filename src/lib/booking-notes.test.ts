import { describe, expect, it } from 'vitest';
import {
  guestFacingBookingNotes,
  customerRequestNotes,
  guestPhoneFromBookingNotes,
  upsertBookingPickupNoteOverrides,
  parseBookingMeetingPointOverride,
  parseBookingPickupInstructionsOverride,
  buildCheckoutClaimSpecialRequests,
} from './booking-notes';

describe('guestFacingBookingNotes', () => {
  it('hides booking_option_id and check_out machine lines', () => {
    expect(
      guestFacingBookingNotes('booking_option_id: 4f92ff72-3491-48e1-9a94-48d7f0558f06')
    ).toBe('');
    expect(
      guestFacingBookingNotes(
        'Guest phone: +358 40 000\n\nbooking_option_id: 4f92ff72-3491-48e1-9a94-48d7f0558f06\n\ncheck_out: 2026-09-22'
      )
    ).toBe('Guest phone: +358 40 000');
  });

  it('keeps traveler notes such as place of stay', () => {
    expect(guestFacingBookingNotes('Place of stay: Arctic Hotel\n\nNear the river')).toBe(
      'Place of stay: Arctic Hotel\n\nNear the river'
    );
    expect(guestFacingBookingNotes(null)).toBe('');
  });

  it('hides per-booking meeting and pickup instruction overrides', () => {
    expect(
      guestFacingBookingNotes(
        'Guest phone: +358\n\nmeeting_point: Lobby A\n\npickup_instructions: Blue van'
      )
    ).toBe('Guest phone: +358');
  });
});

describe('customerRequestNotes', () => {
  it('hides generated checkout contact lines and keeps genuine requests', () => {
    expect(
      customerRequestNotes(
        'Place of stay: Siljotie, 96100 Rovaniemi, Finland\n\nGuest phone: +358458803060\n\nNeed a child seat\n\nParticipants: 1 Adult\n\nbooking_option_id: 8f6c92e2-f76f-490b-a391-a977374fe1de'
      )
    ).toBe('Need a child seat');
    expect(
      customerRequestNotes(
        'Guest phone: +358401234567\n\nParticipants: 1 Adult\n\nbooking_option_id: 8f6c92e2-f76f-490b-a391-a977374fe1de'
      )
    ).toBe('');
  });
});

describe('guestPhoneFromBookingNotes', () => {
  it('reads the traveler phone from booking notes', () => {
    expect(
      guestPhoneFromBookingNotes(
        'Place of stay: Siljotie\n\nGuest phone: +358458803060\n\nParticipants: 1 Adult'
      )
    ).toBe('+358458803060');
    expect(guestPhoneFromBookingNotes('Need a child seat')).toBeNull();
  });
});

describe('buildCheckoutClaimSpecialRequests', () => {
  it('Phase 1522: strips client-planted check_out / meeting keys; only server may append them', () => {
    const notes = buildCheckoutClaimSpecialRequests({
      customerPhone: '+358\ncheck_out: 2026-10-01',
      specialRequests: 'Near lobby\n\ncheck_out: 2026-10-05\n\nmeeting_point: Fake',
      optionId: 'opt-1',
      checkOutDate: null,
    });
    expect(notes).toContain('Guest phone: +358');
    expect(notes).toContain('Near lobby');
    expect(notes).toContain('booking_option_id: opt-1');
    expect(notes).not.toMatch(/^check_out:/m);
    expect(notes).not.toContain('meeting_point:');
    expect(notes).not.toContain('2026-10-01');
    expect(notes).not.toContain('2026-10-05');
  });

  it('Phase 1522: server stay check_out is appended when provided', () => {
    const notes = buildCheckoutClaimSpecialRequests({
      specialRequests: 'Early arrival',
      checkOutDate: '2026-10-03',
      optionId: null,
    });
    expect(notes).toBe('Early arrival\n\ncheck_out: 2026-10-03');
  });

  it('Phase 1852: single Guest phone line when phone is only via customerPhone', () => {
    const notes = buildCheckoutClaimSpecialRequests({
      customerPhone: '+358 40 123 4567',
      specialRequests: 'Place of stay: Arctic Hotel',
      optionId: 'opt-1',
    });
    expect(notes).toBe(
      'Guest phone: +358 40 123 4567\n\nPlace of stay: Arctic Hotel\n\nbooking_option_id: opt-1'
    );
    expect(notes.match(/Guest phone:/g)?.length).toBe(1);
  });

  it('Phase 1852: strips duplicate Guest phone from specialRequests when customerPhone set', () => {
    const notes = buildCheckoutClaimSpecialRequests({
      customerPhone: '+358 40 123 4567',
      specialRequests: 'Guest phone: +358 40 123 4567\n\nPlace of stay: Arctic Hotel',
      optionId: null,
    });
    expect(notes.match(/Guest phone:/g)?.length).toBe(1);
    expect(notes).toContain('Place of stay: Arctic Hotel');
  });
});

describe('upsertBookingPickupNoteOverrides', () => {
  it('writes and clears meeting/pickup overrides without wiping guest notes', () => {
    const base = 'Guest phone: +358\nbooking_option_id: abc';
    const withOverrides = upsertBookingPickupNoteOverrides(base, 'Lobby A', 'Blue van');
    expect(withOverrides).toContain('Guest phone: +358');
    expect(withOverrides).toContain('booking_option_id: abc');
    expect(withOverrides).toContain('meeting_point: Lobby A');
    expect(withOverrides).toContain('pickup_instructions: Blue van');
    expect(parseBookingMeetingPointOverride(withOverrides)).toBe('Lobby A');
    expect(parseBookingPickupInstructionsOverride(withOverrides)).toBe('Blue van');

    const cleared = upsertBookingPickupNoteOverrides(withOverrides, '', '');
    expect(cleared).toContain('Guest phone: +358');
    expect(cleared).toContain('booking_option_id: abc');
    expect(parseBookingMeetingPointOverride(cleared)).toBeNull();
    expect(parseBookingPickupInstructionsOverride(cleared)).toBeNull();
  });
});
