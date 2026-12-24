export type PdpMosaicCount = 1 | 2 | 3 | 4 | 5;

export function pdpMosaicCount(photoCount: number): PdpMosaicCount {
  if (photoCount <= 1) return 1;
  if (photoCount === 2) return 2;
  if (photoCount === 3) return 3;
  if (photoCount === 4) return 4;
  return 5;
}

export function pdpViewAllPhotosLabel(photoCount: number): string {
  return photoCount === 1 ? 'View photo' : `View all ${photoCount} photos`;
}
