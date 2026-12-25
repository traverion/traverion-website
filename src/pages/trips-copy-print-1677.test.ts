import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1677: booking reference has Copy and voucher', () => {
  it('offers Copy and voucher on the dedicated booking page', () => {
    const src = readFileSync(resolve(__dirname, 'TravelerBookingDetailPage.tsx'), 'utf8');
    expect(src).toContain('Phase 1677');
    expect(src).toContain('Open booking voucher');
    expect(src).toContain('Copy booking reference');
  });
});
