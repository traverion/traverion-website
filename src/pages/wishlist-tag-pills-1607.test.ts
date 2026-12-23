import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1607: Saved wishlist tag pills', () => {
  it('WishlistPage uses the shared traveler browse card', () => {
    const src = readFileSync(resolve(__dirname, 'WishlistPage.tsx'), 'utf8');
    expect(src).toContain('Phase 1607');
    expect(src).toContain('PublicListingBrowseCard');
    expect(src).toContain('tagLabels={TAG_LABELS}');
    expect(src).not.toContain('tagLabels={{}}');
  });
});
