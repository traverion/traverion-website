import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Phase 1803: browse card title + price hierarchy', () => {
  it('uses the shared traveler card title and price tokens', () => {
    const src = readFileSync(resolve(__dirname, 'PublicListingBrowseCard.tsx'), 'utf8');
    expect(src).toContain('tv-browse-card__title');
    expect(src).toContain('tv-browse-card__amount');
    expect(src).toContain('tv-browse-card__from');
    expect(src).toContain('From');
    expect(src).not.toContain('uppercase tracking-wide');
  });
});
