/**
 * Confirmation next steps from the booking's actual pickup and payment state.
 * Do not invent operator commitments.
 */

import { travelerPickupPresentation } from './traveler-pickup-presentation';

export function bookingConfirmationNextSteps(input: {
  purchaseSnapshot?: unknown;
  specialRequests?: string | null;
  meetingPoint?: string | null;
  pickupTime?: string | null;
  departureLabel?: string | null;
  departurePassed?: boolean;
}): string[] {
  const pickup = travelerPickupPresentation(input);
  const steps: string[] = [];
  if (input.departurePassed) {
    steps.push(
      input.departureLabel
        ? `The local departure on ${input.departureLabel} has passed.`
        : 'This departure date has passed.'
    );
    steps.push('Open My bookings for the current reservation, payment, and pickup status.');
    return steps;
  }
  if (input.departureLabel) {
    steps.push(`Be ready for the local departure on ${input.departureLabel}.`);
  } else {
    steps.push('Check the local departure date and time on this confirmation.');
  }

  if (pickup.kind === 'verified_pickup') {
    steps.push(`Pickup is set for ${pickup.value}.`);
    if (input.pickupTime) steps.push(`Pickup time on this booking: ${input.pickupTime}.`);
  } else if (pickup.kind === 'place_of_stay') {
    steps.push(`Your saved place of stay is ${pickup.value}. Pickup details are still unconfirmed.`);
  } else if (pickup.kind === 'deferred' || pickup.kind === 'unconfirmed') {
    steps.push('Pickup location is still to be confirmed. You can add a place of stay in My bookings.');
  } else if (pickup.kind === 'meeting_point') {
    steps.push(`Meet at ${pickup.value}.`);
  }

  steps.push('Open My bookings for the current reservation, payment, and pickup status.');
  return steps;
}
