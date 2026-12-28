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
  financial_hold_id: string | null;
  currency: string | null;
  amount_paid: number | null;
  customer_email: string | null;
};

function caseFromHash(): string {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash.includes('?') ? hash.split('?')[1] : hash.split('&').slice(1).join('&'));
  return (params.get('case') ?? '').trim();
}

export default function AdminSupportCasesPanel() {
  const [items, setItems] = useState<AdminCaseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [supplierDraftById, setSupplierDraftById] = useState<Record<string, string>>({});
  const [previewId, setPreviewId] = useState<string | null>(null);
  const focusRef = useMemo(() => caseFromHash(), []);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<{ items: AdminCaseRow[] }>({
        action: 'support_cases_list',
      });
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load support cases');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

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
    if (note.length < 3) {
      setActionMsg('Enter a resolution note (at least 3 characters).');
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
        supportReleaseHold: resolutionCode !== 'escalated_further',
      });
      setActionMsg(
        resolutionCode === 'full_refund'
          ? 'Full refund prepared via existing refund instructions. Execute Stripe separately if not already queued.'
          : resolutionCode === 'escalated_further'
            ? 'Case escalated.'
            : 'Case resolved without refund.'
      );
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not resolve case');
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

      {error ? <NoticeCallout title="Could not load" tone="danger">{error}</NoticeCallout> : null}
      {actionMsg ? <NoticeCallout title="Update" tone="info">{actionMsg}</NoticeCallout> : null}

      {loading && items.length === 0 ? (
        <div className="min-h-[8rem] animate-pulse rounded-xl bg-black/[0.03]" aria-busy />
      ) : items.length === 0 ? (
        <EmptyState icon={Flag} title="No open support cases" body="New traveler reports appear here." />
      ) : (
        <ul className="space-y-3">
          {items.map((c) => {
            const supplierDraft = supplierDraftById[c.id] ?? '';
            const closed = c.status === 'resolved' || c.status === 'closed';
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
                      {c.response_due_at ? ` · Due ${new Date(c.response_due_at).toLocaleString()}` : ''}
                      {c.financial_hold_id ? ' · Internal hold active' : ''}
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
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
