import { describe, expect, it } from 'vitest';
import { capacityCopyAdvisories, durationConsistencyAdvisories } from './listing-content-advisories';

describe('listing content advisories', () => {
  it('warns when a description range does not match the fixed duration travelers see', () => {
    const messages = durationConsistencyAdvisories({
      listingDuration: '5 hours',
      optionDuration: '5 hours',
      description: 'The tour can last anywhere from 2 to 10 hours, depending on the sky.',
    });
    expect(messages.some((line) => /2–10 hours/.test(line))).toBe(true);
  });

  it('warns when listing and option durations differ', () => {
    const messages = durationConsistencyAdvisories({
      listingDuration: '5 hours',
      optionDuration: '3 hours',
      description: 'A short evening drive.',
    });
    expect(messages.some((line) => /different/.test(line))).toBe(true);
  });

  it('stays quiet when the description does not state a different length', () => {
    expect(
      durationConsistencyAdvisories({
        listingDuration: '5 hours',
        optionDuration: '5 hours',
        description: 'Hotel pickup and a guide are included.',
      })
    ).toEqual([]);
  });

  it('warns when option copy states a guest limit that matches neither booking size nor departure capacity', () => {
    const messages = capacityCopyAdvisories({
      optionInfo: 'Join us for max guests of 8 people hunting the lights.',
      maxPersons: 16,
      maxSpotsPerSlot: 16,
    });
    expect(messages).toHaveLength(1);
  });

  it('accepts copy that matches the configured capacity', () => {
    expect(
      capacityCopyAdvisories({
        optionInfo: 'Small group of up to 16 guests.',
        maxPersons: 8,
        maxSpotsPerSlot: 16,
      })
    ).toEqual([]);
  });
});
