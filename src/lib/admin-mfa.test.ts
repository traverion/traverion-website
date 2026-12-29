import { describe, expect, it } from 'vitest';
import { adminMfaChallengeSatisfied, adminMfaEnforcementRequired, jwtAssuranceLevel } from './admin-mfa';

function tokenWithAal(aal: string): string {
  const payload = Buffer.from(JSON.stringify({ aal }), 'utf8').toString('base64url');
  return `header.${payload}.sig`;
}

describe('admin MFA enforcement readiness', () => {
  it('keeps enforcement off unless explicitly required', () => {
    expect(adminMfaEnforcementRequired(undefined)).toBe(false);
    expect(adminMfaEnforcementRequired('')).toBe(false);
    expect(adminMfaEnforcementRequired('optional')).toBe(false);
    expect(adminMfaEnforcementRequired('required')).toBe(true);
  });

  it('reads the session assurance level and fails closed when enforcement is on', () => {
    expect(jwtAssuranceLevel(tokenWithAal('aal1'))).toBe('aal1');
    expect(jwtAssuranceLevel(tokenWithAal('aal2'))).toBe('aal2');
    expect(adminMfaChallengeSatisfied({ enforcement: null, aal: 'aal1' })).toBe(true);
    expect(adminMfaChallengeSatisfied({ enforcement: 'required', aal: 'aal1' })).toBe(false);
    expect(adminMfaChallengeSatisfied({ enforcement: 'required', aal: 'aal2' })).toBe(true);
    expect(adminMfaChallengeSatisfied({ enforcement: 'required', aal: null })).toBe(false);
  });
});
