import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pdpMosaicCount, pdpViewAllPhotosLabel } from '../lib/pdpGalleryLayout';
import { previewGalleryPhotos } from '../lib/pdpPreviewCatalog';

describe('Phase 3A tour product detail presentation', () => {
  const tour = readFileSync(resolve(__dirname, 'TourDetails.tsx'), 'utf8');
  const gallery = readFileSync(resolve(__dirname, '../components/ListingPdpPhotoGallery.tsx'), 'utf8');
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
  const reviews = readFileSync(resolve(__dirname, '../components/ListingPdpReviewMeta.tsx'), 'utf8');
  const cta = readFileSync(resolve(__dirname, '../lib/tour-sticky-cta.ts'), 'utf8');

  it('uses breadcrumbs, immersive gallery, and genuine review gating', () => {
    expect(tour).toContain('aria-label="Breadcrumb"');
    expect(tour).toContain('presentation="immersive"');
    expect(tour).toContain('hideWhenEmpty');
    expect(tour).not.toContain('ArrowLeft');
    expect(tour).toContain('operatorLabel');
    expect(tour).toContain('galleryPreviewCount');
    expect(reviews).toContain('hideWhenEmpty');
  });

  it('keeps booking panel in the two-column layout and updates the empty-date CTA', () => {
    expect(tour).toContain('tv-pdp-layout');
    expect(tour).toContain('tour-booking-panel');
    expect(tour).toContain('tv-booking-mobile-bar');
    expect(cta).toContain("return 'Check availability'");
    expect(cta).not.toContain("return 'Pick a date'");
  });

  it('adapts mosaic layouts without duplicating photos', () => {
    expect(pdpMosaicCount(1)).toBe(1);
    expect(pdpMosaicCount(2)).toBe(2);
    expect(pdpMosaicCount(3)).toBe(3);
    expect(pdpMosaicCount(4)).toBe(4);
    expect(pdpMosaicCount(8)).toBe(5);
    expect(pdpViewAllPhotosLabel(5)).toBe('View all 5 photos');
    expect(previewGalleryPhotos(['a', 'b', 'c', 'd', 'e'], 3)).toEqual(['a', 'b', 'c']);
    expect(gallery).toContain('tv-pdp-mosaic--');
    expect(gallery).toContain('View all');
    expect(css).toContain('.tv-pdp-mosaic--5');
    expect(css).toContain('clamp(25rem, min(34vw, 46vh), 27.5rem)');
  });
});
