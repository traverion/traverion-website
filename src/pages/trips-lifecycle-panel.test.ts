import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Trips lifecycle-aware booking page', () => {
  const list = readFileSync(resolve(__dirname, 'MyBookings.tsx'), 'utf8');
  const detail = readFileSync(resolve(__dirname, 'TravelerBookingDetailPage.tsx'), 'utf8');
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');

  it('adapts the dedicated page by trip view', () => {
    expect(detail).toContain('data-trip-lifecycle={tripView}');
    expect(detail).toContain("tripView === 'upcoming'");
    expect(detail).toContain("tripView === 'past'");
    expect(detail).toContain("tripView === 'cancelled'");
    expect(list).toContain('View cancellation details');
    expect(detail).toContain('How was the experience?');
    expect(detail).toContain('How was your stay?');
    expect(detail).toContain('Report a problem');
    expect(detail).toContain('selfCancelAvailable');
  });

  it('uses compact toolbar and inline card actions', () => {
    expect(css).toContain('.tv-trips-toolbar');
    expect(css).toContain('.tv-trip-card__actions');
    expect(css).toContain('.tv-trip-card__review-invite');
    expect(list).toContain('tv-trips-toolbar');
    expect(list).not.toContain('tv-trip-card__review-bar');
  });
});
