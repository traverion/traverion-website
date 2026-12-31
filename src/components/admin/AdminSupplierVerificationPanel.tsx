import { useCallback, useEffect, useState } from 'react';
import { ClipboardCheck, Loader2, RefreshCw, ChevronDown, ChevronUp } from 'lucide-react';
import { isSupabaseConfigured } from '../../lib/supabase';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import {
  AdminSupplierDetailSection,
  type AdminSupplierDetailPayload,
} from './AdminSupplierDetailSection';
import NoticeCallout from '../NoticeCallout';
import StatusChip from '../StatusChip';
import EmptyState from '../EmptyState';
import ConfirmDialog from '../feedback/ConfirmDialog';
import { beginMilestone, failMilestone, succeedMilestone } from '../../lib/feedback';
import { stripeRecipientVerificationComplete } from '../../../supabase/functions/_shared/stripe-recipient-verification';
import {
  classifyConnectAdminStatus,
  maskConnectAccountId,
} from '../../../supabase/functions/_shared/stripe-connect-status';

type QueueRow = {
  id: string;
  display_name: string | null;
  company_legal_name: string | null;
  business_type: string | null;
  address_country: string | null;
  verification_status: string | null;
  verification_submitted_at: string | null;
  business_verification_feedback: string | null;
  business_approved_at?: string | null;
  payout_verification_status: string | null;
  payout_verification_submitted_at: string | null;
  payout_verification_feedback: string | null;
  stripe_connected_account_id?: string | null;
  connect_legacy_account_id?: string | null;
  connect_onboarding_status?: string | null;
  connect_payouts_enabled?: boolean | null;
  connect_details_submitted?: boolean | null;
  connect_disabled_reason?: string | null;
  connect_requirements_currently_due?: string[] | null;
  connect_requirements_past_due?: string[] | null;
  connect_account_livemode?: boolean | null;
  connect_last_synced_at?: string | null;
  connect_last_sync_error?: string | null;
  stripe_transfers_status?: string | null;
  updated_at: string | null;
};

type FeedbackDrafts = Record<string, { business: string; payout: string }>;

export default function AdminSupplierVerificationPanel() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<QueueRow[]>([]);
  const [feedbackDraft, setFeedbackDraft] = useState<FeedbackDrafts>({});
  const [actingId, setActingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [detailById, setDetailById] = useState<Record<string, AdminSupplierDetailPayload>>({});

  const loadQueue = useCallback(async (silent = false) => {
    setError(null);
    if (!silent) setLoading(true);
    try {
      const data = await invokeAdminEdgeFunction<{ items: QueueRow[] }>({ action: 'list' });
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load queue');
      if (!silent) setItems([]);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isSupabaseConfigured()) void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const timer = window.setInterval(() => {
      void loadQueue(true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [loadQueue]);

  const loadDetail = async (supplierId: string) => {
    if (detailById[supplierId]) return;
    setDetailLoadingId(supplierId);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<AdminSupplierDetailPayload>({ action: 'detail', supplierId });
      setDetailById((prev) => ({ ...prev, [supplierId]: data }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load details');
    } finally {
      setDetailLoadingId(null);
    }
  };

  const toggleExpand = (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    void loadDetail(id);
  };

  const refreshStripeStatus = async (supplierId: string) => {
    setError(null);
    setActingId(supplierId);
    const milestoneId = beginMilestone('Refreshing Stripe status', 'Retrieving the authoritative Stripe account.');
    try {
      await invokeAdminEdgeFunction({ action: 'refresh_connect_status', supplierId });
      await loadQueue(true);
      succeedMilestone(milestoneId, true, {
        title: 'Stripe status refreshed',
        message: 'The connected account was retrieved from Stripe and synchronized.',
        page: 'admin',
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Stripe refresh failed';
      setError(message);
      failMilestone(milestoneId, message);
    } finally {
      setActingId(null);
    }
  };

  const retrySync = async (supplierId: string) => {
    setError(null);
    setActingId(supplierId);
    const milestoneId = beginMilestone('Retrying synchronization', 'Waiting for the server.');
    try {
      await invokeAdminEdgeFunction({ action: 'retry_onboarding_sync', supplierId });
      setDetailById((prev) => {
        const current = prev[supplierId];
        if (!current?.onboardingJob) return prev;
        return {
          ...prev,
          [supplierId]: {
            ...current,
            onboardingJob: { ...current.onboardingJob, status: 'queued', eligibleRetry: false },
          },
        };
      });
      succeedMilestone(milestoneId, true, {
        title: 'Synchronization queued',
        message: 'The existing recipient was not recreated.',
        page: 'admin',
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Retry failed';
      setError(message);
      failMilestone(milestoneId, message);
    } finally {
      setActingId(null);
    }
  };

  const [pendingReview, setPendingReview] = useState<{
    supplierId: string;
    action: 'approve_business' | 'reject_business' | 'request_changes_business' | 'approve_payout' | 'reject_payout';
  } | null>(null);

  const reviewCopy = {
    approve_business: {
      title: 'Approve this business?',
      description: 'Stripe verification is already complete. Approval is the final verification step. This does not send a payout.',
      confirm: 'Approve business',
      pending: 'Saving the business review...',
      success: 'Supplier verified',
      message: 'The supplier is verified. No payout was sent.',
      destructive: false,
    },
    reject_business: {
      title: 'Reject this business?',
      description: 'The supplier sees the rejection and your note. This does not change the payout account.',
      confirm: 'Reject business',
      pending: 'Saving the business review...',
      success: 'Business rejected',
      message: 'The rejection is saved for the supplier.',
      destructive: true,
    },
    request_changes_business: {
      title: 'Request changes?',
      description: 'The supplier is asked to update the company details. This is not an approval.',
      confirm: 'Request changes',
      pending: 'Sending the request...',
      success: 'Changes requested',
      message: 'The supplier can update the details. The company is not approved.',
      destructive: false,
    },
    approve_payout: {
      title: 'Approve payout verification?',
      description: 'This updates the payout review only. No money is sent.',
      confirm: 'Approve payout review',
      pending: 'Saving the payout review...',
      success: 'Payout review saved',
      message: 'Verification was updated. No money was sent.',
      destructive: false,
    },
    reject_payout: {
      title: 'Reject payout verification?',
      description: 'The supplier sees the note. No money is sent.',
      confirm: 'Reject payout review',
      pending: 'Saving the payout review...',
      success: 'Payout review saved',
      message: 'The payout details were not approved. No money was sent.',
      destructive: true,
    },
  } as const;

  const runAction = async (
    supplierId: string,
    action:
      | 'approve_business'
      | 'reject_business'
      | 'request_changes_business'
      | 'approve_payout'
      | 'reject_payout'
  ) => {
    setPendingReview(null);
    setError(null);
    setActingId(supplierId);
    const copy = reviewCopy[action];
    const milestoneId = beginMilestone(copy.pending, 'Waiting for the server.');
    try {
      const drafts = feedbackDraft[supplierId];
      const feedback =
        action === 'reject_business' || action === 'request_changes_business'
          ? (drafts?.business ?? '').trim() || null
          : action === 'reject_payout'
            ? (drafts?.payout ?? '').trim() || null
            : undefined;
      if (action === 'request_changes_business' && !feedback) {
        setError('Add a note before requesting changes.');
        setActingId(null);
        failMilestone(milestoneId, 'Add a note before requesting changes.');
        return;
      }
      const result = await invokeAdminEdgeFunction<{
        ok?: boolean;
        email?: { sent?: boolean; skipped?: boolean; error?: string };
      }>({ action, supplierId, feedback });
      // Phase 1795: approval can succeed while supplier email fails — surface it.
      const emailFailed =
        result &&
        typeof result === 'object' &&
        result.email &&
        result.email.sent === false &&
        !result.email.skipped;
      if (emailFailed) {
        const message = `Saved, but supplier email failed${
          result.email?.error ? `: ${result.email.error}` : ''
        }. They may not have been notified.`;
        setError(message);
        succeedMilestone(milestoneId, true, {
          title: 'Decision saved',
          message,
          page: 'admin',
        });
      } else {
        succeedMilestone(milestoneId, true, {
          title: copy.success,
          message: copy.message,
          page: 'admin',
        });
      }
      setDetailById((prev) => {
        const next = { ...prev };
        delete next[supplierId];
        return next;
      });
      await loadQueue();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Action failed';
      setError(message);
      failMilestone(milestoneId, message);
    } finally {
      setActingId(null);
    }
  };

  const baseConfigured = isSupabaseConfigured();

  return (
    <div className="space-y-4">
      <div className="tv-card p-4 sm:p-5">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-9 h-9 rounded-lg bg-finland/10 flex items-center justify-center shrink-0">
            <ClipboardCheck className="w-4 h-4 text-finland" aria-hidden />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-lg text-ink tracking-tight">Supplier verification queue</h2>
            <p className="text-sm text-ink-muted mt-1 leading-relaxed">
              Stripe verification runs after submission and before approval. Approve only when Stripe has finished.
              Approval is the final verification step. Payout sending stays a separate control. Notes are shown to the supplier.
            </p>
          </div>
        </div>

        {!baseConfigured ? (
          <NoticeCallout title="Supabase not configured" tone="warn">
            Set <code className="text-xs font-mono">VITE_SUPABASE_URL</code> and{' '}
            <code className="text-xs font-mono">VITE_SUPABASE_ANON_KEY</code> in your env.
          </NoticeCallout>
        ) : null}

        <div className="mt-4">
          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading || !baseConfigured}
            className="tv-btn-primary text-sm inline-flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <RefreshCw className="w-4 h-4" aria-hidden />}
            Refresh queue
          </button>
        </div>
      </div>

      {error ? (
        <NoticeCallout title="Could not load queue" tone="danger">
          {error}
        </NoticeCallout>
      ) : null}

      {items.length === 0 && !loading ? (
        <div className="tv-card px-4 py-2">
          <EmptyState
            icon={ClipboardCheck}
            title="Queue is clear"
            body="No suppliers are waiting with business or payout verification submitted for review."
          />
        </div>
      ) : null}

      <div className="space-y-3">
        {items.map((row) => {
          const name = row.company_legal_name?.trim() || row.display_name?.trim() || row.id;
          const businessApproved = Boolean((row.business_approved_at ?? '').trim());
          const verified = (row.verification_status ?? '').toLowerCase() === 'verified';
          const businessLabel = verified ? 'Verified' : 'Awaiting review';
          const bizPending =
            !verified &&
            row.verification_status === 'pending' &&
            (row.verification_submitted_at ?? '').trim() !== '';
          const stripeReady = stripeRecipientVerificationComplete(row);
          const connectStatus = classifyConnectAdminStatus(row);
          const maskedAccount = maskConnectAccountId(row.stripe_connected_account_id || row.connect_legacy_account_id);
          const outstanding = [
            ...(row.connect_requirements_currently_due ?? []),
            ...(row.connect_requirements_past_due ?? []),
          ];
          const payPending =
            row.payout_verification_status === 'pending' &&
            (row.payout_verification_submitted_at ?? '').trim() !== '';
          const expanded = expandedId === row.id;
          const detail = detailById[row.id];
          const detailLoading = detailLoadingId === row.id;

          return (
            <div
              key={row.id}
              className="tv-card p-3.5 sm:p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink">
                    {row.display_name?.trim() || name}
                    {row.company_legal_name?.trim() &&
                    row.display_name?.trim() &&
                    row.company_legal_name.trim() !== row.display_name.trim()
                      ? ` · ${row.company_legal_name.trim()}`
                      : ''}
                  </p>
                  <p className="text-xs text-ink-muted mt-0.5">
                    {[
                      row.business_type ? `Type: ${row.business_type}` : null,
                      row.address_country ? `Country: ${row.address_country}` : null,
                      row.verification_submitted_at
                        ? `Submitted ${new Date(row.verification_submitted_at).toLocaleString()}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Application details'}
                  </p>
                  <p className="text-xs text-ink-faint font-mono mt-0.5">{row.id}</p>
                </div>
                <p className="text-xs text-ink-faint">
                  Updated {row.updated_at ? new Date(row.updated_at).toLocaleString() : '—'}
                </p>
              </div>

              <div className="grid gap-3 text-sm">
                <div className="tv-card p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-finland">
                      Verification
                    </p>
                    <StatusChip tone={verified ? 'good' : 'warn'}>
                      {businessLabel}
                    </StatusChip>
                    {bizPending && (row.business_verification_feedback ?? '').trim() ? (
                      <StatusChip tone="warn">Changes requested</StatusChip>
                    ) : null}
                  </div>
                  {(row.business_verification_feedback ?? '').trim() !== '' && (
                      <p className="text-xs text-ink-muted bg-paper-raised ring-1 ring-black/[0.06] rounded-lg px-2.5 py-1.5">
                        <span className="font-medium text-ink">Saved note: </span>
                        {row.business_verification_feedback}
                      </p>
                    )}
                  {bizPending && (
                    <>
                      <label className="block text-xs font-medium text-ink-muted pt-1">
                        Note for Request changes / Reject (required for Request changes)
                      </label>
                      <textarea
                        value={feedbackDraft[row.id]?.business ?? ''}
                        onChange={(e) =>
                          setFeedbackDraft((d) => ({
                            ...d,
                            [row.id]: { business: e.target.value, payout: d[row.id]?.payout ?? '' },
                          }))
                        }
                        rows={2}
                        placeholder="e.g. Registration document is unreadable — please upload a clearer PDF."
                        className="tv-input w-full text-sm"
                      />
                      <div className="rounded-lg bg-paper-raised px-2.5 py-2 text-xs text-ink-muted space-y-1">
                        <p className="font-medium text-ink">{connectStatus.label}</p>
                        <p>{connectStatus.explanation}</p>
                        <p>Connected account: {maskedAccount ?? 'None attached'}</p>
                        <p>
                          Last successful synchronization:{' '}
                          {row.connect_last_synced_at
                            ? new Date(row.connect_last_synced_at).toLocaleString()
                            : 'Never'}
                        </p>
                        {outstanding.length > 0 ? <p>Outstanding requirements: {outstanding.join(', ')}</p> : null}
                        {row.connect_last_sync_error ? <p>Synchronization error: {row.connect_last_sync_error}</p> : null}
                        <button
                          type="button"
                          className="tv-btn-secondary min-h-11 px-3 text-sm"
                          disabled={actingId === row.id}
                          onClick={() => void refreshStripeStatus(row.id)}
                        >
                          Refresh Stripe status
                        </button>
                      </div>
                      {!businessApproved && !stripeReady ? (
                        <p className="text-xs text-ink-muted">
                          {connectStatus.readyForApproval
                            ? 'Stripe verification is complete. Approval can proceed.'
                            : `${connectStatus.label}. Approval stays closed.`}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={actingId === row.id || businessApproved || !stripeReady}
                          onClick={() => setPendingReview({ supplierId: row.id, action: 'approve_business' })}
                          className="tv-btn-primary min-h-11 px-3 text-sm disabled:opacity-50"
                        >
                          {businessApproved ? 'Business approved' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          disabled={actingId === row.id}
                          onClick={() => setPendingReview({ supplierId: row.id, action: 'request_changes_business' })}
                          className="tv-btn-secondary min-h-11 px-3 text-sm disabled:opacity-50"
                        >
                          Request changes
                        </button>
                        <button
                          type="button"
                          disabled={actingId === row.id}
                          onClick={() => setPendingReview({ supplierId: row.id, action: 'reject_business' })}
                          className="tv-btn-secondary min-h-11 px-3 text-sm text-rose-800 ring-rose-200 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </>
                  )}
                </div>
                {payPending ? <div className="tv-card p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-finland">
                      Payout details
                    </p>
                    <StatusChip tone="warn">Awaiting review</StatusChip>
                  </div>
                  {(row.payout_verification_status ?? '').toLowerCase() === 'rejected' &&
                    (row.payout_verification_feedback ?? '').trim() !== '' && (
                      <p className="text-xs text-ink-muted bg-paper-raised ring-1 ring-black/[0.06] rounded-lg px-2.5 py-1.5">
                        <span className="font-medium text-ink">Saved note: </span>
                        {row.payout_verification_feedback}
                      </p>
                    )}
                  {payPending && (
                    <>
                      <label className="block text-xs font-medium text-ink-muted pt-1">
                        Note if rejecting (IBAN/BIC / bank details — shown under payout section)
                      </label>
                      <textarea
                        value={feedbackDraft[row.id]?.payout ?? ''}
                        onChange={(e) =>
                          setFeedbackDraft((d) => ({
                            ...d,
                            [row.id]: { business: d[row.id]?.business ?? '', payout: e.target.value },
                          }))
                        }
                        rows={2}
                        placeholder="e.g. IBAN format invalid — please check country code and length."
                        className="tv-input w-full text-sm"
                      />
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={actingId === row.id}
                          onClick={() => setPendingReview({ supplierId: row.id, action: 'approve_payout' })}
                          className="tv-btn-primary min-h-11 px-3 text-sm disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={actingId === row.id}
                          onClick={() => setPendingReview({ supplierId: row.id, action: 'reject_payout' })}
                          className="tv-btn-secondary min-h-11 px-3 text-sm text-rose-800 ring-rose-200 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </>
                  )}
                </div> : null}
              </div>

              <button
                type="button"
                onClick={() => void toggleExpand(row.id)}
                className="lux-flat inline-flex items-center gap-2 text-sm font-semibold text-finland"
              >
                {expanded ? <ChevronUp className="w-4 h-4" aria-hidden /> : <ChevronDown className="w-4 h-4" aria-hidden />}
                {expanded ? 'Hide submission details' : 'View submission details & files'}
              </button>

              {expanded && (
                <div className="border-t border-black/[0.06] pt-4 space-y-4">
                  {detail?.onboardingJob?.eligibleRetry ? (
                    <button
                      type="button"
                      className="tv-btn-secondary min-h-11 px-3 text-sm disabled:opacity-50"
                      disabled={actingId === row.id}
                      onClick={() => void retrySync(row.id)}
                    >
                      Retry synchronization
                    </button>
                  ) : null}
                  <AdminSupplierDetailSection loading={detailLoading} detail={detail ?? null} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={pendingReview != null}
        title={pendingReview ? reviewCopy[pendingReview.action].title : ''}
        description={pendingReview ? reviewCopy[pendingReview.action].description : ''}
        confirmLabel={pendingReview ? reviewCopy[pendingReview.action].confirm : 'Continue'}
        destructive={pendingReview ? reviewCopy[pendingReview.action].destructive : false}
        onConfirm={() => {
          if (pendingReview) void runAction(pendingReview.supplierId, pendingReview.action);
        }}
        onCancel={() => setPendingReview(null)}
      />
    </div>
  );
}

