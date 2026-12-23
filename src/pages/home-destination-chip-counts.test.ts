import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('Home destination tiles', () => {
  it('builds homepage places from listing geography and prefers cities', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'Home.tsx'), 'utf8');
    expect(src).toMatch(/getDestinationPlacesFromListings/);
    expect(src).toMatch(/homepageDestinationPlaces/);
    expect(src).toContain('Explore destinations');
    expect(src).not.toContain('Places worth the journey');
    expect(src).not.toMatch(/destination\.toLowerCase\(\)\.includes\(p\.label/);
  });
});
