import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyPartnerAuthError, storedSessionPhase } from './partnerSession';

const root = resolve(__dirname, '../..');

describe('partner session resolution', () => {
  const user = { id: 'supplier-1' };
  const now = Date.parse('2026-12-16T00:00:00.000Z');

  it('treats a missing token as signed out and a future token as ready', () => {
    expect(storedSessionPhase(null, now)).toBe('none');
    expect(storedSessionPhase({ access_token: 'a', user }, now)).toBe('unusable');
    expect(
      storedSessionPhase(
        { access_token: 'a', refresh_token: 'r', expires_at: Math.floor(now / 1000) + 3600, user },
        now
      )
    ).toBe('current');
  });

  it('keeps an expired access token refreshable when a refresh token is stored', () => {
    expect(
      storedSessionPhase(
        { access_token: 'a', refresh_token: 'r', expires_at: Math.floor(now / 1000) - 10, user },
        now
      )
    ).toBe('refreshable');
  });

  it('separates a revoked refresh from a timeout', () => {
    expect(classifyPartnerAuthError({ status: 400, message: 'Invalid Refresh Token: Already Used' })).toBe(
      'invalid_session'
    );
    expect(classifyPartnerAuthError(new DOMException('Supabase request timed out after 12000ms', 'AbortError'))).toBe(
      'transient'
    );
    expect(classifyPartnerAuthError(new TypeError('Failed to fetch'))).toBe('transient');
    expect(classifyPartnerAuthError({ status: 503, message: 'upstream connect error' })).toBe('transient');
  });

  it('does not paint the workspace or wipe a session before auth resolves', () => {
    const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
    const auth = readFileSync(resolve(root, 'src/contexts/SupplierAuthContext.tsx'), 'utf8');
    const layout = readFileSync(resolve(root, 'src/components/supplier/SupplierLayout.tsx'), 'utf8');
    expect(app).not.toContain('Loading partner workspace');
    expect(app).not.toContain('leaveStuckPartnerSession');
    expect(auth).not.toContain('leaveStuckPartnerSession');
    expect(auth).toContain('loadSupabaseSession');
    expect(auth).toContain('classifyPartnerAuthError');
    expect(layout).not.toContain('leaveStuckPartnerSession');
    expect(layout).not.toContain('Loading partner workspace');
    const gate = readFileSync(resolve(root, 'src/components/supplier/PartnerSessionGate.tsx'), 'utf8');
    expect(gate).not.toContain('Loading partner workspace');
    expect(gate).not.toContain('if (workspace) return null');
    expect(gate).toContain('setPathEpoch');
  });
});
