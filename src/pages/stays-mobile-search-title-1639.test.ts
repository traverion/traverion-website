import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1639: Stays mobile search sheet title scale', () => {
  it('uses tv-page-title like Tours Find a tour sheet', () => {
    const stays = readFileSync(resolve(__dirname, 'Stays.tsx'), 'utf8');
    const tours = readFileSync(resolve(__dirname, 'Packages.tsx'), 'utf8');
    expect(stays).toContain('Phase 1639');
    expect(stays).toMatch(/id="stays-mobile-search-title" className="tv-page-title/);
    expect(tours).toMatch(/id="tours-mobile-search-title" className="tv-page-title/);
    expect(stays).not.toMatch(/stays-mobile-search-title[^>]*text-xl/);
  });
});
