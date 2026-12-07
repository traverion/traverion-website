import { describe, expect, it } from 'vitest';
import {
  PARTNER_PORTAL_ACCESS_FALSE_STREAK_TO_BLOCK,
  PARTNER_PORTAL_ACCESS_MIN_ATTEMPT_TO_BLOCK,
  partnerPortalAccessFalseShouldBlock,
  partnerPortalBlockedShouldSignOut,
} from './partnerPortalGate';

describe('partnerPortalGate', () => {
  it('does not block on a single cold false read', () => {
    expect(partnerPortalAccessFalseShouldBlock({ falseStreak: 1, attempt: 0 })).toBe(false);
    expect(
      partnerPortalAccessFalseShouldBlock({
        falseStreak: PARTNER_PORTAL_ACCESS_FALSE_STREAK_TO_BLOCK - 1,
        attempt: PARTNER_PORTAL_ACCESS_MIN_ATTEMPT_TO_BLOCK,
      })
    ).toBe(false);
  });

  it('blocks on the second consecutive false read', () => {
    expect(
      partnerPortalAccessFalseShouldBlock({
        falseStreak: PARTNER_PORTAL_ACCESS_FALSE_STREAK_TO_BLOCK,
        attempt: PARTNER_PORTAL_ACCESS_MIN_ATTEMPT_TO_BLOCK,
      })
    ).toBe(true);
  });

  it('Phase 1857: partner signup metadata must not auto-sign-out on gate block', () => {
    expect(partnerPortalBlockedShouldSignOut({ hasPartnerSignupMetadata: true })).toBe(false);
    expect(partnerPortalBlockedShouldSignOut({ hasPartnerSignupMetadata: false })).toBe(true);
  });
});
