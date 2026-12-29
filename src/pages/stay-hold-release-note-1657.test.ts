import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1657: Stay hold note release-on-expiry', () => {
  it('mentions hold release when checkout expires', () => {
    const confirm = readFileSync(resolve(__dirname, 'StayBookingConfirm.tsx'), 'utf8');
    const errors = readFileSync(resolve(__dirname, '../lib/userFacingError.ts'), 'utf8');
    expect(confirm).toContain('These dates are held until you pay or the checkout expires.');
    expect(confirm).toContain('userFacingError');
    expect(errors).toContain('This checkout expired and the hold was released. Start checkout again to continue.');
  });
});
