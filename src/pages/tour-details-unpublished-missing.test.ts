import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const tourDetails = readFileSync(resolve(__dirname, 'TourDetails.tsx'), 'utf8');

describe('unpublished tour deep links', () => {
  it('shows the missing-tour state when a traveler cannot load the listing', () => {
    const block = tourDetails.slice(
      tourDetails.indexOf('Phase 1731: draft/unpublished'),
      tourDetails.indexOf('Phase 1266: season-ended tours')
    );
    expect(block).toContain('setTourLoadError(USER_ERROR.tourMissing)');
    expect(block).not.toContain('if (found) setTourLoadError(USER_ERROR.tourMissing)');
  });
});
