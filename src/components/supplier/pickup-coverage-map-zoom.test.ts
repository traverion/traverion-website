import { describe, expect, it } from 'vitest';
import { zoomToFitPickupRadiusKm } from './PickupCoverageMap';

describe('pickup coverage map zoom', () => {
  it('fits a 15 km Rovaniemi radius into a traveler map', () => {
    const zoom = zoomToFitPickupRadiusKm(15, 66.5039, 621, 288, 28);
    expect(zoom).toBeGreaterThan(8.5);
    expect(zoom).toBeLessThan(9.5);
  });

  it('zooms closer on a shorter mobile map', () => {
    const desktop = zoomToFitPickupRadiusKm(15, 66.5039, 621, 288, 28);
    const mobile = zoomToFitPickupRadiusKm(15, 66.5039, 358, 288, 28);
    expect(mobile).toBeGreaterThanOrEqual(desktop);
  });
});
