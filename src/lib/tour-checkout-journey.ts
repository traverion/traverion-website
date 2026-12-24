import type { BookingFlowStep } from './booking-flow';
import type { TourCheckoutFlowStep } from './tourCheckoutUrl';

export type TourCheckoutPickupMode = 'pickup' | 'meet' | 'none';

export type TourCheckoutVisibleStep = {
  id: 'review' | 'contact' | 'pickup' | 'confirm';
  label: string;
  compactLabel?: string;
};

export function tourCheckoutPickupStepLabel(mode: TourCheckoutPickupMode): string {
  if (mode === 'meet') return 'Meeting point';
  return 'Pickup';
}

export function tourCheckoutVisibleSteps(input: {
  pickupMode: TourCheckoutPickupMode;
  bookingEditOpen: boolean;
}): TourCheckoutVisibleStep[] {
  const steps: TourCheckoutVisibleStep[] = [];
  if (input.bookingEditOpen) {
    steps.push({ id: 'review', label: 'Booking' });
  }
  steps.push({ id: 'contact', label: 'Your details' });
  if (input.pickupMode !== 'none') {
    steps.push({ id: 'pickup', label: tourCheckoutPickupStepLabel(input.pickupMode) });
  }
  steps.push({ id: 'confirm', label: 'Review & payment', compactLabel: 'Review' });
  return steps;
}

export function tourCheckoutContactContinueLabel(mode: TourCheckoutPickupMode): string {
  if (mode === 'pickup') return 'Continue to pickup';
  if (mode === 'meet') return 'Continue to meeting point';
  return 'Review booking';
}

export function tourCheckoutStepAfterContact(mode: TourCheckoutPickupMode): BookingFlowStep {
  return mode === 'none' ? 'confirm' : 'pickup';
}

export function tourCheckoutStepBeforeConfirm(mode: TourCheckoutPickupMode): BookingFlowStep {
  return mode === 'none' ? 'contact' : 'pickup';
}

export function tourCheckoutUrlStep(step: BookingFlowStep): TourCheckoutFlowStep {
  if (step === 'contact' || step === 'pickup' || step === 'confirm') return step;
  return 'review';
}

/** Product-page checkout already has date, option, and participants. */
export function shouldOpenCheckoutOnContact(input: {
  urlStep: TourCheckoutFlowStep | undefined;
  hasVariant: boolean;
  date: string;
  bookingEditOpen: boolean;
}): boolean {
  if (input.bookingEditOpen) return false;
  if (!input.hasVariant) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date.trim())) return false;
  return !input.urlStep || input.urlStep === 'review';
}
