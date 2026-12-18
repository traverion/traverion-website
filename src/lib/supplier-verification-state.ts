/**
 * Supplier-facing verification.
 * One decision, from the submitted application and staff actions.
 * Live Stripe requirement lists are not part of this decision.
 */

import type { OnboardingProgressProfile } from './supplier-onboarding-progress';

export type SupplierVerificationStatus =
  | 'not_verified'
  | 'action_required'
  | 'pending'
  | 'verified';

export type SupplierVerificationProfile = OnboardingProgressProfile & {
  connect_account_livemode?: boolean | null;
};

export type SupplierVerificationView = {
  status: SupplierVerificationStatus;
  title: string;
  summary: string;
  next: string;
  actionLabel: string | null;
  requirements: string[];
};

const COPY: Record<SupplierVerificationStatus, { title: string; summary: string; next: string; actionLabel: string | null }> = {
  not_verified: {
    title: 'Not verified',
    summary: 'Verification has not been completed.',
    next: 'Continue from the step you saved. You can return at any time.',
    actionLabel: 'Continue',
  },
  action_required: {
    title: 'Action required',
    summary: 'Traverion asked for a correction.',
    next: 'Update the requested detail. Everything else you already submitted stays in place.',
    actionLabel: 'Update application',
  },
  pending: {
    title: 'Pending',
    summary: 'Your application is under review.',
    next: 'No action is needed. This status stays in place while verification is processed.',
    actionLabel: null,
  },
  verified: {
    title: 'Verified',
    summary: 'Your business is verified.',
    next: 'Nothing else is needed for business verification.',
    actionLabel: null,
  },
};

export type SupplierFacingVerification = {
  state: SupplierVerificationStatus;
  explanation: string | null;
};

/**
 * Authoritative supplier-facing state.
 * Stripe requirement arrays, payout capability, and sync snapshots are ignored.
 * A verified approval is not downgraded by a later incomplete provider response.
 */
export function supplierFacingVerification(
  profile: SupplierVerificationProfile | null | undefined
): SupplierFacingVerification {
  const row = profile ?? {};
  const company = (row.verification_status ?? '').trim().toLowerCase();
  const feedback = (row.business_verification_feedback ?? '').trim();
  const submitted = Boolean((row.verification_submitted_at ?? '').trim());
  if (company === 'verified') return { state: 'verified', explanation: null };
  if (company === 'rejected') {
    return {
      state: 'not_verified',
      explanation: feedback || 'The application was not approved.',
    };
  }
  if (submitted && feedback) return { state: 'action_required', explanation: feedback };
  if (submitted) return { state: 'pending', explanation: null };
  return { state: 'not_verified', explanation: null };
}

export function supplierVerificationState(
  profile: SupplierVerificationProfile | null | undefined
): SupplierVerificationView {
  const facing = supplierFacingVerification(profile);
  const copy = COPY[facing.state];
  const explanation = facing.explanation;
  const submitted = Boolean((profile?.verification_submitted_at ?? '').trim());
  const started = submitted || Boolean((profile?.company_legal_name ?? '').trim()) || Boolean(profile?.setup_progress?.screen);
  return {
    status: facing.state,
    title: copy.title,
    summary:
      facing.state === 'verified'
        ? 'Your business is verified. Payouts stay subject to Traverion’s payout controls.'
        : explanation || copy.summary,
    next: copy.next,
    actionLabel:
      facing.state === 'pending' || facing.state === 'verified'
        ? null
        : facing.state === 'not_verified' && !started
          ? 'Start verification'
          : copy.actionLabel,
    requirements: [],
  };
}

/** Payout sending is separate from verification. Closed gates are never described as active payouts. */
export function payoutAvailabilityCopy(
  status: SupplierVerificationStatus,
  gatesOpen: boolean,
  accountClosed = false
): string {
  if (accountClosed) return 'This payout account is closed.';
  if (status !== 'verified') return 'Payouts are not available until verification is complete.';
  if (gatesOpen) return 'Payouts can be sent to your account.';
  return 'Your payout account is approved. Payouts are not available yet.';
}

export type OperationalKind = 'ready' | 'pending' | 'restricted' | 'action' | 'closed';

/** Dot color only. Does not decide whether an account or payout is operational. */
export function partnerStatusDotTone(kind: OperationalKind): 'ready' | 'pending' | 'alert' {
  if (kind === 'ready') return 'ready';
  if (kind === 'pending') return 'pending';
  return 'alert';
}

export function partnerStatusDotClass(kind: OperationalKind): string {
  const tone = partnerStatusDotTone(kind);
  if (tone === 'ready') return 'partner-ops__dot partner-ops__dot--ready';
  if (tone === 'pending') return 'partner-ops__dot partner-ops__dot--pending';
  return 'partner-ops__dot partner-ops__dot--alert';
}

export type OperationalIndicator = {
  key: 'account' | 'payouts';
  headline: string;
  detail: string;
  operational: boolean;
  kind: OperationalKind;
  /** Set only when the supplier can resolve the requirement. */
  actionLabel: string | null;
};

/**
 * Account operational: verification has passed and the account may operate.
 * Payouts operational: that account can also receive payouts, and platform payout gates are open.
 */
export function supplierOperationalIndicators(
  profile: SupplierVerificationProfile | null | undefined,
  gatesOpen: boolean
): { account: OperationalIndicator; payouts: OperationalIndicator } {
  const view = supplierVerificationState(profile);
  const row = profile ?? {};
  const accountClosed = (row.connect_disabled_reason ?? '') === 'account_closed';
  const payoutsEnabled = row.connect_payouts_enabled === true && !accountClosed;
  const eligible =
    payoutsEnabled &&
    row.connect_details_submitted === true &&
    row.connect_account_livemode !== false;

  const accountOperational = view.status === 'verified';
  let accountKind: OperationalKind = 'closed';
  let accountDetail = view.summary;
  let accountAction: string | null = null;
  if (accountOperational) {
    accountKind = 'ready';
    accountDetail = 'Your account is verified and can operate on Traverion.';
  } else if (view.status === 'pending') {
    accountKind = 'pending';
    accountDetail = 'Your application is under review.';
  } else if (view.status === 'action_required') {
    accountKind = 'action';
    accountDetail = view.summary;
    accountAction = 'Update application';
  } else {
    accountKind = 'action';
    accountDetail = view.summary;
    accountAction = view.actionLabel;
  }

  const payoutsOperational = accountOperational && eligible && gatesOpen && !accountClosed;
  let payoutKind: OperationalKind = 'closed';
  let payoutDetail = 'Payouts are not available yet.';
  if (!accountOperational) {
    payoutKind = view.status === 'pending' ? 'pending' : 'closed';
    payoutDetail = '';
  } else if (accountClosed) {
    payoutKind = 'closed';
    payoutDetail = 'This payout account is closed.';
  } else if (payoutsOperational) {
    payoutKind = 'ready';
    payoutDetail = 'Payouts can be sent to your account.';
  } else if (eligible && !gatesOpen) {
    payoutKind = 'closed';
    payoutDetail = 'Your payout account is approved. Payouts are not available yet.';
  } else {
    payoutKind = 'closed';
    payoutDetail = 'Payouts are not available yet.';
  }

  return {
    account: {
      key: 'account',
      headline: view.title,
      detail: accountDetail,
      operational: accountOperational,
      kind: accountKind,
      actionLabel: accountAction,
    },
    payouts: {
      key: 'payouts',
      headline: payoutsOperational ? 'Payouts operational' : 'Payouts not operational',
      detail: payoutDetail,
      operational: payoutsOperational,
      kind: payoutKind,
      actionLabel: null,
    },
  };
}

export type SupplierBankAccountCopy = {
  status: 'on_file' | 'connected' | 'unconfirmed' | 'not_added';
  number: string | null;
  label: string;
};

/** Never invent an account number, and never call a bare connection approved. */
export function supplierBankAccountCopy(
  profile: SupplierVerificationProfile & { payout_iban?: string | null; payout_iban_last4?: string | null } | null | undefined
): SupplierBankAccountCopy {
  const iban = (profile?.payout_iban ?? '').replace(/\s+/g, '');
  const last4 = (profile?.payout_iban_last4 ?? '').replace(/\s+/g, '');
  if (/^[0-9A-Za-z]{4}$/.test(last4) && iban.length < 8) {
    return { status: 'on_file', number: `•••• ${last4}`, label: `•••• ${last4}` };
  }
  if (iban.length >= 8) {
    return {
      status: 'on_file',
      number: `${iban.slice(0, 4)} •••• ${iban.slice(-4)}`,
      label: `${iban.slice(0, 4)} •••• ${iban.slice(-4)}`,
    };
  }
  if ((profile?.connect_disabled_reason ?? '') === 'account_closed') {
    return { status: 'unconfirmed', number: null, label: 'Closed' };
  }
  const verified = supplierVerificationState(profile).status === 'verified';
  if (verified && profile?.connect_payouts_enabled === true) {
    return { status: 'connected', number: null, label: 'Connected' };
  }
  if (profile?.stripe_connected_account_id?.trim()) {
    return { status: 'unconfirmed', number: null, label: 'Not confirmed' };
  }
  return { status: 'not_added', number: null, label: 'Not added' };
}
