/** Shown under the phone input. Not a retry prompt. */
export const PHONE_ALREADY_IN_USE = 'This phone number is already in use. Please enter another number.';

export const PHONE_CHECK_FAILED = 'The phone number could not be checked.';

export type PhoneCheckPhase = 'idle' | 'editing' | 'checking' | 'invalid' | 'available' | 'taken' | 'failed';

export type PhoneCheckState =
  | { phase: 'idle' | 'editing' }
  | { phase: 'checking'; e164: string }
  | { phase: 'invalid'; message: string }
  | { phase: 'available'; e164: string }
  | { phase: 'taken'; e164: string }
  | { phase: 'failed'; e164: string };

export function isDuplicatePhoneConstraint(error: string | undefined): boolean {
  return /contact_phone_norm_unique|duplicate key.*contact_phone|contact_phone.*unique/i.test(error ?? '');
}

/** A late response may update the field only when the supplier is still on that same input. */
export function shouldApplyPhoneCheck(input: {
  startedEpoch: number;
  currentEpoch: number;
  requestedE164: string;
  currentE164: string | null;
}): boolean {
  return (
    input.startedEpoch === input.currentEpoch &&
    input.currentE164 != null &&
    input.currentE164 === input.requestedE164
  );
}

/**
 * A save response must not clear the dirty flag or write an older number back
 * over what the supplier has typed since the request started.
 */
export function shouldApplyPhoneSave(input: {
  startedEpoch: number;
  currentEpoch: number;
  attemptedE164: string | null;
  currentE164: string | null;
}): boolean {
  if (input.startedEpoch !== input.currentEpoch) return false;
  if (!input.attemptedE164) return true;
  return input.currentE164 === input.attemptedE164;
}

export function contactPhoneContinueReady(input: {
  formatOk: boolean;
  e164: string | null;
  savedE164: string;
  phase: PhoneCheckPhase;
  checkedE164?: string | null;
}): boolean {
  if (!input.formatOk || !input.e164) return false;
  if (input.savedE164 && input.e164 === input.savedE164) return true;
  return input.phase === 'available' && input.checkedE164 === input.e164;
}

export function phoneFieldMessage(state: PhoneCheckState): string | null {
  if (state.phase === 'taken') return PHONE_ALREADY_IN_USE;
  if (state.phase === 'failed') return PHONE_CHECK_FAILED;
  if (state.phase === 'invalid') return state.message;
  return null;
}
