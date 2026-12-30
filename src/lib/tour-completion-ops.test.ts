import { describe, expect, it } from 'vitest';
import {
  parseTourDurationHours,
  pendingEligibilityReason,
  tourExpectedCompletionIso,
} from './tour-completion-ops';

describe('tour completion ops', () => {
  it('parses purchased duration without inventing a clock', () => {
    expect(parseTourDurationHours('4 hours')).toBe(4);
    expect(parseTourDurationHours('90 min')).toBe(1.5);
    expect(parseTourDurationHours('about half a day')).toBeNull();
  });

  it('computes expected completion from start plus duration', () => {
    expect(
      tourExpectedCompletionIso({
        bookingDate: '2026-12-30',
        startTimeHm: '10:00',
        duration: '2 hours',
        timeZone: 'UTC',
      })
    ).toBe('2026-12-30T12:00:00.000Z');
    expect(
      tourExpectedCompletionIso({
        bookingDate: '2026-12-30',
        startTimeHm: '10:00',
        duration: null,
        timeZone: 'UTC',
      })
    ).toBeNull();
  });

  it('shows the 48-hour hold end only after attestation clocks exist', () => {
    expect(
      pendingEligibilityReason({
        status: 'pending',
        isTour: true,
        fulfillmentStatus: 'completed',
        serviceCompletedAt: '2026-12-30T12:00:00.000Z',
        eligibleAt: '2027-01-01T12:00:00.000Z',
        nowIso: '2026-12-31T00:00:00.000Z',
      })
    ).toContain('48-hour hold ends');
  });
});
