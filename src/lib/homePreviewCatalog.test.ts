import { describe, expect, it } from 'vitest';
import { buildHomePreviewCatalog } from './homePreviewCatalog';

describe('home preview catalog', () => {
  it('builds isolated layout fixtures without inventing live inventory ids', () => {
    expect(buildHomePreviewCatalog('0')).toEqual([]);
    expect(buildHomePreviewCatalog('1')).toHaveLength(1);
    expect(buildHomePreviewCatalog('2')).toHaveLength(2);
    expect(buildHomePreviewCatalog('4')).toHaveLength(4);
    expect(buildHomePreviewCatalog('12').length).toBeGreaterThanOrEqual(12);
    const multi = buildHomePreviewCatalog('multi');
    expect(new Set(multi.map((item) => item.city)).size).toBeGreaterThan(1);
    expect(multi.every((item) => item.id.startsWith('home-preview-'))).toBe(true);
  });
});
