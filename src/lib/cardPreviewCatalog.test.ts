import { describe, expect, it } from 'vitest';
import {
  buildCardPreviewCatalog,
  buildCardPreviewDiscounts,
  buildCardPreviewReviews,
} from './cardPreviewCatalog';

describe('card preview catalog', () => {
  it('covers unpublished card scenarios without live inventory ids', () => {
    const catalog = buildCardPreviewCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(6);
    expect(catalog.every((item) => item.id.startsWith('card-preview-'))).toBe(true);
    expect(catalog.some((item) => item.title.length > 60)).toBe(true);
    expect(catalog.some((item) => !item.image)).toBe(true);
    expect(catalog.some((item) => item.price.currency === 'USD')).toBe(true);
    expect(catalog.some((item) => item.listingExtras?.inventoryFamily === 'stay')).toBe(true);
    expect(catalog.some((item) => item.listingExtras?.inventoryFamily === 'rental')).toBe(true);
    expect(buildCardPreviewDiscounts().has('card-preview-discount')).toBe(true);
    expect(buildCardPreviewReviews().get('card-preview-rated')?.count).toBe(26);
  });
});
