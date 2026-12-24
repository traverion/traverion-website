/** Local visual-test helpers for tour PDP layout. Never used on production or preview hosts. */

export type PdpGalleryPreviewCount = 1 | 2 | 3 | 4 | 5;

const COUNTS: PdpGalleryPreviewCount[] = [1, 2, 3, 4, 5];

export function readPdpGalleryPreviewCount(): PdpGalleryPreviewCount | null {
  if (!import.meta.env.DEV) return null;
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return null;
  const raw = new URLSearchParams(window.location.search).get('pdpPreview');
  const match = raw?.match(/^photos-([1-5])$/);
  if (!match) return null;
  const count = Number(match[1]) as PdpGalleryPreviewCount;
  return COUNTS.includes(count) ? count : null;
}

/** Slice supplier photos for layout checks. Never duplicates images. */
export function previewGalleryPhotos(photos: string[], count: PdpGalleryPreviewCount | null): string[] {
  if (!count) return photos;
  return photos.slice(0, Math.min(count, photos.length));
}
