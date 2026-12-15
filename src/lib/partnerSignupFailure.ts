export type PartnerSignupField = 'email' | 'phoneNumber' | 'password' | 'form';

export const PARTNER_ACCOUNT_SERVICE_UNAVAILABLE =
  'The account service did not respond. Retry with this same email. If the account was created, this continues it, and a second account will not be created.';

export const PARTNER_EXISTING_ACCOUNT_SIGN_IN =
  'This email already has a Traverion account. Sign in with that password, or reset it. You do not need a different email.';

export const PARTNER_UNCONFIRMED_EXISTING_ACCOUNT =
  'This email is already waiting for confirmation. Open the link we sent, or resend it. A second account was not created.';

export const PARTNER_PROFILE_NOT_SAVED_REMOVED =
  'The partner profile was not saved, and the unfinished login was removed. Fix the detail below and try again with the same email.';

export const PARTNER_PROFILE_NOT_SAVED_SIGN_IN =
  'The partner profile was not saved. Sign in with this email to finish. Do not start over with a different email.';

export const PARTNER_CLOSED_ACCOUNT_STILL_OWNS_EMAIL =
  'This partner account was closed, but this login still owns the email, so a new registration cannot start.';

/** A transport failure. The server may still have saved the login, so it must not be deleted. */
export function partnerAccountDidNotRespond(rawMessage: string): boolean {
  const low = rawMessage.trim().toLowerCase();
  return (
    low.includes('failed to fetch') ||
    low.includes('network') ||
    low.includes('timed out') ||
    low.includes('timeout') ||
    low.includes('account_service_timeout') ||
    low.includes('load failed') ||
    low.includes('521') ||
    low.includes('504') ||
    low.includes('econnreset') ||
    low.includes('authretryablefetcherror') ||
    low.includes('could not check the partner account')
  );
}

export function partnerSignupFailureField(rawMessage: string): {
  field: PartnerSignupField;
  message: string;
} {
  const raw = rawMessage.trim();
  const low = raw.toLowerCase();

  if (partnerAccountDidNotRespond(raw)) {
    return { field: 'form', message: PARTNER_ACCOUNT_SERVICE_UNAVAILABLE };
  }

  if (
    (low.includes('duplicate key') && low.includes('contact_phone')) ||
    low.includes('supplier_profiles_contact_phone') ||
    low.includes('phone number already')
  ) {
    return {
      field: 'phoneNumber',
      message: 'An account with this phone number already exists. Use another phone number, or sign in.',
    };
  }

  if (low.includes('password') && low.includes('at least')) {
    return { field: 'password', message: 'Use at least 8 characters.' };
  }

  if (
    low.includes('already registered') ||
    low.includes('already been registered') ||
    low.includes('user already exists') ||
    low.includes('already has a traverion account')
  ) {
    return { field: 'email', message: PARTNER_EXISTING_ACCOUNT_SIGN_IN };
  }

  if (low.includes('email not confirmed') || low.includes('confirm your email')) {
    return { field: 'email', message: PARTNER_UNCONFIRMED_EXISTING_ACCOUNT };
  }

  if (low.includes('partner account was closed') || low.includes('still owns the email')) {
    return { field: 'email', message: raw.startsWith('This partner account was closed') ? raw : PARTNER_CLOSED_ACCOUNT_STILL_OWNS_EMAIL };
  }

  if (low.includes('invalid login credentials')) {
    return { field: 'password', message: 'Incorrect email or password.' };
  }

  if (low.includes('rate limit') || low.includes('too many') || low.includes('over_email')) {
    return { field: 'form', message: 'Too many emails were requested. Wait a few minutes, then try again.' };
  }

  if (low.includes('database error') || low.includes('duplicate key') || low.includes('unique constraint')) {
    return {
      field: 'form',
      message: 'Registration was rejected by a saved record that is still attached to this email. Sign in, or reset the password. A second email is not required.',
    };
  }

  if (raw.length > 0 && raw.length < 240 && !low.includes('something went wrong')) {
    return { field: 'form', message: raw };
  }

  return {
    field: 'form',
    message: 'Registration did not finish. Check the email, phone, and password, then try again. No second account is required.',
  };
}
