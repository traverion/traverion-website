import { describe, expect, it } from 'vitest';
import { bookingConfirmationNextSteps } from './booking-next-steps';

describe('booking confirmation next steps', () => {
  it('does not tell the traveler to prepare for a departure that has already passed', () => {
    const steps = bookingConfirmationNextSteps({
      departureLabel: 'Sun, 20 Dec 2026 · 18:30 · Helsinki time',
      departurePassed: true,
      purchaseSnapshot: {
        listingTitle: 'Northern Lights',
        capturedAt: 't',
        fulfillment: 'pickup',
        travelerPickupDeferred: true,
      },
    });
    expect(steps.join(' ')).toContain('has passed');
    expect(steps.join(' ')).not.toMatch(/Be ready/);
  });
});
