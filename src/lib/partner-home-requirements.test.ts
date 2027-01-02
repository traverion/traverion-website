import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { partnerHomeRequirements, stripeBankAccountConfigured } from './partner-home-requirements';

const verifiedReady = {
  verification_status: 'verified',
  contact_phone: '+358401234567',
  payout_iban_last4: null,
  stripe_connected_account_id: 'acct_live',
  connect_onboarding_status: 'complete',
  connect_payouts_enabled: true,
  connect_details_submitted: true,
  connect_requirements_currently_due: [],
  connect_requirements_past_due: [],
  stripe_transfers_status: 'active',
};

describe('partner home requirements', () => {
  it('hides the missing last-four warning when Stripe already has the bank account', () => {
    expect(stripeBankAccountConfigured(verifiedReady)).toBe(true);
    expect(partnerHomeRequirements(verifiedReady)).toEqual([]);
  });

  it('asks for payout details when the bank account is actually missing', () => {
    const items = partnerHomeRequirements({
      ...verifiedReady,
      connect_payouts_enabled: false,
      connect_onboarding_status: 'restricted',
      connect_requirements_currently_due: ['external_account'],
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('Complete your payout details');
    expect(items[0]?.actionLabel).toBe('Review payout details');
    expect(items[0]?.href).toBe('/partner/money?tab=settings');
    expect(items[0]?.kind).toBe('blocking');
    expect(JSON.stringify(items)).not.toMatch(/payout_iban_last4|external_account|payout account last four/);
  });

  it('does not treat missing last-four metadata as a supplier task when no bank action is due', () => {
    expect(
      partnerHomeRequirements({
        ...verifiedReady,
        payout_iban_last4: null,
        connect_requirements_currently_due: [],
      })
    ).toEqual([]);
  });

  it('maps outstanding Stripe requirements to supplier-facing copy and actions', () => {
    const items = partnerHomeRequirements({
      ...verifiedReady,
      connect_payouts_enabled: false,
      connect_requirements_currently_due: ['person.documents.primary_verification'],
    });
    expect(items[0]?.title).toBe('Representative identity document, front');
    expect(items[0]?.href).toContain('/partner/onboarding?');
    expect(items[0]?.actionLabel).toBe('Continue verification');
    expect(items[0]?.description).not.toContain('person.documents');
  });

  it('shows a contact phone requirement with a settings action', () => {
    const items = partnerHomeRequirements({ ...verifiedReady, contact_phone: '' });
    expect(items[0]?.title).toBe('Add a contact phone number');
    expect(items[0]?.href).toBe('/partner/settings');
    expect(items[0]?.kind).toBe('required');
  });

  it('uses a meaningful fallback for unknown requirement codes', () => {
    const items = partnerHomeRequirements({
      ...verifiedReady,
      connect_requirements_currently_due: ['configuration.recipient.unknown_future_field'],
    });
    expect(items[0]?.title).toBe('Additional information needed');
    expect(items[0]?.description).not.toContain('unknown_future_field');
    expect(items[0]?.href).toContain('/partner/onboarding?');
  });

  it('removes resolved requirements after the profile is synchronized', () => {
    const open = partnerHomeRequirements({
      ...verifiedReady,
      connect_payouts_enabled: false,
      connect_requirements_currently_due: ['external_account'],
    });
    expect(open).toHaveLength(1);
    expect(partnerHomeRequirements(verifiedReady)).toEqual([]);
  });

  it('marks pending Stripe review as in progress without asking for the same details again', () => {
    const items = partnerHomeRequirements({
      ...verifiedReady,
      connect_requirements_currently_due: ['person.documents.primary_verification.pending_verification'],
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe('in_progress');
    expect(items[0]?.title).toBe('Verification in progress');
    expect(items[0]?.href).toBe('/partner/verification');
  });

  it('keeps the Home dashboard on supplier-facing requirement cards', () => {
    const dashboard = readFileSync(resolve(__dirname, '../pages/supplier/SupplierDashboard.tsx'), 'utf8');
    expect(dashboard).toContain('partnerHomeRequirements');
    expect(dashboard).toContain('requirement.actionLabel');
    expect(dashboard).toContain('navigateSupplierUrl(requirement.href!)');
    expect(dashboard).not.toContain('payout account last four');
    expect(dashboard).not.toContain('Details to add later');
    expect(dashboard).not.toContain("rpc('supplier_onboarding_field_gaps'");
  });
});
