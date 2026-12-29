import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1686: Stay sticky avoids em dash when nightly missing', () => {
  it('uses Select dates instead of an invented catalog nightly or em dash when no dates and no nightly', () => {
    const src = readFileSync(resolve(__dirname, 'StayDetails.tsx'), 'utf8');
    expect(src).toContain('Phase 1686');
    expect(src).toMatch(
      /quoteOk\s*\n\s*\? formatMoney\(total, currency\)\s*\n\s*: checkIn && checkOut\s*\n\s*\? 'Price unavailable'\s*\n\s*: nightly > 0\s*\n\s*\? formatMoney\(nightly, currency\)\s*\n\s*: 'Select dates'/
    );
    expect(src).not.toMatch(/nightly > 0[\s\S]{0,80}'—'/);
    expect(src).not.toMatch(/: 'Select dates'[\s\S]{0,40}formatMoney\(nightly/);
  });
});
