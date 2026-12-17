/**
 * Supplier-facing business verification.
 * A verified business stays verified when payout setup is still separate.
 * Open provider requirements still need the supplier's action.
 */

import { humanizeConnectRequirements } from './connect-requirement-labels';
import type { OnboardingProgressProfile } from './supplier-onboarding-progress';
import { stripeRecipientSupplierRequirements } from '../../supabase/functions/_shared/stripe-recipient-verification';

export type SupplierVerificationStatus =
  | 'not_verified'
  | 'action_required'
  | 'verification_pending'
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
    next: 'Start when you are ready. You can return at any time.',
    actionLabel: 'Start verification',
  },
  action_required: {
    title: 'Not verified',
    summary: 'We need some additional information to complete your verification.',
    next: 'Continue to send the missing details.',
    actionLabel: 'Continue',
  },
  verification_pending: {
    title: 'Not verified',
    summary: 'Your application is under review.',
    next: 'This page updates when the review is finished. No action is needed right now.',
    actionLabel: null,
  },
  verified: {
    title: 'Verified',
    summary: 'Your business is verified.',
    next: 'Nothing else is needed for business verification.',
    actionLabel: null,
  },
};

function plain(label: string): string {
  return label.replace(/Stripe /g, '').replace(/terms of service/i, 'payout terms');
}

export function supplierVerificationState(
  profile: SupplierVerificationProfile | null | undefined
): SupplierVerificationView {
  const row = profile ?? {};
  const company = (row.verification_status ?? '').trim().toLowerCase();
  const feedback = (row.business_verification_feedback ?? '').trim();
  const due = stripeRecipientSupplierRequirements(row);
  const requirements = humanizeConnectRequirements(due).map(plain);
  if (feedback && (company === 'rejected' || company === 'pending')) requirements.unshift(feedback);
  const hasAccount = Boolean(row.stripe_connected_account_id?.trim());
  const details = row.connect_details_submitted === true;
  const connectStatus = (row.connect_onboarding_status ?? '').trim().toLowerCase();
  const companyVerified = company === 'verified';

  const submittedForReview = Boolean((row.verification_submitted_at ?? '').trim());
  const started =
    company === 'verified' ||
    company === 'rejected' ||
    (company === 'pending' && submittedForReview) ||
    Boolean((row.company_legal_name ?? '').trim()) ||
    hasAccount ||
    details;

  const providerNeedsInput =
    due.length > 0 ||
    Boolean(feedback) ||
    company === 'rejected';

  const providerOpen =
    due.length > 0 || connectStatus === 'restricted' || connectStatus === 'rejected';

  const waitingOnReview =
    submittedForReview &&
    !feedback &&
    due.length === 0 &&
    !providerOpen &&
    (company === 'pending' || (hasAccount && !companyVerified));

  let status: SupplierVerificationStatus;
  // A committed approval stays verified through Stripe's temporary review and a stale payout mirror.
  if (companyVerified && due.length === 0 && !feedback) status = 'verified';
  else if (waitingOnReview) status = 'verification_pending';
  else if (!started) status = 'not_verified';
  else if (providerNeedsInput || (companyVerified && due.length > 0)) {
    status = 'action_required';
  } else if (details || waitingOnReview || (submittedForReview && !feedback)) status = 'verification_pending';
  else status = 'action_required';

  const copy = COPY[status];
  return {
    status,
    title: copy.title,
    summary: status === 'action_required' && requirements.length > 0
      ? requirements.join(' · ')
      : status === 'verified'
        ? 'Your business is verified. Payouts stay subject to Traverion’s payout controls.'
        : copy.summary,
    next: copy.next,
    actionLabel: status === 'action_required' || status === 'not_verified' ? copy.actionLabel : null,
    requirements: status === 'action_required' ? requirements : [],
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
  const connectStatus = (row.connect_onboarding_status ?? '').trim().toLowerCase();
  const restricted = connectStatus === 'restricted' || connectStatus === 'rejected';
  const accountClosed = (row.connect_disabled_reason ?? '') === 'account_closed';
  const payoutsEnabled = row.connect_payouts_enabled === true && !accountClosed;
  const due = [
    ...(row.connect_requirements_currently_due ?? []),
    ...(row.connect_requirements_past_due ?? []),
  ].filter((item) => !/pending_verification/i.test(String(item)));
  const eligible =
    payoutsEnabled &&
    due.length === 0 &&
    connectStatus === 'complete' &&
    row.connect_details_submitted === true &&
    row.connect_account_livemode !== false;

  const accountOperational = view.status === 'verified';
  let accountKind: OperationalKind = 'closed';
  let accountDetail = 'Your account is not ready to operate on Traverion.';
  let accountAction: string | null = null;
  if (accountOperational) {
    accountKind = 'ready';
    accountDetail = 'Your account is verified and can operate on Traverion.';
  } else if (view.status === 'verification_pending') {
    accountKind = 'pending';
    accountDetail = 'Your application is under review.';
  } else if (view.status === 'action_required') {
    accountKind = restricted ? 'restricted' : 'action';
    accountDetail = view.requirements[0] || 'We need some additional information before the account can operate.';
    accountAction = 'Take action';
  } else {
    accountKind = 'action';
    accountDetail = 'Verification has not been completed.';
    accountAction = 'Take action';
  }

  const payoutsOperational = accountOperational && eligible && gatesOpen && !accountClosed;
  let payoutKind: OperationalKind = 'closed';
  let payoutDetail = 'Payouts are not available yet.';
  if (accountClosed) {
    payoutKind = 'closed';
    payoutDetail = 'This payout account is closed.';
  } else if (payoutsOperational) {
    payoutKind = 'ready';
    payoutDetail = 'Payouts can be sent to your account.';
  } else if (accountOperational && eligible && !gatesOpen) {
    payoutKind = 'closed';
    payoutDetail = 'Your payout account is approved. Payouts are not available yet.';
  } else if (view.status === 'verification_pending') {
    payoutKind = 'pending';
    payoutDetail = 'Payouts stay unavailable until verification is finished.';
  } else if (restricted) {
    payoutKind = 'restricted';
    payoutDetail = 'Payouts are unavailable until the account restriction is resolved.';
  } else if (view.status === 'action_required' || view.status === 'not_verified') {
    payoutKind = 'action';
    payoutDetail = 'Payouts are not available until verification is complete.';
  }

  return {
    account: {
      key: 'account',
      headline: accountOperational ? 'Verified' : 'Not verified',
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
