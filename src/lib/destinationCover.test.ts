import { describe, expect, it } from 'vitest';
import { HERO_IMG } from './heroImages';
import {
  assignUniqueDestinationCovers,
  destinationCoverSrc,
  destinationParentCountrySlug,
} from './destinationCover';

describe('destinationCover', () => {
  it('uses listing photos for Finland and Rovaniemi instead of unrelated stock', () => {
    const finlandListing = 'https://cdn.example-listings.test/finland-lakes.jpg';
    const rovaniemiListing = 'https://cdn.example-listings.test/rovaniemi-aurora.jpg';
    expect(destinationCoverSrc('finland', { candidates: [finlandListing] })).toBe(finlandListing);
    expect(destinationCoverSrc('rovaniemi', { candidates: [rovaniemiListing] })).toBe(
      rovaniemiListing
    );
    expect(destinationCoverSrc('finland', { candidates: [finlandListing] })).not.toBe(
      HERO_IMG.vacation
    );
    expect(destinationCoverSrc('rovaniemi', { candidates: [rovaniemiListing] })).not.toBe(
      HERO_IMG.banner
    );
  });

  it('prefers admin-managed covers over curated and listing photos', () => {
    expect(
      destinationCoverSrc('thailand', {
        managedCover: 'https://cdn.example-listings.test/thailand-admin.jpg',
        candidates: ['https://cdn.example-listings.test/thailand-listing.jpg'],
      })
    ).toBe('https://cdn.example-listings.test/thailand-admin.jpg');
  });

  it('keeps geographically accurate curated SEA covers', () => {
    expect(destinationCoverSrc('thailand')).toBe(HERO_IMG.thailand);
    expect(destinationCoverSrc('laos')).toBe(HERO_IMG.laos);
    expect(destinationCoverSrc('vietnam')).toBe(HERO_IMG.vietnam);
    expect(destinationCoverSrc('halong-bay')).toBe(HERO_IMG.banner);
  });

  it('uses a neutral empty cover when no curated or listing image exists', () => {
    expect(destinationCoverSrc('unknown-city')).toBe('');
    expect(destinationCoverSrc('finland')).toBe('');
    expect(destinationCoverSrc('unknown-city')).not.toBe(HERO_IMG.vacation);
  });

  it('ignores unusable listing candidates', () => {
    expect(
      destinationCoverSrc('rovaniemi', {
        candidates: ['', 'data:image/png;base64,abc', 'https://example.com/aurora-hero.jpg'],
      })
    ).toBe('');
  });

  it('avoids repeating the same listing photo across destinations when alternatives exist', () => {
    const shared = 'https://cdn.example-listings.test/shared.jpg';
    const finlandOnly = 'https://cdn.example-listings.test/finland.jpg';
    const rovaniemiOnly = 'https://cdn.example-listings.test/rovaniemi.jpg';
    const assigned = assignUniqueDestinationCovers([
      { id: 'finland', candidates: [shared, finlandOnly] },
      { id: 'rovaniemi', candidates: [shared, rovaniemiOnly] },
    ]);
    expect(assigned.get('finland')).toBe(shared);
    expect(assigned.get('rovaniemi')).toBe(rovaniemiOnly);
  });

  it('leaves a destination uncovered instead of repeating an identical photograph', () => {
    const shared = 'https://cdn.example-listings.test/shared.jpg';
    const assigned = assignUniqueDestinationCovers([
      { id: 'finland', candidates: [shared] },
      { id: 'rovaniemi', candidates: [shared] },
    ]);
    expect(assigned.get('finland')).toBe(shared);
    expect(assigned.get('rovaniemi')).toBe('');
  });

  it('resolves parent country slug for a city destination', () => {
    expect(destinationParentCountrySlug('rovaniemi', 'Finland')).toBe('finland');
    expect(destinationParentCountrySlug('finland', 'Finland')).toBeNull();
  });
});
