import { describe, expect, it } from 'vitest';
import type { ListingBookingOption, ListingOptionSchedule } from '../types/listingExtras';
import { normalizeListingBookingOption } from '../types/listingExtras';
import { blankOptionSchedule } from './listing-option-schedules';
import { scheduleBlockedExplanation, tourOptionCardModel } from './listing-option-card';

const fmt = (n: number) => `€${n}`;

function option(partial: Partial<ListingBookingOption> = {}): ListingBookingOption {
  return normalizeListingBookingOption(
    {
      id: 'opt-1',
      name: '',
      priceUsd: 0,
      startTime: '',
      duration: '',
      pickupPlace: '',
      minPersons: 1,
      maxPersons: 8,
      maxSpotsPerSlot: 8,
      optionInfo: '',
      weekdays: [true, true, true, true, true, false, false],
      availabilityDateFrom: '',
      availabilityDateTo: '',
      pricingMode: 'uniform',
      ...partial,
    },
    'opt-1'
  );
}

const configured = {
  name: 'Hotel pickup',
  duration: '6 hours',
  optionInfo: 'Pickup included',
  pickupPlace: 'Rovaniemi city hotels',
  pickupPlaceId: 'place-rovaniemi',
  pickupCenterLat: 66.5,
  pickupCenterLng: 25.7,
  pickupRadiusKm: 15,
  fulfillment: 'pickup' as const,
  travelerStartInstructions: 'Wait outside the hotel lobby 10 minutes early.',
  transportMode: 'minivan' as const,
  chargeModel: 'per_person' as const,
  startMode: 'fixed' as const,
};

function readySchedule(): ListingOptionSchedule {
  return {
    ...blankOptionSchedule('sch-1'),
    name: 'Winter',
    availabilityDateFrom: '2099-01-01',
    availabilityDateTo: '2099-03-01',
    weekdays: [true, true, true, true, true, true, true],
    startTime: '20:00',
    priceUsd: 149,
    minPersons: 1,
    maxPersons: 8,
    maxSpotsPerSlot: 8,
    status: 'ready',
  };
}

describe('tourOptionCardModel', () => {
  it('shows Continue setup at Setup when name / duration are missing', () => {
    const model = tourOptionCardModel(option({ name: 'Bus', schedules: [] }), fmt);
    expect(model.cta.kind).toBe('continue_setup');
    expect(model.cta.kind === 'continue_setup' && model.cta.sceneIndex).toBe(0);
    expect(model.rows.map((r) => r.id)).toEqual(['duration', 'meeting', 'pricing', 'availability']);
    expect(model.missingSummary).toContain('duration');
  });

  it('shows Continue setup at Meeting when setup is done but meeting is missing', () => {
    const model = tourOptionCardModel(
      option({ ...configured, pickupPlace: '', fulfillment: undefined, schedules: [] }),
      fmt
    );
    expect(model.cta.kind).toBe('continue_setup');
    expect(model.cta.kind === 'continue_setup' && model.cta.sceneIndex).toBe(1);
    expect(model.rows.find((r) => r.id === 'duration')?.ok).toBe(true);
    expect(model.rows.find((r) => r.id === 'meeting')?.ok).toBe(false);
  });

  it('shows Continue setup at Pricing when charge model is missing', () => {
    const model = tourOptionCardModel(
      option({
        ...configured,
        chargeModel: undefined,
        schedules: [],
      }),
      fmt
    );
    expect(model.cta.kind).toBe('continue_setup');
    expect(model.cta.kind === 'continue_setup' && model.cta.sceneIndex).toBe(0);
  });

  it('shows Add schedule when setup + meeting + pricing are complete but there is no schedule', () => {
    const model = tourOptionCardModel(option({ ...configured, schedules: [] }), fmt);
    expect(model.cta.kind).toBe('add_schedule');
    expect(model.cta.kind === 'add_schedule' && model.cta.sceneIndex).toBe(2);
    expect(model.statusLabel).toBe('Schedule required');
    expect(model.rows.find((r) => r.id === 'meeting')?.ok).toBe(true);
    expect(model.rows.find((r) => r.id === 'availability')?.text).toMatch(/None yet/);
    // Charge model is set; amounts live on schedules — only Availability is incomplete.
    expect(model.rows.find((r) => r.id === 'pricing')?.ok).toBe(true);
    expect(model.missingSummary).toBe('Missing: schedule');
  });

  it('shows Finish schedule when only a draft schedule exists', () => {
    const draft = { ...readySchedule(), status: 'draft' as const };
    const model = tourOptionCardModel(option({ ...configured, schedules: [draft] }), fmt);
    expect(model.cta.kind).toBe('finish_schedule');
    expect(model.cta.kind === 'finish_schedule' && model.cta.sceneIndex).toBe(2);
    expect(model.cta.kind === 'finish_schedule' && model.cta.scheduleId).toBe('sch-1');
    expect(model.draftSchedules).toBe(1);
  });

  it('offers Schedules when a ready schedule exists', () => {
    const model = tourOptionCardModel(option({ ...configured, schedules: [readySchedule()] }), fmt);
    expect(model.cta.kind).toBe('manage_schedules');
    expect(model.cta.kind === 'manage_schedules' && model.cta.label).toBe('Schedules');
    expect(model.cta.kind === 'manage_schedules' && model.cta.sceneIndex).toBe(2);
    expect(model.statusLabel).toBe('Configured');
    expect(model.rows.every((r) => r.ok)).toBe(true);
    expect(model.missingSummary).toBeNull();
    expect(model.rows.find((r) => r.id === 'pricing')?.text).toBe('From €149 / person');
  });

  it('formats whole-group pricing without a From prefix when prices match', () => {
    const schedule = { ...readySchedule(), priceUsd: 748 };
    const model = tourOptionCardModel(
      option({ ...configured, chargeModel: 'flat_group', schedules: [schedule] }),
      fmt
    );
    expect(model.rows.find((r) => r.id === 'pricing')?.text).toBe('€748 / group');
  });
});

describe('scheduleBlockedExplanation', () => {
  it('explains why schedules are blocked and includes each prerequisite', () => {
    expect(scheduleBlockedExplanation([])).toBeNull();
    const text = scheduleBlockedExplanation(['Choose pricing in Setup before adding a schedule.']) ?? '';
    expect(text).toContain('Finish Setup first');
    expect(text).toContain('Choose pricing in Setup');
  });
});
