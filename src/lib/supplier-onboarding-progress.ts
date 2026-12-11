/**
 * Server-backed onboarding progress.
 * Status labels come from Traverion verification and Stripe requirement keys only.
 */

import { humanizeConnectRequirements } from './connect-requirement-labels';
import { onboardingScreenForRequirement, requirementTargetsDocuments } from './identity-requirements';
import type { SupplierOnboardingScreenId } from './supplier-onboarding-steps';
import {
  SUPPLIER_ONBOARDING_SCREENS,
  onboardingOverallStep,
  supplierOnboardingScreen,
  visibleSupplierOnboardingScreens,
} from './supplier-onboarding-steps';
import {
  stripeRecipientSupplierRequirements,
  stripeRecipientVerificationComplete,
} from '../../supabase/functions/_shared/stripe-recipient-verification';
import { PARTNER_APP_BASE } from './partnerPortalPaths';

export type OnboardingLaneStatus =
  | 'not_started'
  | 'saved'
  | 'action_required'
  | 'submitted'
  | 'pending_verification'
  | 'verified'
  | 'rejected';

export const ONBOARDING_LANE_LABEL: Record<OnboardingLaneStatus, string> = {
  not_started: 'Not started',
  saved: 'Saved',
  action_required: 'Action required',
  submitted: 'Submitted',
  pending_verification: 'Pending verification',
  verified: 'Verified',
  rejected: 'Rejected',
};

export type OnboardingProgressProfile = {
  verification_status?: string | null;
  verification_submitted_at?: string | null;
  business_verification_feedback?: string | null;
  company_legal_name?: string | null;
  company_registration_document_path?: string | null;
  stripe_connected_account_id?: string | null;
  connect_details_submitted?: boolean | null;
  connect_payouts_enabled?: boolean | null;
  connect_onboarding_status?: string | null;
  connect_requirements_currently_due?: string[] | null;
  connect_requirements_past_due?: string[] | null;
  connect_account_livemode?: boolean | null;
  payout_iban?: string | null;
  payout_wizard_draft?: {
    step?: string;
    rep?: { first_name?: string; last_name?: string };
    tos_accepted_intent?: boolean;
    markers?: { representativeSavedAt?: string | null; bankSavedAt?: string | null };
  } | null;
  setup_progress?: { screen?: string | null; exited?: boolean | null } | null;
};

export type OnboardingLane = {
  status: OnboardingLaneStatus;
  detail: string;
};

export type SupplierOnboardingSnapshot = {
  company: OnboardingLane;
  identity: OnboardingLane;
  payout: OnboardingLane;
  requirements: string[];
  nextScreen: SupplierOnboardingScreenId;
  nextAction: string;
  actionable: boolean;
};

function dueKeys(profile: OnboardingProgressProfile): string[] {
  return [
    ...(profile.connect_requirements_currently_due ?? []),
    ...(profile.connect_requirements_past_due ?? []),
  ].map(String);
}

function matches(keys: string[], pattern: RegExp): boolean {
  return keys.some((key) => pattern.test(key));
}

const EARLY_ONBOARDING_SCREENS = new Set<SupplierOnboardingScreenId>([
  'company',
  'address',
  'contact',
  'documents',
]);

const SENSITIVE_SETUP_KEYS = new Set([
  'iban',
  'payout_iban',
  'payout_bic',
  'rep_dob',
  'dob',
  'date_of_birth',
  'representative_date_of_birth',
]);

function bookmarkedScreen(row: OnboardingProgressProfile): SupplierOnboardingScreenId | null {
  const raw = row.setup_progress?.screen;
  if (typeof raw !== 'string') return null;
  return SUPPLIER_ONBOARDING_SCREENS.some((screen) => screen.id === raw)
    ? (raw as SupplierOnboardingScreenId)
    : null;
}

/** Keep a saved screen, and never copy bank numbers or dates of birth into setup progress. */
export function mergeSupplierSetupProgress(
  server: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const base = server && !Array.isArray(server) ? server : {};
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    if (!SENSITIVE_SETUP_KEYS.has(key)) merged[key] = value;
  }
  for (const [key, value] of Object.entries(incoming)) {
    if (SENSITIVE_SETUP_KEYS.has(key) || value === undefined) continue;
    merged[key] = value;
  }
  if (typeof incoming.screen !== 'string' && typeof base.screen === 'string') merged.screen = base.screen;
  return merged;
}

/** Another tab or device saved later than the row this write was based on. */
export function setupProgressIsStale(
  serverUpdatedAt: string | null | undefined,
  basedOn: string | null | undefined
): boolean {
  if (!basedOn || !serverUpdatedAt) return false;
  const serverMs = Date.parse(serverUpdatedAt);
  const baseMs = Date.parse(basedOn);
  if (!Number.isFinite(serverMs) || !Number.isFinite(baseMs)) return false;
  return serverMs > baseMs;
}

/** Apply a newer saved step only when this tab has nothing unsent. */
export function remoteOnboardingScreenShouldApply(input: {
  remoteUpdatedAt: string | null;
  localUpdatedAt: string | null;
  remoteScreen: string | null;
  localScreen: string | null;
  dirty: boolean;
}): boolean {
  if (input.dirty) return false;
  if (!input.remoteScreen || input.remoteScreen === input.localScreen) return false;
  const remote = Date.parse(input.remoteUpdatedAt ?? '');
  if (!Number.isFinite(remote)) return false;
  const local = Date.parse(input.localUpdatedAt ?? '');
  if (!Number.isFinite(local)) return true;
  return remote > local;
}

export function supplierOnboardingSnapshot(
  profile: OnboardingProgressProfile | null | undefined
): SupplierOnboardingSnapshot {
  const row = profile ?? {};
  const keys = dueKeys(row);
  const labels = humanizeConnectRequirements(keys);
  const companyStatus = (row.verification_status ?? '').trim().toLowerCase();
  const submittedForReview = Boolean((row.verification_submitted_at ?? '').trim());
  const hasAccount = Boolean(row.stripe_connected_account_id?.trim());
  const detailsSubmitted = row.connect_details_submitted === true;
  const payoutsEnabled = row.connect_payouts_enabled === true;
  const rep = row.payout_wizard_draft?.rep;
  const hasName = Boolean(rep?.first_name?.trim() && rep?.last_name?.trim());
  const identityDue = matches(keys, /director|dob|first_name|last_name|owner|representative|verification\.document|primary_verification/);
  const bankDue = matches(keys, /external_account|bank_account/);
  const termsDue = matches(keys, /tos_acceptance|terms_of_service/);
  const identityLabel = humanizeConnectRequirements(
    keys.filter((key) => /director|dob|first_name|last_name|owner|representative|verification\.document|primary_verification/i.test(key))
  )[0];
  const payoutLabel = humanizeConnectRequirements(
    keys.filter((key) => /external_account|bank_account|tos_acceptance|terms_of_service/i.test(key))
  )[0];

  const company: OnboardingLane =
    companyStatus === 'verified'
      ? { status: 'verified', detail: 'Company record approved' }
      : companyStatus === 'rejected'
        ? { status: 'rejected', detail: 'Update the company record' }
        : companyStatus === 'pending' && submittedForReview
          ? {
              status: (row.business_verification_feedback ?? '').trim() ? 'action_required' : 'pending_verification',
              detail: (row.business_verification_feedback ?? '').trim()
                ? 'Update the company record'
                : 'Waiting for review',
            }
          : row.company_legal_name?.trim()
            ? { status: 'saved', detail: 'Company details saved' }
            : { status: 'not_started', detail: 'Add the company' };

  const identity: OnboardingLane = !hasAccount
    ? { status: 'not_started', detail: 'Identity has not been sent' }
    : identityDue
      ? { status: 'action_required', detail: identityLabel ?? 'Identity details required' }
      : detailsSubmitted || payoutsEnabled
        ? {
            status: payoutsEnabled ? 'verified' : 'pending_verification',
            detail: payoutsEnabled ? 'Identity accepted' : 'Waiting for review',
          }
        : hasName || row.payout_wizard_draft?.markers?.representativeSavedAt
          ? { status: 'saved', detail: 'Identity saved on this account' }
          : { status: 'not_started', detail: 'Identity has not been sent' };

  const payout: OnboardingLane = !hasAccount
    ? { status: 'not_started', detail: 'Payout account has not been started' }
    : bankDue || termsDue
      ? { status: 'action_required', detail: payoutLabel ?? 'Payout details required' }
      : payoutsEnabled
        ? { status: 'verified', detail: 'Payout account verified' }
        : detailsSubmitted || row.payout_wizard_draft?.markers?.bankSavedAt
          ? { status: 'pending_verification', detail: 'Waiting for review' }
          : { status: 'saved', detail: 'No payout requirement is open' };

  const bookmark = bookmarkedScreen(row);
  let nextScreen: SupplierOnboardingScreenId = 'status';
  if (company.status === 'rejected' || company.status === 'action_required') nextScreen = 'documents';
  else if (identity.status === 'action_required') {
    const personFields = keys.some((key) =>
      /director|dob|first_name|last_name|owner|representative|given_name|surname|date_of_birth/i.test(key) &&
      !requirementTargetsDocuments(key)
    );
    const documentKey = keys.find((key) => requirementTargetsDocuments(key));
    nextScreen = personFields ? 'person' : documentKey ? onboardingScreenForRequirement(documentKey) : 'person';
  } else if (bankDue) nextScreen = 'bank';
  else if (termsDue) nextScreen = 'status';
  else if (company.status === 'not_started') {
    nextScreen = bookmark && EARLY_ONBOARDING_SCREENS.has(bookmark) ? bookmark : 'company';
  } else if (company.status === 'saved') {
    nextScreen = bookmark ?? 'documents';
  }

  const actionable =
    company.status === 'not_started' ||
    company.status === 'saved' ||
    company.status === 'rejected' ||
    company.status === 'action_required' ||
    identity.status === 'action_required' ||
    payout.status === 'action_required';

  const nextAction = actionable
    ? nextScreen === 'company'
      ? company.detail
      : nextScreen === 'documents'
        ? 'Update the registration document'
        : (identity.status === 'action_required' ? identity.detail : payout.detail)
    : 'Verification pending';

  return {
    company,
    identity,
    payout,
    requirements: labels,
    nextScreen,
    nextAction,
    actionable,
  };
}

/** Confirmed lanes may say setup is complete. A pending review must not. */
export function supplierSetupCompletionCopy(
  verified: boolean,
  pendingTitle: string,
  pendingMessage: string,
): { title: string; message: string } {
  if (verified) {
    return {
      title: 'Setup completed!',
      message: 'Your company, identity, and payout details are confirmed.',
    };
  }
  return { title: pendingTitle, message: pendingMessage };
}

export function onboardingLanesVerified(snapshot: SupplierOnboardingSnapshot): boolean {
  return (
    snapshot.company.status === 'verified' &&
    snapshot.identity.status === 'verified' &&
    snapshot.payout.status === 'verified'
  );
}

/** Sidebar and dashboard label. A verified account is not unfinished setup. */
export function supplierSetupMenuLabel(snapshot: SupplierOnboardingSnapshot): string | null {
  if (onboardingLanesVerified(snapshot)) return null;
  if (!snapshot.actionable) return 'Verification pending';
  return snapshot.nextAction;
}

export type SupplierSetupProgressSummary = {
  index: number;
  total: number;
  title: string;
};

/** Step counter for the saved screen. Hidden once setup is no longer something the partner can continue. */
export function supplierSetupProgressSummary(
  profile: OnboardingProgressProfile | null | undefined
): SupplierSetupProgressSummary | null {
  if (!supplierSetupResumeHref(profile)) return null;
  const screen = supplierOnboardingSnapshot(profile).nextScreen;
  const visible = visibleSupplierOnboardingScreens({
    isCompany: true,
    hasRegistrationFile: false,
    businessRejected: false,
    identityOpen: true,
    owns: false,
    share: null,
    others: null,
    hasExtraOwner: false,
    bankOpen: true,
    termsOpen: false,
  });
  const step = onboardingOverallStep(visible, screen);
  return { ...step, title: supplierOnboardingScreen(screen).title };
}

export type PartnerOnboardingPresence =
  | {
      kind: 'setup';
      href: string;
      progress: SupplierSetupProgressSummary;
      action: string;
    }
  | { kind: 'pending'; title: 'Verification pending'; detail: string }
  | { kind: 'clear' };

/** Incomplete setup can be continued. A submitted review is pending. An approval clears every reminder. */
export function partnerOnboardingPresence(
  profile: OnboardingProgressProfile | null | undefined
): PartnerOnboardingPresence {
  if (!profile) return { kind: 'clear' };
  const href = supplierSetupResumeHref(profile);
  const progress = supplierSetupProgressSummary(profile);
  if (href && progress) {
    return { kind: 'setup', href, progress, action: 'Continue setup' };
  }
  const snapshot = supplierOnboardingSnapshot(profile);
  if (supplierSetupMenuLabel(snapshot) === 'Verification pending') {
    return {
      kind: 'pending',
      title: 'Verification pending',
      detail: 'Your application is under review. You can keep using the dashboard.',
    };
  }
  return { kind: 'clear' };
}

/** Where setup continues. A submitted recipient stays on Home while Stripe and Traverion review it. */
export function supplierSetupResumeHref(profile: OnboardingProgressProfile | null | undefined): string | null {
  if (!profile) return `${PARTNER_APP_BASE}/onboarding?phase=business&screen=company`;
  const status = (profile.verification_status ?? '').trim().toLowerCase();
  const submitted = Boolean((profile.verification_submitted_at ?? '').trim());
  const feedback = Boolean((profile.business_verification_feedback ?? '').trim());
  const hasAccount = Boolean(profile.stripe_connected_account_id?.trim());
  const supplierDue = stripeRecipientSupplierRequirements(profile);
  if (submitted && !hasAccount && status !== 'rejected' && !feedback) return null;
  if (submitted && status !== 'rejected' && status !== 'verified' && !feedback && supplierDue.length === 0) return null;
  if (status === 'verified' && !feedback && stripeRecipientVerificationComplete(profile)) return null;
  if (hasAccount && status === 'verified' && !feedback && supplierDue.length === 0) return null;
  const agreementDue = supplierDue.some((key) => /terms_of_service|tos_acceptance/i.test(key));
  const snapshot = supplierOnboardingSnapshot(profile);
  const next = agreementDue
    ? 'status'
    : snapshot.nextScreen === 'status' && status === 'verified'
      ? 'bank'
      : snapshot.nextScreen;
  const phase = supplierOnboardingScreen(next).phase;
  return `${PARTNER_APP_BASE}/onboarding?phase=${phase}&screen=${next}`;
}

/** The existing review step, including when Traverion already approved the company but Stripe still needs the agreement. */
export function supplierReviewSubmissionOpen(input: {
  screen: string;
  verificationStatus: string;
  submitted: boolean;
  correctionOpen: boolean;
  agreementDue: boolean;
  recipientMissing?: boolean;
}): boolean {
  if (input.screen !== 'status') return false;
  if (input.agreementDue) return true;
  const status = input.verificationStatus.trim().toLowerCase();
  if (status === 'verified') return false;
  if (input.recipientMissing && !input.submitted) return true;
  return !input.submitted || input.correctionOpen;
}
