import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LISTING_CREATION_COLUMN_MAX_PX } from './ListingCreationColumn';

describe('shared listing creation column', () => {
  it('centers one 700px column from the workspace for every product flow', () => {
    expect(LISTING_CREATION_COLUMN_MAX_PX).toBe(700);
    const workspace = readFileSync(resolve(__dirname, 'ListingCreationWorkspace.tsx'), 'utf8');
    const column = readFileSync(resolve(__dirname, 'ListingCreationColumn.tsx'), 'utf8');
    const tour = readFileSync(resolve(__dirname, 'TourOnboardingFlow.tsx'), 'utf8');
    const stay = readFileSync(resolve(__dirname, 'StayOnboardingFlow.tsx'), 'utf8');
    const rental = readFileSync(resolve(__dirname, 'RentalOnboardingFlow.tsx'), 'utf8');
    const css = readFileSync(resolve(__dirname, '../../../index.css'), 'utf8');

    expect(workspace).toContain('ListingCreationColumn');
    expect(column).toContain('max-w-[700px]');
    expect(column).toContain('max-w-[1160px]');
    expect(column).toContain('max-w-[1060px]');
    expect(column).toContain('mx-auto');
    expect(css).toContain('.listing-creation-column');
    expect(css).toContain('max-width: 700px');
    expect(css).toContain('.listing-creation-column--wide');
    expect(css).toContain('max-width: 1160px');
    expect(css).toContain('.listing-creation-column--onboarding');
    expect(css).toContain('max-width: 1060px');
    expect(tour).not.toMatch(/max-w-\[72rem\]|max-w-\[52rem\]/);
    expect(stay).not.toMatch(/max-w-\[76rem\]|max-w-3xl|max-w-xl/);
    expect(rental).not.toMatch(/max-w-\[72rem\]|max-w-5xl|max-w-3xl|max-w-xl/);
  });
});
