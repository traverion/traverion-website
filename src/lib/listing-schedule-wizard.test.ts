import { describe, expect, it } from 'vitest';
import type { ListingBookingOption, ListingOptionSchedule } from '../types/listingExtras';
import { blankOptionSchedule, hydrateScheduleCapacityFromOption } from './listing-option-schedules';
import {
  canContinueTourScheduleScene,
  scheduleCapacityIssues,
  scheduleDetailsIssues,
  scheduleOperatingIssues,
} from './listing-schedule-wizard';
import { normalizeListingBookingOption } from '../types/listingExtras';

function option(partial: Partial<ListingBookingOption> = {}): ListingBookingOption {
  return normalizeListingBookingOption(
    {
      id: 'opt-1',
      name: 'Harbor walk',
      priceUsd: 0,
      startTime: '',
      duration: '2 hours',
      pickupPlace: 'Harbor gate',
      minPersons: 1,
      maxPersons: 12,
      maxSpotsPerSlot: 12,
      optionInfo: 'Meet at the harbor',
      weekdays: [true, true, true, true, true, false, false],
      availabilityDateFrom: '',
      availabilityDateTo: '',
      pricingMode: 'uniform',
      chargeModel: 'per_person',
      startMode: 'fixed',
      schedules: [],
      ...partial,
    },
    'opt-1'
  );
}

function schedule(partial: Partial<ListingOptionSchedule> = {}): ListingOptionSchedule {
  return {
    ...blankOptionSchedule('sch-1'),
    name: 'Winter evenings',
    availabilityDateFrom: '2026-12-01',
    weekdays: [true, true, true, true, true, false, false],
    startTime: '18:00',
    weekdayStartTimes: [['18:00'], ['18:00'], ['18:00'], ['18:00'], ['18:00'], [], []],
    minPersons: 1,
    maxPersons: 8,
    maxSpotsPerSlot: 16,
    priceUsd: 40,
    ...partial,
  };
}

describe('schedule wizard screens', () => {
  it('keeps schedule details separate from operating days', () => {
    const draft = schedule({ name: '', availabilityDateFrom: '' });
    expect(scheduleDetailsIssues(draft).length).toBeGreaterThan(0);
    expect(
      canContinueTourScheduleScene({
        sceneIndex: 0,
        schedule: draft,
        option: option(),
        whenPart: 0,
      })
    ).toBe(false);
    expect(
      canContinueTourScheduleScene({
        sceneIndex: 0,
        schedule: schedule(),
        option: option(),
        whenPart: 0,
      })
    ).toBe(true);
  });

  it('requires operating days and departure times on the second When screen', () => {
    const closed = schedule({
      weekdays: [false, false, false, false, false, false, false],
      startTime: '',
      weekdayStartTimes: [[], [], [], [], [], [], []],
    });
    expect(scheduleOperatingIssues(closed, { startMode: 'fixed' }).length).toBeGreaterThan(0);
    expect(
      canContinueTourScheduleScene({
        sceneIndex: 0,
        schedule: closed,
        option: option(),
        whenPart: 1,
      })
    ).toBe(false);
    expect(
      canContinueTourScheduleScene({
        sceneIndex: 0,
        schedule: schedule(),
        option: option({ startMode: 'flexible' }),
        whenPart: 1,
      })
    ).toBe(true);
  });

  it('requires min, max, and departure capacity on the schedule', () => {
    expect(scheduleCapacityIssues(schedule({ maxPersons: 0, maxSpotsPerSlot: 0 })).length).toBeGreaterThan(0);
    expect(scheduleCapacityIssues(schedule({ minPersons: 4, maxPersons: 2, maxSpotsPerSlot: 16 }))).toEqual(
      expect.arrayContaining(['Maximum guests per booking must be at least the minimum.'])
    );
    expect(scheduleCapacityIssues(schedule({ maxPersons: 8, maxSpotsPerSlot: 6 })).some((m) => /seats per departure/i.test(m))).toBe(
      true
    );
    expect(scheduleCapacityIssues(schedule())).toEqual([]);
  });

  it('hydrates missing schedule capacity from legacy option fields', () => {
    const hydrated = hydrateScheduleCapacityFromOption(
      schedule({ minPersons: 1, maxPersons: 0, maxSpotsPerSlot: 0 }),
      option({ minPersons: 2, maxPersons: 6, maxSpotsPerSlot: 12 })
    );
    expect(hydrated.maxPersons).toBe(6);
    expect(hydrated.maxSpotsPerSlot).toBe(12);
  });
});
