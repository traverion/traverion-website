import { useCallback, useEffect, useMemo, useState } from 'react';
import { Flag, Loader2, RefreshCw } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import NoticeCallout from '../NoticeCallout';
import EmptyState from '../EmptyState';
import {
  supportCaseReasonLabel,
  supportCaseStatusLabel,
} from '../../data/supabase-support-cases';

type CaseFolder = 'open' | 'resolved' | 'all';

type CaseEvent = {
  id: string;
  actor_role: string;
  event_type: string;
  body: string | null;
  created_at: string;
};

type CaseEmail = {
  template_key: string;
  channel: string;
  status: string;
  attempt_count?: number | null;
  error_message?: string | null;
  created_at: string;
  updated_at?: string | null;
};

type AdminCaseRow = {
  id: string;
  public_reference: string;
  booking_id: string;
  listing_id: string;
  supplier_id: string;
  reason_code: string;
  description: string;
  evidence_notes?: string | null;
  status: string;
  priority: string;
  reported_at: string;
  response_due_at: string | null;
  escalated_at: string | null;
  supplier_response: string | null;
  supplier_request_message?: string | null;
  supplier_involvement_requested_at?: string | null;
  traveler_info_request_message?: string | null;
  resolution_code: string | null;
  resolution_note?: string | null;
  customer_resolution_message?: string | null;
  resolved_at?: string | null;
  financial_hold_id: string | null;
  hold_active?: boolean;
  currency: string | null;
  amount_paid: number | null;
  customer_email: string | null;
  booking_reference?: string | null;
  payment_status?: string | null;
  events?: CaseEvent[];
  emails?: CaseEmail[];
};

const TABS: Array<{ id: CaseFolder; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All cases' },
];

function caseFromHash(): string {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash.includes('?') ? hash.split('?')[1] : hash.split('&').slice(1).join('&'));
  return (params.get('case') ?? '').trim();
}

function outcomeLabel(code: string | null | undefined, paymentStatus?: string | null): string {
  const value = String(code ?? '').trim().toLowerCase();
  if (value === 'full_refund') {
    return String(paymentStatus ?? '').trim().toLowerCase() === 'refunded'
      ? 'Full refund completed'
      : 'Full refund approved';
  }
  if (value === 'partial_refund') return 'Partial refund approved';
  if (value === 'closed_duplicate') return 'Closed as a duplicate';
  if (value === 'resolved_no_refund') return 'Resolved without a refund';
  return value || '—';
}

function emailLabel(templateKey: string): string {
  if (templateKey === 'support_case_traveler_resolved') return 'Traveler resolution';
  if (templateKey === 'support_case_supplier_resolved') return 'Supplier resolution';
  if (templateKey === 'support_case_traveler_confirm') return 'Traveler confirmation';
  if (templateKey === 'support_case_admin_notify') return 'Admin notification';
  if (templateKey === 'support_case_supplier_request') return 'Supplier request';
  if (templateKey === 'support_case_traveler_info') return 'Traveler information request';
  return templateKey;
}

export default function AdminSupportCasesPanel() {
  const focusRef = useMemo(() => caseFromHash(), []);
  const [folder, setFolder] = useState<CaseFolder>(focusRef ? 'all' : 'open');
  const [counts, setCounts] = useState({ open: 0, resolved: 0, all: 0 });
  const [items, setItems] = useState<AdminCaseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [customerById, setCustomerById] = useState<Record<string, string>>({});
  const [supplierDraftById, setSupplierDraftById] = useState<Record<string, string>>({});
  const [previewId, setPreviewId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<{
        items: AdminCaseRow[];
        counts?: { open: number; resolved: number; all: number };
      }>({
        action: 'support_cases_list',
        supportCasesFolder: folder,
      });
      setItems(Array.isArray(data.items) ? data.items : []);
      if (data.counts) setCounts(data.counts);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load support cases');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [folder]);

  useEffect(() => {
    if (isSupabaseConfigured()) void load();
  }, [load]);

  const runAction = async (caseId: string, action: string, note: string) => {
    setBusyId(caseId);
    setActionMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'support_case_action',
        supportCaseId: caseId,
        supportCaseAction: action,
        supportCaseNote: note,
      });
      setActionMsg(
        action === 'start_investigation'
          ? 'Investigation started. The supplier has not been notified.'
          : action === 'request_traveler_info'
            ? 'Traveler information requested. The supplier has not been notified.'
            : 'Supplier response requested. Only the composed request was sent.'
      );
      setPreviewId(null);
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not update case');
    } finally {
      setBusyId(null);
    }
  };

  const resolve = async (
    caseId: string,
    resolutionCode: 'resolved_no_refund' | 'full_refund' | 'escalated_further'
  ) => {
    const note = (noteById[caseId] ?? '').trim();
    const customerMessage = (customerById[caseId] ?? '').trim();
    if (note.length < 3) {
      setActionMsg('Enter an internal resolution note (at least 3 characters).');
      return;
    }
    if (resolutionCode !== 'escalated_further' && customerMessage.length < 12) {
      setActionMsg('Enter a customer-facing resolution message (at least 12 characters).');
      return;
    }
    setBusyId(caseId);
    setActionMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'support_case_resolve',
        supportCaseId: caseId,
        supportResolutionCode: resolutionCode,
        supportResolutionNote: note,
        supportCustomerMessage: customerMessage,
        supportReleaseHold: resolutionCode !== 'escalated_further',
      });
      setActionMsg(
        resolutionCode === 'full_refund'
          ? 'Full refund approved. The traveler was emailed. This does not claim the payment provider has completed the refund.'
          : resolutionCode === 'escalated_further'
            ? 'Case escalated.'
            : 'Case resolved. The traveler was emailed the customer-facing message.'
      );
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not resolve case');
    } finally {
      setBusyId(null);
    }
  };

  const retryEmails = async (caseId: string) => {
    setBusyId(caseId);
    setActionMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'support_case_email_retry',
        supportCaseId: caseId,
      });
      setActionMsg('Resolution email retry queued. Already sent messages were not duplicated.');
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not retry resolution emails');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-ink">Booking support cases</h2>
          <p className="text-sm text-ink-muted">
            New cases stay private between the traveler and Traverion Support. Notify the supplier
            only after you compose and send a request. Internal payout holds block Traverion
            eligibility prep — they do not escrow Stripe funds.
          </p>
        </div>
        <button type="button" className="tv-btn-secondary inline-flex items-center gap-2" onClick={() => void load()}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Support case folders">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={folder === tab.id}
            onClick={() => setFolder(tab.id)}
            className={`h-8 rounded-md px-2.5 text-[13px] ${
              folder === tab.id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b] hover:bg-[#f4f4f5]'
            }`}
          >
            {tab.label} · {counts[tab.id] ?? 0}
          </button>
        ))}
      </div>

      {error ? <NoticeCallout title="Could not load" tone="danger">{error}</NoticeCallout> : null}
      {actionMsg ? <NoticeCallout title="Update" tone="info">{actionMsg}</NoticeCallout> : null}

      {loading && items.length === 0 ? (
        <div className="min-h-[8rem] animate-pulse rounded-xl bg-black/[0.03]" aria-busy />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Flag}
          title={folder === 'resolved' ? 'No resolved support cases' : folder === 'all' ? 'No support cases' : 'No open support cases'}
          body={folder === 'open' ? 'New traveler reports appear here.' : 'Resolved cases keep their history here.'}
        />
      ) : (
        <ul className="space-y-3">
          {items.map((c) => {
            const supplierDraft = supplierDraftById[c.id] ?? '';
            const closed = c.status === 'resolved' || c.status === 'closed';
            const resolutionEmails = (c.emails ?? []).filter((email) =>
              email.template_key === 'support_case_traveler_resolved' ||
              email.template_key === 'support_case_supplier_resolved'
            );
            const canRetry =
              closed &&
              Boolean(c.customer_resolution_message) &&
              (resolutionEmails.length === 0 ||
                resolutionEmails.some((email) => email.status === 'failed' || email.status === 'queued'));
            return (
              <li
                key={c.id}
                id={`support-case-${c.public_reference}`}
                className={`rounded-xl border bg-white p-4 ${
                  focusRef && focusRef === c.public_reference
                    ? 'border-[#003580]'
                    : 'border-black/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-sm font-semibold text-finland">{c.public_reference}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">
                      {supportCaseReasonLabel(c.reason_code)} · {supportCaseStatusLabel(c.status)}
                    </p>
                    <p className="mt-1 text-xs uppercase tracking-wide text-ink-faint">
                      Priority {c.priority}
                      {c.booking_reference ? ` · ${c.booking_reference}` : ''}
                      {c.response_due_at ? ` · Due ${new Date(c.response_due_at).toLocaleString()}` : ''}
                      {c.hold_active ? ' · Internal hold active' : ''}
                    </p>
                  </div>
                  <div className="text-right text-sm text-ink-muted">
                    <div>{c.customer_email || 'Guest'}</div>
                    {c.amount_paid != null ? (
                      <div>
                        {c.currency} {Number(c.amount_paid).toFixed(2)}
                      </div>
                    ) : null}
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm text-ink">{c.description}</p>
                {c.evidence_notes ? (
                  <p className="mt-2 whitespace-pre-wrap text-sm text-ink-muted">{c.evidence_notes}</p>
                ) : null}
                {c.traveler_info_request_message ? (
                  <p className="mt-2 rounded-md bg-black/[0.03] p-2 text-sm text-ink">
                    <span className="font-semibold">Traveler request: </span>
                    {c.traveler_info_request_message}
                  </p>
                ) : null}
                {c.supplier_request_message ? (
                  <p className="mt-2 rounded-md bg-black/[0.03] p-2 text-sm text-ink">
                    <span className="font-semibold">Supplier request: </span>
                    {c.supplier_request_message}
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-ink-muted">Supplier has not been asked to respond.</p>
                )}
                {c.supplier_response ? (
                  <p className="mt-2 rounded-md bg-black/[0.03] p-2 text-sm text-ink">
                    <span className="font-semibold">Supplier: </span>
                    {c.supplier_response}
                  </p>
                ) : null}

                {closed ? (
                  <div className="mt-3 space-y-2 rounded-md border border-black/[0.06] bg-black/[0.02] p-3 text-sm">
                    <p>
                      <span className="font-semibold">Outcome: </span>
                      {outcomeLabel(c.resolution_code, c.payment_status)}
                    </p>
                    {c.resolved_at ? (
                      <p className="text-ink-muted">Resolved {new Date(c.resolved_at).toLocaleString()}</p>
                    ) : null}
                    {c.customer_resolution_message ? (
                      <p className="whitespace-pre-wrap">
                        <span className="font-semibold">Customer message: </span>
                        {c.customer_resolution_message}
                      </p>
                    ) : (
                      <p className="text-ink-muted">No customer-facing resolution message was stored for this historical case.</p>
                    )}
                    {c.resolution_note ? (
                      <p className="whitespace-pre-wrap text-ink-muted">
                        <span className="font-semibold">Internal note: </span>
                        {c.resolution_note}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <label className="mt-3 block text-sm font-semibold text-ink">
                      Investigation note
                      <textarea
                        className="tv-input mt-1 min-h-[4rem]"
                        value={noteById[c.id] ?? ''}
                        onChange={(e) => setNoteById((m) => ({ ...m, [c.id]: e.target.value }))}
                        placeholder="Internal note, traveler request, or resolution reason…"
                      />
                    </label>

                    <label className="mt-3 block text-sm font-semibold text-ink">
                      Customer-facing resolution message
                      <textarea
                        className="tv-input mt-1 min-h-[4rem]"
                        value={customerById[c.id] ?? ''}
                        onChange={(e) => setCustomerById((m) => ({ ...m, [c.id]: e.target.value }))}
                        placeholder="Write the outcome the traveler should receive. Do not include internal notes or hold details."
                      />
                    </label>

                    <label className="mt-3 block text-sm font-semibold text-ink">
                      Supplier request
                      <textarea
                        className="tv-input mt-1 min-h-[4rem]"
                        value={supplierDraft}
                        onChange={(e) =>
                          setSupplierDraftById((m) => ({ ...m, [c.id]: e.target.value }))
                        }
                        placeholder="Write the facts the supplier needs. Do not paste the traveler’s confidential statement."
                      />
                    </label>
                    {previewId === c.id ? (
                      <div className="mt-2 rounded-md border border-black/[0.06] bg-black/[0.02] p-3 text-sm text-ink">
                        <p className="font-semibold">Supplier preview</p>
                        <p className="mt-1 text-ink-muted">
                          Case {c.public_reference}. The supplier will see only this request, not the
                          traveler statement.
                        </p>
                        <p className="mt-2 whitespace-pre-wrap">{supplierDraft.trim() || 'Write a request to preview it.'}</p>
                      </div>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="tv-btn-secondary"
                        disabled={busyId === c.id || closed}
                        onClick={() => void runAction(c.id, 'start_investigation', (noteById[c.id] ?? '').trim())}
                      >
                        Start investigation
                      </button>
                      <button
                        type="button"
                        className="tv-btn-secondary"
                        disabled={busyId === c.id || closed}
                        onClick={() => void runAction(c.id, 'request_traveler_info', (noteById[c.id] ?? '').trim())}
                      >
                        Request traveler information
                      </button>
                      <button
                        type="button"
                        className="tv-btn-ghost"
                        disabled={busyId === c.id || closed}
                        onClick={() => setPreviewId((current) => (current === c.id ? null : c.id))}
                      >
                        Preview supplier request
                      </button>
                      <button
                        type="button"
                        className="tv-btn-secondary"
                        disabled={busyId === c.id || closed || supplierDraft.trim().length < 12}
                        onClick={() => void runAction(c.id, 'request_supplier_response', supplierDraft.trim())}
                      >
                        Request supplier response
                      </button>
                      <button
                        type="button"
                        className="tv-btn-secondary"
                        disabled={busyId === c.id || closed}
                        onClick={() => void resolve(c.id, 'resolved_no_refund')}
                      >
                        Resolve without refund
                      </button>
                      <button
                        type="button"
                        className="tv-btn-primary"
                        disabled={busyId === c.id || closed}
                        onClick={() => void resolve(c.id, 'full_refund')}
                      >
                        Approve full refund
                      </button>
                      <button
                        type="button"
                        className="tv-btn-ghost"
                        disabled={busyId === c.id}
                        onClick={() => void resolve(c.id, 'escalated_further')}
                      >
                        Escalate
                      </button>
                    </div>
                  </>
                )}

                {(c.events ?? []).length > 0 ? (
                  <div className="mt-3">
                    <p className="text-sm font-semibold text-ink">History</p>
                    <ul className="mt-1 space-y-1 text-xs text-ink-muted">
                      {(c.events ?? []).map((event) => (
                        <li key={event.id}>
                          {new Date(event.created_at).toLocaleString()} · {event.actor_role} · {event.event_type}
                          {event.body ? ` · ${event.body}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {(c.emails ?? []).length > 0 ? (
                  <div className="mt-3">
                    <p className="text-sm font-semibold text-ink">Email delivery</p>
                    <ul className="mt-1 space-y-1 text-xs text-ink-muted">
                      {(c.emails ?? []).map((email) => (
                        <li key={`${email.template_key}-${email.created_at}`}>
                          {emailLabel(email.template_key)} · {email.status}
                          {email.attempt_count ? ` · ${email.attempt_count} attempt${email.attempt_count === 1 ? '' : 's'}` : ''}
                          {email.error_message ? ` · ${email.error_message}` : ''}
                        </li>
                      ))}
                    </ul>
                    {canRetry ? (
                      <button
                        type="button"
                        className="tv-btn-secondary mt-2"
                        disabled={busyId === c.id}
                        onClick={() => void retryEmails(c.id)}
                      >
                        Retry resolution emails
                      </button>
                    ) : null}
                  </div>
                ) : canRetry ? (
                  <button
                    type="button"
                    className="tv-btn-secondary mt-3"
                    disabled={busyId === c.id}
                    onClick={() => void retryEmails(c.id)}
                  >
                    Retry resolution emails
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
