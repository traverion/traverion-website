import { describe, expect, it } from 'vitest';
import {
  isConfirmedTestSupplier,
  manualPayoutVerificationLabel,
  supplierClosureBlockers,
  supplierDirectoryTab,
  supplierPayoutStatus,
  supplierProfileCapabilities,
} from './admin-supplier-directory';

describe('Admin supplier directory classification', () => {
  it('keeps rejected suppliers out of Active', () => {
    expect(supplierDirectoryTab({ verificationStatus: 'rejected' })).toBe('rejected');
    expect(supplierDirectoryTab({ verificationStatus: 'verified' })).toBe('active');
    expect(supplierDirectoryTab({ verificationStatus: 'pending' })).toBe('pending');
    expect(supplierDirectoryTab({ verificationStatus: 'verified', archivedAt: '2026-12-01' })).toBe('archived');
  });

  it('does not treat a stored Stripe account id as connected', () => {
    expect(supplierPayoutStatus({ hasConnectAccount: true, connectPayoutsEnabled: false })).toBe('Pending verification');
    expect(
      supplierPayoutStatus({
        hasConnectAccount: true,
        connectPayoutsEnabled: false,
        connectDisabledReason: 'account_closed',
        connectOnboardingStatus: 'rejected',
      })
    ).toBe('Disconnected');
    expect(
      supplierPayoutStatus({
        hasConnectAccount: true,
        connectPayoutsEnabled: true,
        connectDetailsSubmitted: true,
      })
    ).toBe('Connected');
    expect(supplierPayoutStatus({ hasConnectAccount: false })).toBe('Not connected');
  });

  it('recognises confirmed certification accounts without treating Royal Nordic as a test account', () => {
    expect(isConfirmedTestSupplier({ displayName: 'P921 Test Supplier Oy', releasedEmail: 'p921@traverion.invalid' })).toBe(true);
    expect(isConfirmedTestSupplier({ displayName: 'Royal Nordic', email: 'royalnordicfi@gmail.com' })).toBe(false);
    expect(isConfirmedTestSupplier({ displayName: 'Royal Nordic', email: 'contact@royalnordic.fi' })).toBe(false);
  });

  it('explains an empty manual payout field on a Stripe Connect account', () => {
    expect(manualPayoutVerificationLabel(null, 'stripe_connect')).toBe(
      'Not used. This account is verified through Stripe.'
    );
    expect(supplierPayoutStatus({
      hasConnectAccount: true,
      connectPayoutsEnabled: true,
      connectDetailsSubmitted: true,
    })).toBe('Connected');
  });

  it('blocks closure when bookings, earnings, or holds remain', () => {
    expect(supplierClosureBlockers({ upcomingConfirmedBookings: 1, outstandingMinor: 43, activeHolds: 0 })).toEqual([
      'Upcoming confirmed bookings are still open.',
      'Supplier earnings are still outstanding.',
    ]);
    expect(supplierProfileCapabilities('support').viewFinance).toBe(false);
    expect(supplierProfileCapabilities('finance').manageAccount).toBe(false);
    expect(supplierProfileCapabilities('owner').viewDiagnostics).toBe(true);
  });
});
