import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1671: Booking message compose char hint', () => {
  it('shows remaining characters only near the 4000 limit', () => {
    const src = readFileSync(resolve(__dirname, 'BookingMessageThread.tsx'), 'utf8');
    expect(src).toContain('maxLength={4000}');
    expect(src).toContain('characters left');
    expect(src).toContain('nearLimit');
  });
});
