import { describe, expect, it } from 'vitest';
import {
  applyChargeModelChangeToOption,
  duplicateOptionForAlternateChargeModel,
  chargeModelChangeConfirmCopy,
  normalizeScheduleToOptionChargeModel,
  optionChargeModel,
  resetScheduleForChargeModelChange,
  scheduleChargeModelConflict,
} from './listing-option-charge-model';
import { scheduleIsBookable } from './listing-option-schedules';
import { scheduleListStatus, scheduleListStatusLabel } from './listing-schedule-list';
import type { ListingBookingOption, ListingOptionSchedule } from '../types/listingExtras';

function option(partial: Partial<ListingBookingOption> = {}): ListingBookingOption {
  return {
    id: 'opt-1',
    name: 'Northern Lights',
    duration: '3 hours',
    priceUsd: 149,
    maxPersons: 8,
    maxSpotsPerSlot: 16,
    minPersons: 1,
    startTime: '20:00',
    weekdays: [true, true, true, true, true, true, true],
    pickupPlace: 'Town square',
    optionInfo: 'Small group',
    travelerStartInstructions: '',
    ...partial,
  };
}

function schedule(partial: Partial<ListingOptionSchedule> = {}): ListingOptionSchedule {
  return {
    id: 'sch-1',
    name: 'Winter Season',
    status: 'ready',
    availabilityDateFrom: '2026-11-01',
    availabilityDateTo: '2027-03-31',
    weekdays: [true, true, true, true, true, true, true],
    startTime: '20:00',
    priceUsd: 149,
    pricingMode: 'uniform',
    minPersons: 1,
    maxPersons: 8,
    maxSpotsPerSlot: 16,
    ...partial,
  };
}

describe('optionChargeModel', () => {
  it('reads explicit chargeModel', () => {
    expect(optionChargeModel(option({ chargeModel: 'per_person' }))).toBe('per_person');
    expect(optionChargeModel(option({ chargeModel: 'flat_group' }))).toBe('flat_group');
  });

  it('falls back to legacy privatePricing', () => {
    expect(
      optionChargeModel(option({ isPrivate: true, privatePricing: 'flat_group', chargeModel: undefined }))
    ).toBe('flat_group');
  });
});

describe('normalizeScheduleToOptionChargeModel', () => {
  it('strips group fields on a per-person option', () => {
    const next = normalizeScheduleToOptionChargeModel(
      schedule({
        isPrivate: true,
        privatePricing: 'flat_group',
        privateGroupPriceUsd: 499,
      }),
      option({ chargeModel: 'per_person' })
    );
    expect(next.isPrivate).toBe(false);
    expect(next.privatePricing).toBeUndefined();
    expect(next.privateGroupPriceUsd).toBeUndefined();
  });

  it('forces flat group pricing fields on a per-group option', () => {
    const next = normalizeScheduleToOptionChargeModel(
      schedule({ priceUsd: 499, pricingMode: 'age_dependent' }),
      option({ chargeModel: 'flat_group' })
    );
    expect(next.pricingMode).toBe('uniform');
    expect(next.privatePricing).toBe('flat_group');
    expect(next.isPrivate).toBe(true);
    expect(next.privateGroupPriceUsd).toBe(499);
  });
});

describe('scheduleChargeModelConflict', () => {
  it('blocks flat-group schedules under per-person options', () => {
    expect(
      scheduleChargeModelConflict(
        schedule({ privatePricing: 'flat_group' }),
        option({ chargeModel: 'per_person' })
      )
    ).toMatch(/per person/i);
  });

  it('blocks age categories under per-group options', () => {
    expect(
      scheduleChargeModelConflict(
        schedule({ pricingMode: 'age_dependent' }),
        option({ chargeModel: 'flat_group' })
      )
    ).toMatch(/per group/i);
  });

  it('requires a charge model before saving', () => {
    expect(scheduleChargeModelConflict(schedule(), option({ chargeModel: undefined }))).toMatch(
      /per person or per group/i
    );
  });

  it('stores the flexible-hours sentinel on saved schedules', () => {
    const next = normalizeScheduleToOptionChargeModel(
      schedule({ startTime: '' }),
      option({ chargeModel: 'per_person', startMode: 'flexible' })
    );
    expect(next.startTime).toBe('00:00');
  });
});

describe('charge model change', () => {
  it('describes both directions and the affected schedule count', () => {
    expect(
      chargeModelChangeConfirmCopy({ from: 'per_person', to: 'flat_group', scheduleCount: 3 }).description
    ).toContain('Changing from per-person to per-group pricing will reset pricing and capacity settings across your 3 existing schedules.');
    expect(
      chargeModelChangeConfirmCopy({ from: 'flat_group', to: 'per_person', scheduleCount: 1 }).description
    ).toContain('1 existing schedule');
  });

  it('preserves dates and times while resetting prices and capacity', () => {
    const next = resetScheduleForChargeModelChange(
      schedule({
        priceUsd: 149,
        minPersons: 1,
        maxPersons: 8,
        maxSpotsPerSlot: 16,
        weekdayStartTimes: [['20:00'], ['20:00'], ['20:00'], ['20:00'], ['20:00'], [], []],
      }),
      'flat_group'
    );
    expect(next.id).toBe('sch-1');
    expect(next.name).toBe('Winter Season');
    expect(next.availabilityDateFrom).toBe('2026-11-01');
    expect(next.startTime).toBe('20:00');
    expect(next.weekdayStartTimes?.[0]).toEqual(['20:00']);
    expect(next.priceUsd).toBe(0);
    expect(next.maxPersons).toBe(0);
    expect(next.maxSpotsPerSlot).toBe(0);
    expect(next.needsConfiguration).toBe(true);
    expect(next.status).toBe('draft');
    expect(scheduleIsBookable(next)).toBe(false);
    expect(scheduleListStatusLabel(scheduleListStatus(next, 'fixed'))).toBe('Needs configuration');
  });

  it('applies the new model to the option and every schedule', () => {
    const next = applyChargeModelChangeToOption(
      option({ chargeModel: 'per_person', schedules: [schedule()] }),
      'flat_group'
    );
    expect(next.chargeModel).toBe('flat_group');
    expect(next.schedules?.[0]?.needsConfiguration).toBe(true);
    expect(next.schedules?.[0]?.availabilityDateFrom).toBe('2026-11-01');
  });

  it('duplicates a blocked option onto the new model without sellable inventory', () => {
    const original = option({
      chargeModel: 'flat_group',
      schedules: [schedule({ id: 'sch-group', status: 'ready', priceUsd: 899, maxPersons: 8, maxSpotsPerSlot: 16, maxGroupsPerSlot: 2 })],
    });
    const copy = duplicateOptionForAlternateChargeModel(original, 'opt-copy', 'per_person');
    expect(copy.id).toBe('opt-copy');
    expect(copy.chargeModel).toBe('per_person');
    expect(copy.schedules?.[0]?.id).not.toBe('sch-group');
    expect(copy.schedules?.[0]?.needsConfiguration).toBe(true);
    expect(copy.schedules?.[0]?.availabilityDateFrom).toBe('2026-11-01');
    expect(scheduleIsBookable(copy.schedules![0]!)).toBe(false);
    expect(original.schedules?.[0]?.status).toBe('ready');
    expect(original.chargeModel).toBe('flat_group');
  });
});
