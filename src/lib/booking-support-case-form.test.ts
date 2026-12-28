import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SUPPORT_CASE_DESCRIPTION_MAX,
  SUPPORT_CASE_DESCRIPTION_MIN,
  SUPPORT_CASE_EVIDENCE_MAX,
  SUPPORT_CASE_NO_SHOW_GRACE_MINUTES,
  supportCaseApplicableServiceClock,
  supportCaseDescriptionMoreRequired,
  supportCaseDescriptionValid,
  supportCaseReasonEligible,
  supportCaseSubmitBlockReason,
  supportCaseTrimmedLength,
} from './booking-support-case-form';
import { wallTimeInZoneToUtcMs } from './tour-departure-cutoff';

const DATE = '2026-12-28';
const TZ = 'Europe/Helsinki';

function tourBooking(overrides: Record<string, unknown> = {}) {
  return {
    booking_date: DATE,
    start_time: '18:00:00',
    pickup_time: null,
    purchase_snapshot: {
      listingTitle: 'Harbor walk',
      capturedAt: '2026-12-01T00:00:00.000Z',
      startTimeHm: '18:00',
      departureTimezone: TZ,
    },
    ...overrides,
  };
}

describe('support case description validation', () => {
  it('matches backend trim + 20 character minimum', () => {
    expect(SUPPORT_CASE_DESCRIPTION_MIN).toBe(20);
    expect(SUPPORT_CASE_DESCRIPTION_MAX).toBe(4000);
    expect(supportCaseTrimmedLength('   short   ')).toBe(5);
    expect(supportCaseDescriptionValid('   short   ')).toBe(false);
    expect(supportCaseDescriptionMoreRequired('')).toBe(20);
    expect(supportCaseDescriptionMoreRequired('1234567890123456789')).toBe(1);
    expect(supportCaseDescriptionValid('12345678901234567890')).toBe(true);
    expect(supportCaseDescriptionMoreRequired('  12345678901234567890  ')).toBe(0);
  });

  it('keeps supporting details optional and capped at 4000 after trim', () => {
    expect(SUPPORT_CASE_EVIDENCE_MAX).toBe(4000);
    expect(
      supportCaseSubmitBlockReason({
        description: 'The operator never arrived at the harbor gate.',
        evidence: '',
        reason: 'pickup_meeting',
        booking: tourBooking(),
        nowMs: Date.UTC(2026, 11, 20),
      })
    ).toBeNull();
  });
});

describe('support case time-gated reasons', () => {
  const startMs = wallTimeInZoneToUtcMs(DATE, '18:00', TZ)!;
  const pickupMs = wallTimeInZoneToUtcMs(DATE, '17:30', TZ)!;
  const graceMs = SUPPORT_CASE_NO_SHOW_GRACE_MINUTES * 60 * 1000;

  it('blocks operator no-show before departure plus grace', () => {
    const booking = tourBooking();
    expect(supportCaseReasonEligible('operator_no_show', booking, startMs + graceMs - 1)).toBe(false);
    expect(supportCaseReasonEligible('operator_no_show', booking, startMs + graceMs)).toBe(true);
  });

  it('uses recorded pickup time when present', () => {
    const booking = tourBooking({ pickup_time: '17:30:00' });
    expect(supportCaseApplicableServiceClock(booking)).toEqual({
      instantMs: pickupMs,
      kind: 'pickup',
    });
    expect(supportCaseReasonEligible('operator_no_show', booking, pickupMs + graceMs - 1)).toBe(
      false
    );
    expect(supportCaseReasonEligible('operator_no_show', booking, pickupMs + graceMs)).toBe(true);
  });

  it('keeps pre-departure support reasons available', () => {
    const booking = tourBooking();
    const before = startMs - 60 * 60 * 1000;
    for (const reason of [
      'operator_unresponsive',
      'refund_problem',
      'pickup_meeting',
      'not_as_described',
      'safety',
      'other',
    ]) {
      expect(supportCaseReasonEligible(reason, booking, before)).toBe(true);
    }
    expect(supportCaseReasonEligible('not_provided', booking, before)).toBe(false);
  });

  it('explains why submit stays disabled', () => {
    expect(
      supportCaseSubmitBlockReason({
        description: 'too short',
        evidence: '',
        reason: 'other',
        booking: tourBooking(),
      })
    ).toBe('11 more characters required in the description.');
    expect(
      supportCaseSubmitBlockReason({
        description: 'The operator never arrived at the harbor gate.',
        evidence: '',
        reason: 'operator_no_show',
        booking: tourBooking(),
        nowMs: startMs,
      })
    ).toMatch(/15-minute wait/);
  });
});

describe('support case form source', () => {
  const panel = readFileSync(
    resolve(__dirname, '../components/BookingSupportCasePanel.tsx'),
    'utf8'
  );
  const mig = readFileSync(
    resolve(__dirname, '../../supabase/migrations/20261228290000_support_case_no_show_eligibility.sql'),
    'utf8'
  );

  it('shows min, max, live counters, and disabled-submit copy', () => {
    expect(panel).toContain('At least {SUPPORT_CASE_DESCRIPTION_MIN} characters');
    expect(panel).toContain('more character');
    expect(panel).toContain('SUPPORT_CASE_DESCRIPTION_MAX');
    expect(panel).toContain('SUPPORT_CASE_EVIDENCE_MAX');
    expect(panel).toContain('submitBlockReason');
    expect(panel).toContain('setDescription');
  });

  it('enforces no-show eligibility in the open RPC without changing hold policy', () => {
    expect(mig).toContain('operator_no_show');
    expect(mig).toContain('not_provided');
    expect(mig).toContain("interval '15 minutes'");
    expect(mig).toContain('customer_support_case');
    expect(mig).toContain("interval '48 hours'");
    expect(mig).toContain('hold_is_internal_only');
  });
});
