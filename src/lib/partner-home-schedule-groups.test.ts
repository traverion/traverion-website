import { describe, expect, it } from 'vitest';
import { groupPartnerHomeScheduleEvents, partnerHomeParticipantBreakdown, partnerHomeParticipantLabel } from './partner-home-schedule-groups';
import type { PartnerHomeScheduleEvent } from './partner-home-schedule';

function event(id: string, guests: number): PartnerHomeScheduleEvent {
  return {
    key: `${id}:tour:2026-12-29`,
    booking: {
      id,
      listing_id: 'listing-1',
      booking_option_id: 'opt-1',
      booking_date: '2026-12-29',
      start_time: '18:30',
      guests,
      status: 'confirmed',
      payment_status: 'paid',
    },
    ymd: '2026-12-29',
    kind: 'tour',
    timeHm: '18:30',
    collectionOverdue: false,
  };
}

describe('Partner Home schedule grouping', () => {
  it('groups bookings that share the same departure', () => {
    const groups = groupPartnerHomeScheduleEvents([event('a', 2), event('b', 3)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.bookings).toHaveLength(2);
  });

  it('keeps different times and options on the same day as separate departures', () => {
    const later = event('c', 1);
    later.booking = { ...later.booking, start_time: '21:00' };
    later.timeHm = '21:00';
    const otherOption = event('d', 2);
    otherOption.booking = { ...otherOption.booking, booking_option_id: 'opt-2' };
    const groups = groupPartnerHomeScheduleEvents([event('a', 2), later, otherOption]);
    expect(groups).toHaveLength(3);
  });

  it('keeps same-time departures on different schedules separate', () => {
    const morning = event('a', 2);
    morning.booking = {
      ...morning.booking,
      purchase_snapshot: {
        listingTitle: 'Northern Lights',
        capturedAt: '2026-12-01T00:00:00Z',
        optionId: 'opt-1',
        scheduleId: 'sch-a',
        startTimeHm: '18:30',
      },
    };
    const eveningSchedule = event('b', 1);
    eveningSchedule.booking = {
      ...eveningSchedule.booking,
      purchase_snapshot: {
        listingTitle: 'Northern Lights',
        capturedAt: '2026-12-01T00:00:00Z',
        optionId: 'opt-1',
        scheduleId: 'sch-b',
        startTimeHm: '18:30',
      },
    };
    const groups = groupPartnerHomeScheduleEvents([morning, eveningSchedule]);
    expect(groups).toHaveLength(2);
  });

  it('keeps participant totals separate from booking counts', () => {
    const breakdown = partnerHomeParticipantBreakdown([
      { guests: 2, guest_breakdown: [{ kind: 'adult', quantity: 2 }] },
      { guests: 3, guest_breakdown: [{ kind: 'adult', quantity: 2 }, { kind: 'child', quantity: 1 }] },
    ]);
    expect(breakdown).toEqual({ total: 5, adults: 4, children: 1 });
    expect(partnerHomeParticipantLabel(breakdown)).toBe('5 participants · 4 adults, 1 child');
  });
});
