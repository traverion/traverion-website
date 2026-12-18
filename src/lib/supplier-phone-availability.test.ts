import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalizePhoneNumber } from './phoneNormalize';
import {
  PHONE_ALREADY_IN_USE,
  contactPhoneContinueReady,
  isDuplicatePhoneConstraint,
  phoneFieldMessage,
  shouldApplyPhoneCheck,
  shouldApplyPhoneSave,
} from './supplier-phone-availability';

describe('supplier phone availability', () => {
  it('stores Finnish numbers with and without the leading zero as the same E.164', () => {
    expect(normalizePhoneNumber('040 123 4567')).toBe('+358401234567');
    expect(normalizePhoneNumber('40 123 4567', 'FI')).toBe('+358401234567');
    expect(normalizePhoneNumber('+358401234567')).toBe('+358401234567');
    expect(normalizePhoneNumber('+358 (0)40 1234567')).toBe('+358401234567');
    expect(normalizePhoneNumber('00358401234567')).toBe('+358401234567');
    expect(normalizePhoneNumber('0501234567')).toBe('+358501234567');
    expect(normalizePhoneNumber('501234567', 'FI')).toBe('+358501234567');
  });

  it('clears a duplicate once the latest number is available', () => {
    expect(phoneFieldMessage({ phase: 'taken', e164: '+358401111111' })).toBe(PHONE_ALREADY_IN_USE);
    expect(PHONE_ALREADY_IN_USE).not.toMatch(/try again/i);
    expect(phoneFieldMessage({ phase: 'editing' })).toBeNull();
    expect(phoneFieldMessage({ phase: 'checking', e164: '+358409999999' })).toBeNull();
    expect(
      contactPhoneContinueReady({
        formatOk: true,
        e164: '+358409999999',
        savedE164: '+358401111111',
        phase: 'available',
        checkedE164: '+358409999999',
      })
    ).toBe(true);
  });

  it('keeps Continue disabled for a duplicate and for an unchecked number', () => {
    expect(
      contactPhoneContinueReady({
        formatOk: true,
        e164: '+358401111111',
        savedE164: '',
        phase: 'taken',
        checkedE164: '+358401111111',
      })
    ).toBe(false);
    expect(
      contactPhoneContinueReady({
        formatOk: true,
        e164: '+358409999999',
        savedE164: '',
        phase: 'editing',
      })
    ).toBe(false);
    expect(
      contactPhoneContinueReady({
        formatOk: true,
        e164: '+358401234567',
        savedE164: '+358401234567',
        phase: 'editing',
      })
    ).toBe(true);
  });

  it('ignores a stale availability response and a stale save', () => {
    expect(
      shouldApplyPhoneCheck({
        startedEpoch: 2,
        currentEpoch: 3,
        requestedE164: '+358401111111',
        currentE164: '+358409999999',
      })
    ).toBe(false);
    expect(
      shouldApplyPhoneCheck({
        startedEpoch: 4,
        currentEpoch: 4,
        requestedE164: '+358409999999',
        currentE164: '+358409999999',
      })
    ).toBe(true);
    expect(
      shouldApplyPhoneSave({
        startedEpoch: 1,
        currentEpoch: 2,
        attemptedE164: '+358401111111',
        currentE164: '+358409999999',
      })
    ).toBe(false);
    expect(
      shouldApplyPhoneSave({
        startedEpoch: 2,
        currentEpoch: 2,
        attemptedE164: null,
        currentE164: '+358409999999',
      })
    ).toBe(true);
  });

  it('recognizes the database uniqueness failure without a retry prompt', () => {
    expect(isDuplicatePhoneConstraint('duplicate key value violates unique constraint "supplier_profiles_contact_phone_norm_unique"')).toBe(true);
    expect(isDuplicatePhoneConstraint('network down')).toBe(false);
  });

  it('checks the latest number from the contact step and keeps the error under the input', () => {
    const flow = readFileSync('src/components/supplier/SupplierOnboardingFlow.tsx', 'utf8');
    const contactStart = flow.indexOf("{screen === 'contact' ? (");
    const contact = flow.slice(contactStart, flow.indexOf("{screen === 'documents'", contactStart));
    expect(flow).toContain('isSupplierContactPhoneAvailable');
    expect(flow).toContain('PHONE_ALREADY_IN_USE');
    expect(flow).toContain('shouldApplyPhoneCheck');
    expect(flow).toContain('shouldApplyPhoneSave');
    expect(flow).toContain('}, 500);');
    expect(contact).toContain('phoneMessage');
    expect(contact).toContain('beginPhoneEdit');
    expect(contact).toContain('Checking availability');
    expect(contact).toContain('Try again');
    expect(contact).not.toContain('supplier-onboarding-error');
    const banner = flow.slice(flow.indexOf('supplier-onboarding-error'), flow.indexOf('supplier-onboarding-error') + 700);
    expect(banner).toContain("errorRetry === 'draft'");
  });
});