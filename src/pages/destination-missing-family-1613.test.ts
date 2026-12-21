import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1613: destination missing-family stubs', () => {
  it('hides empty family sections and keeps browse exits on a fully empty destination', () => {
    const src = readFileSync(resolve(__dirname, 'DestinationPage.tsx'), 'utf8');
    expect(src).toContain('tourListings.length > 0');
    expect(src).toContain('stayListings.length > 0');
    expect(src).toContain('rentalListings.length > 0');
    expect(src).not.toContain('No tours are published in {label} yet');
    expect(src).not.toContain('No stays are published in {label} yet');
    expect(src).toContain('Browse tours');
    expect(src).toContain('Browse stays');
  });
});
