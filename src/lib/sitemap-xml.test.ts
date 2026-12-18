import { describe, expect, it } from 'vitest';
import {
  buildSitemapEntries,
  renderSitemapXml,
  sitemapPathForListing,
} from './sitemap-xml';

describe('sitemap-xml', () => {
  it('indexes published tours and stays only', () => {
    expect(
      sitemapPathForListing({ id: 't1', status: 'published', listing_extras: null })
    ).toBe('/tours/t1');
    expect(
      sitemapPathForListing({
        id: 's1',
        status: 'published',
        listing_extras: { inventoryFamily: 'stay' },
      })
    ).toBe('/stays/s1');
    expect(
      sitemapPathForListing({
        id: 'r1',
        status: 'published',
        listing_extras: { inventoryFamily: 'rental' },
      })
    ).toBe('/rentals/r1');
  });

  it('excludes drafts, packages, and experiences, and indexes a published multi-room stay', () => {
    expect(sitemapPathForListing({ id: 'd1', status: 'draft' })).toBeNull();
    expect(
      sitemapPathForListing({
        id: 'p1',
        status: 'published',
        is_holiday_package: true,
      })
    ).toBeNull();
    expect(
      sitemapPathForListing({
        id: 'e1',
        status: 'published',
        listing_extras: { inventoryFamily: 'experience' },
      })
    ).toBeNull();
    expect(
      sitemapPathForListing({
        id: 'm1',
        status: 'published',
        listing_extras: { inventoryFamily: 'stay', stay: { accommodationMode: 'multi' } },
      })
    ).toBe('/stays/m1');
  });

  it('Phase 1261: excludes tours whose every schedule season has ended', () => {
    expect(
      sitemapPathForListing(
        {
          id: 'dead',
          status: 'published',
          listing_extras: {
            inventoryFamily: 'tour',
            bookingOptions: [
              {
                id: 'o1',
                schedules: [
                  {
                    status: 'ready',
                    availabilityDateFrom: '2020-01-01',
                    availabilityDateTo: '2020-12-31',
                  },
                ],
              },
            ],
          },
        },
        '2026-09-27'
      )
    ).toBeNull();
  });

  it('builds XML without draft URLs', () => {
    const xml = renderSitemapXml(
      buildSitemapEntries([
        { id: 'aaa', status: 'published' },
        { id: 'bbb', status: 'draft' },
        { id: 'ccc', status: 'published', listing_extras: { inventoryFamily: 'stay' } },
      ]),
      '2026-09-27'
    );
    expect(xml).toContain('https://www.traverion.com/tours/aaa');
    expect(xml).toContain('https://www.traverion.com/stays/ccc');
    expect(xml).not.toContain('https://traverion.com/');
    expect(xml).not.toContain('bbb');
    const rentalCatalog = xml.split('https://www.traverion.com/rentals<').length - 1;
    expect(rentalCatalog).toBe(1);
    expect(xml).toContain('Generated 2026-09-27');
  });
});
