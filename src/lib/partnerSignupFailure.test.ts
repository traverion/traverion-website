import { describe, expect, it } from 'vitest';
import {
  PARTNER_ACCOUNT_SERVICE_UNAVAILABLE,
  PARTNER_EXISTING_ACCOUNT_SIGN_IN,
  partnerSignupFailureField,
} from './partnerSignupFailure';

describe('partner signup failure copy', () => {
  it('names an unreachable account service once, without asking for another email', () => {
    const result = partnerSignupFailureField('Failed to fetch');
    expect(result).toEqual({ field: 'form', message: PARTNER_ACCOUNT_SERVICE_UNAVAILABLE });
    expect(result.message).not.toMatch(/no partner account was created/i);
    expect(result.message).not.toMatch(/different email|alias/i);
  });

  it('hides the client abort deadline', () => {
    const result = partnerSignupFailureField('Supabase request timed out after 12000ms');
    expect(result).toEqual({ field: 'form', message: PARTNER_ACCOUNT_SERVICE_UNAVAILABLE });
    expect(result.message).not.toMatch(/12000|supabase request/i);
  });

  it('tells an existing address to sign in', () => {
    const result = partnerSignupFailureField('User already registered');
    expect(result.field).toBe('email');
    expect(result.message).toBe(PARTNER_EXISTING_ACCOUNT_SIGN_IN);
  });

  it('puts a duplicate phone on the phone field', () => {
    const result = partnerSignupFailureField(
      'duplicate key value violates unique constraint "supplier_profiles_contact_phone_norm_unique"'
    );
    expect(result.field).toBe('phoneNumber');
    expect(result.message).toMatch(/phone number/i);
  });
});
