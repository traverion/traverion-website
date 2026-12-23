import { describe, expect, it } from 'vitest';
import { browseResultsCountLabel, browseResultsHeading } from './browseResultsCopy';

describe('browse results copy', () => {
  it('uses contextual headings and grammatical counts', () => {
    expect(browseResultsHeading('tours')).toBe('Explore tours');
    expect(browseResultsHeading('tours', 'Rovaniemi')).toBe('Tours in Rovaniemi');
    expect(browseResultsHeading('stays', 'Helsinki')).toBe('Stays in Helsinki');
    expect(browseResultsHeading('rentals', 'Lapland')).toBe('Rentals in Lapland');
    expect(browseResultsCountLabel('tours', 1)).toBe('1 tour');
    expect(browseResultsCountLabel('tours', 12)).toBe('12 tours');
    expect(browseResultsCountLabel('stays', 0)).toBe('0 stays');
  });
});

describe('browse empty copy', () => {
  it('keeps traveler-facing empty titles', async () => {
    const { browseFilteredEmptyTitle, browseFilteredEmptyBody } = await import('./browseResultsCopy');
    expect(browseFilteredEmptyTitle('tours')).toBe('No experiences found');
    expect(browseFilteredEmptyBody()).toContain('adjusting your filters');
  });
});
