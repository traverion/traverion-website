import { describe, expect, it } from 'vitest';
import { previewGalleryPhotos } from './pdpPreviewCatalog';

describe('pdp gallery preview slicing', () => {
  it('never duplicates supplier photos to fill a layout', () => {
    expect(previewGalleryPhotos(['cover', 'two'], 5)).toEqual(['cover', 'two']);
    expect(previewGalleryPhotos(['cover', 'two', 'three'], 1)).toEqual(['cover']);
    expect(previewGalleryPhotos(['cover'], null)).toEqual(['cover']);
  });
});
