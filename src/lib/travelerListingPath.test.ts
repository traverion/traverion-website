import { describe, expect, it } from 'vitest';
import { travelerListingPath } from './travelerListingPath';

describe('travelerListingPath', () => {
  it('uses the canonical family routes', () => {
    expect(travelerListingPath({ id: 'tour-1' })).toBe('/packages?tour=tour-1');
    expect(
      travelerListingPath({ id: 'stay-1', listingExtras: { inventoryFamily: 'stay' } })
    ).toBe('/stays?stay=stay-1');
    expect(
      travelerListingPath({ id: 'rental-1', listingExtras: { inventoryFamily: 'rental' } })
    ).toBe('/rentals/rental-1');
  });
});
