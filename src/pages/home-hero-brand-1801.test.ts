import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Home hero hierarchy', () => {
  it('leads with the destination prompt and supporting line', () => {
    const src = readFileSync(resolve(__dirname, 'Home.tsx'), 'utf8');
    expect(src).toContain('Where to next?');
    expect(src).toContain('Discover and book experiences with local operators.');
    expect(src).not.toContain('page-hero-eyebrow');
    expect(src).not.toContain('Find tours, stays, and rentals for your next trip.');
    expect(src).not.toContain('tv-home-trust');
  });
});
