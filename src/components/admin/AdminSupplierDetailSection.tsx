import { Loader2, FileText, ExternalLink } from 'lucide-react';
import { stripeRecipientVerificationBlockers } from '../../../supabase/functions/_shared/stripe-recipient-verification';

export type DetailProfile = Record<string, unknown>;

export type AdminReviewHistoryRow = {
  id: string;
  decision: string;
  feedback: string | null;
  before_status: string | null;
  after_status: string | null;
  actor_id: string | null;
  created_at: string;
};

export type AdminSupplierDetailPayload = {
  profile: DetailProfile;
  documents: {
    identity: { path: string; signedUrl: string | null } | null;
    company_registration: { path: string; signedUrl: string | null } | null;
  };
  representative?: {
    first_name: string | null;
    last_name: string | null;
    title: string | null;
    is_director: boolean;
    is_owner: boolean;
  } | null;
  agreements?: {
    supplier_terms_accepted: boolean;
    supplier_terms_version: string | null;
    recipient_agreement_accepted: boolean;
    recipient_recorded_on_stripe: boolean;
  } | null;
  reviewHistory?: AdminReviewHistoryRow[];
  onboardingJob?: {
    status: string | null;
    attempts: number | null;
    lastError: string | null;
    updatedAt: string | null;
    eligibleRetry: boolean;
  } | null;
  signedUrlExpiresInSeconds?: number;
};

export const ADMIN_SUPPLIER_DETAIL_SKIP = new Set([
  'identity_document_path',
  'company_registration_document_path',
  'business_logo_url',
]);

function maskedSensitiveValue(key: string, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const compact = value.replace(/\s+/g, '');
  if (key === 'payout_iban' && compact.length >= 8) {
    return `${compact.slice(0, 4)} •••• ${compact.slice(-4)}`;
  }
  if ((key === 'payout_bic' || key === 'tax_id' || key === 'vat_id' || key === 'payout_paypal_email') && compact.length > 4) {
    return `•••• ${compact.slice(-4)}`;
  }
  return null;
}

export function adminSupplierDetailFormatLabel(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function AdminSupplierDetailSection({
  loading,
  detail,
}: {
  loading: boolean;
  detail: AdminSupplierDetailPayload | null;
}) {
  if (loading) {
    return (
      <p className="text-sm text-ink-muted flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
        Loading profile…
      </p>
    );
  }
  if (!detail) return null;

  const hasDocs = Boolean(detail.documents.identity || detail.documents.company_registration);
  const stripeBlockers = stripeRecipientVerificationBlockers(detail.profile);

  return (
    <div className="space-y-4">
      <div className="tv-card p-3 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland mb-2">Stripe verification</p>
        {stripeBlockers.length === 0 ? (
          <p>Stripe has no open requirements. Business approval stays a separate decision. Payouts stay controlled separately.</p>
        ) : (
          <ul className="list-disc pl-4 text-ink-muted">
            {stripeBlockers.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {detail.documents.identity?.signedUrl ? (
          <a
            href={detail.documents.identity.signedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tv-btn-secondary text-xs h-8 px-3 inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden />
            Identity document
            <ExternalLink className="w-3 h-3 opacity-70" aria-hidden />
          </a>
        ) : null}
        {detail.documents.identity?.path && !detail.documents.identity.signedUrl ? (
          <span className="text-xs text-amber-900 bg-amber-50 ring-1 ring-amber-200/70 rounded-lg px-2.5 py-1.5">
            Identity file on file (could not sign URL)
          </span>
        ) : null}
        {detail.documents.company_registration?.signedUrl ? (
          <a
            href={detail.documents.company_registration.signedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tv-btn-secondary text-xs h-8 px-3 inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden />
            Company registration
            <ExternalLink className="w-3 h-3 opacity-70" aria-hidden />
          </a>
        ) : null}
        {detail.documents.company_registration?.path && !detail.documents.company_registration.signedUrl ? (
          <span className="text-xs text-amber-900 bg-amber-50 ring-1 ring-amber-200/70 rounded-lg px-2.5 py-1.5">
            Registration file on file (could not sign URL)
          </span>
        ) : null}
        {!hasDocs ? (
          <p className="text-xs text-ink-faint">No verification documents uploaded.</p>
        ) : null}
      </div>
      <div className="tv-card p-3 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland mb-2">Representative</p>
        <p>
          {[detail.representative?.first_name, detail.representative?.last_name].filter(Boolean).join(' ') || '—'}
          {detail.representative?.title ? ` · ${detail.representative.title}` : ''}
        </p>
        <p className="text-ink-muted">
          {detail.representative?.is_director ? 'Director' : 'Not recorded as a director'}
          {' · '}
          {detail.representative?.is_owner ? 'Owner' : 'Not recorded as an owner'}
        </p>
      </div>
      <div className="tv-card p-3 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland mb-2">Agreements</p>
        <p>
          Supplier terms {detail.agreements?.supplier_terms_accepted ? 'accepted' : 'not recorded'}
          {detail.agreements?.supplier_terms_version ? ` (${detail.agreements.supplier_terms_version})` : ''}
        </p>
        <p>
          Recipient agreement {detail.agreements?.recipient_agreement_accepted ? 'accepted' : 'not recorded'}
          {detail.agreements?.recipient_recorded_on_stripe ? ' and recorded with Stripe' : ''}
        </p>
      </div>
      {detail.signedUrlExpiresInSeconds != null ? (
        <p className="text-xs text-ink-faint">
          Document links expire in about {Math.round(detail.signedUrlExpiresInSeconds / 60)} minutes.
        </p>
      ) : null}
      <div className="tv-card p-3 sm:p-3.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland mb-3">Supplier profile</p>
        <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
          {Object.entries(detail.profile)
            .filter(([k]) => !ADMIN_SUPPLIER_DETAIL_SKIP.has(k))
            .map(([k, v]) => (
              <div key={k} className="flex flex-col sm:flex-row sm:gap-2 border-b border-black/[0.04] pb-1.5 last:border-0">
                <span className="text-ink-faint shrink-0 w-44 text-xs uppercase tracking-wide">
                  {adminSupplierDetailFormatLabel(k)}
                </span>
                <span className="text-ink break-words">
                  {v === null || v === undefined || v === '' ? '—' : maskedSensitiveValue(k, v) ?? String(v)}
                </span>
              </div>
            ))}
        </div>
      </div>
      <div className="tv-card p-3 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland mb-2">
          Synchronization
        </p>
        {detail.onboardingJob ? (
          <dl className="grid gap-1 text-ink-muted">
            <div>Job status: {detail.onboardingJob.status || '—'}</div>
            <div>Attempts: {detail.onboardingJob.attempts ?? '—'}</div>
            <div>Updated: {detail.onboardingJob.updatedAt ? new Date(detail.onboardingJob.updatedAt).toLocaleString() : '—'}</div>
            <div>Last error: {detail.onboardingJob.lastError || 'None'}</div>
            <div>
              Retry: {detail.onboardingJob.eligibleRetry ? 'Eligible. An existing recipient is not recreated.' : 'Not eligible.'}
            </div>
          </dl>
        ) : (
          <p className="text-ink-muted">No onboarding synchronization job is stored.</p>
        )}
      </div>
      {(detail.reviewHistory?.length ?? 0) > 0 ? (
        <div className="tv-card p-3 sm:p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland mb-3">
            Previous review history
          </p>
          <ul className="space-y-2 text-sm">
            {detail.reviewHistory!.map((row) => (
              <li key={row.id} className="border-b border-black/[0.04] pb-2 last:border-0">
                <p className="font-medium text-ink">
                  {row.decision.replace(/_/g, ' ')}
                  <span className="ml-2 text-xs font-normal text-ink-faint">
                    {row.created_at ? new Date(row.created_at).toLocaleString() : ''}
                  </span>
                </p>
                <p className="text-xs text-ink-muted">
                  {(row.before_status ?? '—') + ' → ' + (row.after_status ?? '—')}
                </p>
                {row.feedback?.trim() ? (
                  <p className="mt-1 text-xs text-ink-muted">{row.feedback.trim()}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
