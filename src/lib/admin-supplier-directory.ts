export type SupplierDirectoryTab = 'active' | 'pending' | 'rejected' | 'suspended' | 'archived';

export type SupplierPayoutStatus =
  | 'Connected'
  | 'Pending verification'
  | 'Restricted'
  | 'Disconnected'
  | 'Not connected';

export type SupplierDirectoryInput = {
  archivedAt?: string | null;
  suspendedAt?: string | null;
  verificationStatus?: string | null;
  email?: string | null;
  releasedEmail?: string | null;
  displayName?: string | null;
  legalName?: string | null;
  archiveReason?: string | null;
  hasConnectAccount?: boolean | null;
  connectPayoutsEnabled?: boolean | null;
  connectDetailsSubmitted?: boolean | null;
  connectDisabledReason?: string | null;
  connectOnboardingStatus?: string | null;
  connectRequirementsPastDue?: string[] | null;
};

export function supplierDirectoryTab(input: SupplierDirectoryInput): SupplierDirectoryTab {
  if (input.archivedAt) return 'archived';
  if (input.suspendedAt) return 'suspended';
  const verification = String(input.verificationStatus ?? '').trim().toLowerCase();
  if (verification === 'rejected') return 'rejected';
  if (verification === 'verified') return 'active';
  return 'pending';
}

export function supplierPayoutStatus(input: SupplierDirectoryInput): SupplierPayoutStatus {
  if (!input.hasConnectAccount) return 'Not connected';
  const disabled = String(input.connectDisabledReason ?? '').trim().toLowerCase();
  const onboarding = String(input.connectOnboardingStatus ?? '').trim().toLowerCase();
  if (disabled === 'account_closed' || onboarding === 'rejected') return 'Disconnected';
  if (disabled || (input.connectRequirementsPastDue ?? []).length > 0) return 'Restricted';
  if (input.connectPayoutsEnabled === true && input.connectDetailsSubmitted === true) return 'Connected';
  return 'Pending verification';
}

export function isConfirmedTestSupplier(input: SupplierDirectoryInput): boolean {
  const emails = [input.email, input.releasedEmail]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (emails.some((email) => email.endsWith('@traverion.invalid'))) return true;
  const reason = String(input.archiveReason ?? '').trim().toLowerCase();
  if (reason === 'test account' || reason === 'incomplete certification account') return true;
  const name = `${input.displayName ?? ''} ${input.legalName ?? ''}`.toLowerCase();
  return /\bp9\d{2,4}\b/.test(name) || name.includes('cert onboard') || name.includes('test supplier');
}

export function supplierVerificationLabel(status: string | null | undefined): string {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'verified') return 'Verified';
  if (value === 'rejected') return 'Rejected';
  if (value === 'pending') return 'Pending approval';
  if (!value || value === 'draft') return 'Not submitted';
  return status ?? 'Not submitted';
}

export function formatCommissionRate(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return '—';
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
}

export function stripeVerificationLabel(input: SupplierDirectoryInput): string {
  return supplierPayoutStatus(input);
}

export function manualPayoutVerificationLabel(status: string | null | undefined, payoutRail: string | null | undefined): string {
  const rail = String(payoutRail ?? '').trim().toLowerCase();
  if (!status && rail === 'stripe_connect') return 'Not used. This account is verified through Stripe.';
  if (!status) return 'Not submitted';
  return supplierVerificationLabel(status);
}

export function supplierClosureBlockers(input: {
  upcomingConfirmedBookings: number;
  outstandingMinor: number;
  activeHolds: number;
}): string[] {
  const blockers: string[] = [];
  if (input.upcomingConfirmedBookings > 0) blockers.push('Upcoming confirmed bookings are still open.');
  if (input.outstandingMinor > 0) blockers.push('Supplier earnings are still outstanding.');
  if (input.activeHolds > 0) blockers.push('A financial hold is still active.');
  return blockers;
}

export type SupplierAdminRole = 'owner' | 'finance' | 'support';

export function supplierProfileCapabilities(role: SupplierAdminRole) {
  return {
    viewFinance: role === 'owner' || role === 'finance',
    manageFinance: role === 'owner' || role === 'finance',
    manageAccount: role === 'owner',
    viewDiagnostics: role === 'owner',
    addNotes: true,
  };
}
