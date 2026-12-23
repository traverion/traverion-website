import { describe, expect, it } from 'vitest';
import {
  buildSearchPreviewRentals,
  buildSearchPreviewStays,
  buildSearchPreviewTours,
} from './searchPreviewCatalog';

describe('search preview catalog', () => {
  it('builds isolated inventory counts without live listing ids', () => {
    expect(buildSearchPreviewTours('0')).toEqual([]);
    expect(buildSearchPreviewTours('1')).toHaveLength(1);
    expect(buildSearchPreviewTours('2')).toHaveLength(2);
    expect(buildSearchPreviewTours('3')).toHaveLength(3);
    expect(buildSearchPreviewTours('4')).toHaveLength(4);
    expect(buildSearchPreviewTours('12')).toHaveLength(12);
    expect(buildSearchPreviewTours('50')).toHaveLength(50);
    expect(buildSearchPreviewTours('4').every((item) => item.id.startsWith('search-preview-tour-'))).toBe(true);
    expect(buildSearchPreviewStays('3')).toHaveLength(3);
    expect(buildSearchPreviewRentals('2')).toHaveLength(2);
  });
});
