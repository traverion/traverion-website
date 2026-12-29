import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Phase 1822: partner listings compact rows', () => {
  it('defines polished listing row chrome', () => {
    const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8');
    expect(css).toContain('Phase 1822');
    expect(css).toContain('.tv-ops-listing-row');
    expect(css).toContain('.tv-ops-listings-table');
    expect(css).toContain('cursor: default');
    expect(css).toContain('.tv-ops-listing-row__primary');
    expect(css).toContain('partner-listings-workspace__search-input');
    expect(css).toContain('contain-intrinsic-size: auto 5.75rem');
  });

  it('uses product rows with contextual primary action and non-clickable identity', () => {
    const src = readFileSync(resolve(__dirname, 'SupplierListings.tsx'), 'utf8');
    expect(src).toContain('tv-ops-listing-row');
    expect(src).toContain('tv-ops-listings-table');
    expect(src).toContain('Create listing');
    expect(src).toContain('Recently updated');
    expect(src).toContain('inventoryFamilyFromListing');
    expect(src).toContain('Pencil');
    expect(src).toContain('Preview');
    expect(src).toContain('publicationLabel');
    expect(src).toContain('partnerListingPublicationLabel');
    expect(src).toContain('Ready to publish');
    expect(src).toContain('data-listing-actions-menu');
    expect(src).toContain('Availability');
    expect(src).toContain('Duplicate as draft');
    expect(src).toContain('Deactivate');
    expect(src).toContain('Delete listing');
    expect(src).toContain('Reactivate');
    expect(src).toContain('partner-listings-workspace__search-input');
    // Identity opens the editor only when canEditListings is true.
    expect(src).toContain('tv-ops-listing-row__title-btn');
    expect(src).toContain('disabled={!canEditListings}');
    expect(src).toContain('if (!canEditListings) return;');
    expect(src).not.toContain('tv-ops-listing-row__identity');
  });
});
