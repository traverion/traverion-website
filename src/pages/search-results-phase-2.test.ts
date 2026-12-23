import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { marketplaceResultsGridClass } from '../lib/marketplaceBrowse';

describe('Phase 2 search results', () => {
  it('adapts the results grid to the listing count', () => {
    expect(marketplaceResultsGridClass(1)).toContain('--one');
    expect(marketplaceResultsGridClass(2)).toContain('--two');
    expect(marketplaceResultsGridClass(3)).toContain('--three');
    expect(marketplaceResultsGridClass(12)).toBe('tv-marketplace-results');
  });

  it('removes the results-page family switch and technical catalog copy', () => {
    const packages = readFileSync(resolve(__dirname, 'Packages.tsx'), 'utf8');
    const stays = readFileSync(resolve(__dirname, 'Stays.tsx'), 'utf8');
    const rentals = readFileSync(resolve(__dirname, 'RentalsCatalog.tsx'), 'utf8');
    for (const src of [packages, stays, rentals]) {
      expect(src).not.toContain('MarketplaceFamilySwitch');
      expect(src).toContain('compact');
      expect(src).toContain('Show results');
      expect(src).toContain('marketplaceResultsGridClass');
    }
    expect(packages).not.toContain('Showing published tours from independent operators.');
    expect(packages).toContain("browseResultsHeading('tours'");
    expect(stays).toContain("browseResultsHeading('stays'");
    expect(rentals).toContain("browseResultsHeading('rentals'");
  });
});
