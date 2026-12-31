/**
 * Admin and partner Connect status. Empty Stripe requirement lists are not
 * treated as verification in progress when submission failed or the account
 * is missing, restricted, closed, or out of sync.
 */

export type ConnectStatusProfile = {
  stripe_connected_account_id?: string | null;
  connect_legacy_account_id?: string | null;
  connect_details_submitted?: boolean | null;
  connect_payouts_enabled?: boolean | null;
  connect_onboarding_status?: string | null;
  connect_disabled_reason?: string | null;
  connect_requirements_currently_due?: unknown;
  connect_requirements_past_due?: unknown;
  connect_account_livemode?: boolean | null;
  connect_last_synced_at?: string | null;
  connect_last_sync_error?: string | null;
  stripe_transfers_status?: string | null;
  verification_submitted_at?: string | null;
};

export type ConnectAdminStatusCode =
  | 'submission_pending'
  | 'submission_failed'
  | 'verification_in_progress'
  | 'additional_documents_required'
  | 'identity_verification_required'
  | 'bank_verification_required'
  | 'terms_acceptance_required'
  | 'account_restricted'
  | 'account_closed'
  | 'synchronization_failed'
  | 'ready_for_approval';

export type ConnectAdminStatus = {
  code: ConnectAdminStatusCode;
  label: string;
  explanation: string;
  supplierActionRequired: boolean;
  readyForApproval: boolean;
};

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

export function maskConnectAccountId(accountId: string | null | undefined): string | null {
  const id = (accountId ?? '').trim();
  if (!id) return null;
  if (id.length < 12) return `${id.slice(0, 4)}…`;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

export function isConnectAccountInaccessibleError(message: string | null | undefined): boolean {
  return /no such account|resource_missing|does not exist|does not have access to account|application access may have been revoked/i.test(
    message ?? ''
  );
}

export function redactStripeSecrets(message: string | null | undefined): string {
  return String(message ?? '')
    .replace(/sk_(live|test)_[A-Za-z0-9*]+/g, 'sk_$1_[redacted]')
    .replace(/rk_(live|test)_[A-Za-z0-9*]+/g, 'rk_$1_[redacted]');
}

export function connectRequirementKind(
  requirements: readonly string[]
): 'documents' | 'identity' | 'bank' | 'terms' | 'other' | null {
  if (requirements.length === 0) return null;
  if (requirements.some((item) => /tos_acceptance|terms_of_service/i.test(item))) return 'terms';
  if (requirements.some((item) => /external_account|bank/i.test(item))) return 'bank';
  if (requirements.some((item) => /verification\.document|identity|person.*verification/i.test(item))) {
    return 'identity';
  }
  if (requirements.some((item) => /document|verification/i.test(item))) return 'documents';
  return 'other';
}

export function classifyConnectAdminStatus(profile: ConnectStatusProfile | null | undefined): ConnectAdminStatus {
  const row = profile ?? {};
  const accountId = (row.stripe_connected_account_id ?? '').trim();
  const legacyId = (row.connect_legacy_account_id ?? '').trim();
  const disabled = (row.connect_disabled_reason ?? '').trim();
  const status = (row.connect_onboarding_status ?? '').trim().toLowerCase();
  const due = [...list(row.connect_requirements_currently_due), ...list(row.connect_requirements_past_due)];
  const supplierDue = due.filter((item) => !/pending_verification/i.test(item));
  const pendingOnly = due.length > 0 && supplierDue.length === 0;
  const syncError = (row.connect_last_sync_error ?? '').trim();
  const submitted = Boolean((row.verification_submitted_at ?? '').trim());

  if (disabled === 'account_closed' || status === 'rejected' && disabled === 'account_closed') {
    return {
      code: 'account_closed',
      label: 'Account closed',
      explanation: 'The Stripe connected account is closed and remains on the historical record.',
      supplierActionRequired: false,
      readyForApproval: false,
    };
  }
  if (syncError || disabled === 'sync_failed' || disabled === 'retained_account_unavailable') {
    return {
      code: 'synchronization_failed',
      label: 'Synchronization failed',
      explanation:
        syncError ||
        'Traverion could not retrieve the authoritative Stripe status. Refresh Stripe status before reviewing approval.',
      supplierActionRequired: false,
      readyForApproval: false,
    };
  }
  if (!accountId && (disabled === 'archived_non_live_connect_account' || legacyId)) {
    return {
      code: 'submission_failed',
      label: 'Stripe submission failed',
      explanation:
        'The retained Stripe account is not attached to this application, and Stripe has not received this submission.',
      supplierActionRequired: false,
      readyForApproval: false,
    };
  }
  if (!accountId) {
    return {
      code: submitted ? 'submission_pending' : 'submission_failed',
      label: submitted ? 'Stripe submission pending' : 'Stripe submission failed',
      explanation: submitted
        ? 'The application is saved. Stripe has not received a recipient account yet.'
        : 'No Stripe recipient account is attached to this application.',
      supplierActionRequired: false,
      readyForApproval: false,
    };
  }
  if (disabled && disabled !== 'requirements.pending_verification') {
    return {
      code: 'account_restricted',
      label: 'Account restricted',
      explanation: `Stripe restricted this account: ${disabled}.`,
      supplierActionRequired: supplierDue.length > 0,
      readyForApproval: false,
    };
  }
  const kind = connectRequirementKind(supplierDue);
  if (kind === 'terms') {
    return {
      code: 'terms_acceptance_required',
      label: 'Terms acceptance required',
      explanation: 'Stripe still needs the recipient agreement accepted.',
      supplierActionRequired: true,
      readyForApproval: false,
    };
  }
  if (kind === 'bank') {
    return {
      code: 'bank_verification_required',
      label: 'Bank verification required',
      explanation: 'Stripe still needs a bank account or bank verification.',
      supplierActionRequired: true,
      readyForApproval: false,
    };
  }
  if (kind === 'identity') {
    return {
      code: 'identity_verification_required',
      label: 'Identity verification required',
      explanation: 'Stripe still needs identity verification from the supplier.',
      supplierActionRequired: true,
      readyForApproval: false,
    };
  }
  if (kind === 'documents' || kind === 'other') {
    return {
      code: 'additional_documents_required',
      label: 'Additional documents required',
      explanation: `Stripe still requires: ${supplierDue.join(', ')}.`,
      supplierActionRequired: true,
      readyForApproval: false,
    };
  }
  if (
    accountId &&
    row.connect_details_submitted === true &&
    row.connect_payouts_enabled === true &&
    status === 'complete' &&
    row.connect_account_livemode === true &&
    due.length === 0 &&
    !disabled
  ) {
    return {
      code: 'ready_for_approval',
      label: 'Ready for administrator approval',
      explanation: 'Stripe verification is complete. Administrator approval can proceed.',
      supplierActionRequired: false,
      readyForApproval: true,
    };
  }
  if (pendingOnly || row.connect_details_submitted === true) {
    return {
      code: 'verification_in_progress',
      label: 'Stripe verification in progress',
      explanation: 'Stripe is reviewing the submitted recipient details.',
      supplierActionRequired: false,
      readyForApproval: false,
    };
  }
  return {
    code: 'submission_pending',
    label: 'Stripe submission pending',
    explanation: 'The recipient account exists, but Stripe has not accepted the submitted details yet.',
    supplierActionRequired: false,
    readyForApproval: false,
  };
}

export function supplierConnectActionCopy(profile: ConnectStatusProfile | null | undefined): {
  title: string;
  body: string;
  actionLabel: string | null;
} | null {
  const status = classifyConnectAdminStatus(profile);
  if (!status.supplierActionRequired) {
    if (status.code === 'submission_failed' || status.code === 'synchronization_failed') {
      return {
        title: 'Verification needs attention',
        body: 'Traverion could not finish sending this application to Stripe. Your saved details are unchanged. Open the application and submit again if asked.',
        actionLabel: 'Review application',
      };
    }
    return null;
  }
  return {
    title: status.label,
    body: `${status.explanation} Update only the requested detail. The rest of the application stays in place.`,
    actionLabel: 'Update requested details',
  };
}
