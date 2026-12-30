import { useCallback, useEffect, useMemo, useState } from 'react';
import { Flag, Loader2, RefreshCw } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import NoticeCallout from '../NoticeCallout';
import EmptyState from '../EmptyState';
import PartnerConfirmModal from '../supplier/PartnerConfirmModal';
import { reviewReportReasonLabel, reviewReportStatusLabel } from '../../lib/review-report';

type ReportEvent = {
  id: string;
  action: string;
  reason: string | null;
  internal_note: string | null;
  supplier_message: string | null;
  actor_email: string | null;
  created_at: string;
};

type ReportRow = {
  id: string;
  public_reference: string | null;
  reporter_user_id: string;
  target_type: string;
  target_id: string;
  reason: string;
  details: string | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
  supplier_resolution_message: string | null;
  assigned_admin_id: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  listing_title: string | null;
  listing_id: string | null;
  option_label: string | null;
  booking_reference: string | null;
  booking_id: string | null;
  listing_family: string | null;
  reply_text: string | null;
  review: {
    listing_id: string | null;
    guest_name: string | null;
    rating: number | null;
    comment: string | null;
    hidden_at: string | null;
    created_at: string | null;
  } | null;
  events: ReportEvent[];
};

const UNRESOLVED = new Set(['open', 'submitted', 'under_review']);

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminContentReportsPanel() {
  const [items, setItems] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | 'review'>('review');
  const [filterStatus, setFilterStatus] = useState<'unresolved' | 'all' | 'submitted' | 'under_review' | 'resolved' | 'dismissed'>(
    'unresolved'
  );
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pageSize = 25;
  const [reason, setReason] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [supplierMessage, setSupplierMessage] = useState('');
  const [confirm, setConfirm] = useState<null | { kind: 'hide' | 'restore'; report: ReportRow }>(null);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<{ items: ReportRow[] }>({
        action: 'content_reports_list',
      });
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load reports');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isSupabaseConfigured()) void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((row) => {
      if (filterType === 'review' && row.target_type !== 'review') return false;
      if (filterStatus === 'unresolved' && !UNRESOLVED.has(row.status)) return false;
      if (filterStatus !== 'all' && filterStatus !== 'unresolved' && row.status !== filterStatus && !(filterStatus === 'submitted' && row.status === 'open')) {
        return false;
      }
      if (!q) return true;
      return [
        row.public_reference,
        row.supplier_name,
        row.listing_title,
        row.booking_reference,
        row.reason,
        row.details,
        row.review?.comment,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q));
    }).sort((a, b) => {
      const left = new Date(a.created_at).getTime();
      const right = new Date(b.created_at).getTime();
      return sort === 'oldest' ? left - right : right - left;
    });
  }, [items, filterType, filterStatus, search, sort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selected = filtered.find((row) => row.id === selectedId) ?? items.find((row) => row.id === selectedId) ?? null;
  const unresolvedCount = items.filter((row) => UNRESOLVED.has(row.status)).length;

  const runAction = async (report: ReportRow, action: string, extra: Record<string, unknown> = {}) => {
    const trimmed = reason.trim();
    if (
      ['keep_published', 'hide_review', 'restore_review', 'resolve', 'dismiss', 'request_information'].includes(action) &&
      trimmed.length < 3
    ) {
      setActionMsg('Enter a moderation reason of at least 3 characters.');
      return;
    }
    setBusyId(report.id);
    setActionMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'moderate_content_report',
        reportId: report.id,
        reportAction: action,
        reportResolutionNote: trimmed || internalNote.trim() || undefined,
        reportInternalNote: internalNote.trim() || undefined,
        reportSupplierMessage: supplierMessage.trim() || undefined,
        ...extra,
      });
      setActionMsg('Report updated.');
      setReason('');
      setInternalNote('');
      setSupplierMessage('');
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not update report');
    } finally {
      setBusyId(null);
      setConfirm(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-finland">Safety</p>
          <h2 className="font-display text-xl text-ink tracking-tight mt-1">Content reports</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Review reports go to Traverion staff. Reporting never hides a review or changes its rating.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="tv-btn-secondary text-sm inline-flex items-center gap-2 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <RefreshCw className="w-4 h-4" aria-hidden />}
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`tv-btn-secondary text-sm ${filterType === 'review' ? 'ring-1 ring-[#073b83]' : ''}`}
          onClick={() => {
            setFilterType('review');
            setPage(1);
          }}
        >
          Reviews
        </button>
        <button
          type="button"
          className={`tv-btn-secondary text-sm ${filterType === 'all' ? 'ring-1 ring-[#073b83]' : ''}`}
          onClick={() => {
            setFilterType('all');
            setPage(1);
          }}
        >
          All reports
        </button>
        <select
          className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-sm"
          value={filterStatus}
          onChange={(e) => {
            setFilterStatus(e.target.value as typeof filterStatus);
            setPage(1);
          }}
        >
          <option value="unresolved">Unresolved ({unresolvedCount})</option>
          <option value="submitted">Submitted</option>
          <option value="under_review">Under review</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">All statuses</option>
        </select>
        <select
          className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-sm"
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          aria-label="Sort reports"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
        <input
          className="min-w-[14rem] flex-1 rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-sm"
          placeholder="Search reference, supplier, listing, booking"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {error ? (
        <NoticeCallout title="Could not load reports" tone="danger">
          {error}
        </NoticeCallout>
      ) : null}
      {actionMsg ? (
        <NoticeCallout title="Update" tone="info">
          {actionMsg}
        </NoticeCallout>
      ) : null}

      {loading && items.length === 0 ? (
        <p className="text-sm text-ink-muted inline-flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Loading reports…
        </p>
      ) : null}

      {!loading && filtered.length === 0 ? (
        <EmptyState
          icon={Flag}
          title="No matching reports"
          body="Supplier and traveler review reports appear here for Traverion staff."
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div>
          <ul className="space-y-2">
            {paged.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full rounded-xl bg-white p-3 text-left ring-1 ${
                    selectedId === r.id ? 'ring-[#073b83]' : 'ring-black/[0.06]'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold text-ink">
                      {r.public_reference ?? 'Report'} · {reviewReportReasonLabel(r.reason)}
                    </p>
                    <span className="text-xs uppercase tracking-wide text-ink-faint">
                      {reviewReportStatusLabel(r.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {r.supplier_name ?? 'Supplier'} · {r.listing_title ?? r.target_type}
                    {r.review?.rating != null ? ` · ${r.review.rating}★` : ''}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted tabular-nums">{formatWhen(r.created_at)}</p>
                </button>
              </li>
            ))}
          </ul>
          {filtered.length > pageSize ? (
            <div className="mt-3 flex items-center justify-between text-sm text-ink-muted">
              <span>
                {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} of {filtered.length}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="tv-btn-secondary text-sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="tv-btn-secondary text-sm"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
          </div>

          {selected ? (
            <div className="rounded-xl bg-white p-4 ring-1 ring-black/[0.06] space-y-3">
              <div>
                <p className="text-sm font-semibold text-ink">{selected.public_reference ?? 'Report'}</p>
                <p className="text-xs text-ink-muted">{formatWhen(selected.created_at)}</p>
              </div>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-ink-muted">Supplier</dt>
                  <dd>
                    {selected.supplier_id ? (
                      <a className="font-medium text-[#073b83]" href={`#suppliers_dir?supplier=${selected.supplier_id}`}>
                        {selected.supplier_name ?? 'Supplier'}
                      </a>
                    ) : (
                      selected.supplier_name ?? '—'
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">Listing</dt>
                  <dd>
                    {selected.listing_id ? (
                      <a className="font-medium text-[#073b83]" href={`#listings?q=${encodeURIComponent(selected.listing_id)}`}>
                        {selected.listing_title ?? 'Listing'}
                      </a>
                    ) : (
                      selected.listing_title ?? '—'
                    )}
                    {selected.option_label ? ` · ${selected.option_label}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">Booking</dt>
                  <dd>
                    {selected.booking_id && selected.booking_reference ? (
                      <a className="font-medium text-[#073b83]" href={`#bookings?booking=${selected.booking_id}`}>
                        {selected.booking_reference}
                      </a>
                    ) : (
                      selected.booking_reference ?? '—'
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">Status</dt>
                  <dd>{reviewReportStatusLabel(selected.status)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">Assigned administrator</dt>
                  <dd>{selected.assigned_admin_id ? 'Assigned' : 'Unassigned'}</dd>
                </div>
              </dl>
              {selected.review ? (
                <div className="rounded-lg bg-ink/[0.03] px-3 py-2.5 text-sm">
                  <p className="font-medium text-ink">
                    {selected.review.guest_name ?? 'Guest'}
                    {selected.review.rating != null ? ` · ${selected.review.rating}★` : ''}
                    {selected.review.hidden_at ? ' · hidden' : ''}
                  </p>
                  {selected.review.comment ? (
                    <p className="mt-1 whitespace-pre-wrap text-ink-muted">{selected.review.comment}</p>
                  ) : null}
                  {selected.reply_text ? (
                    <p className="mt-2 whitespace-pre-wrap text-ink">Supplier reply: {selected.reply_text}</p>
                  ) : null}
                </div>
              ) : null}
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Supplier explanation</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{selected.details?.trim() || '—'}</p>
              </div>
              {selected.events?.length ? (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Moderation history</p>
                  <ul className="mt-1 space-y-1.5 text-xs text-ink-muted">
                    {selected.events.map((event) => (
                      <li key={event.id}>
                        {formatWhen(event.created_at)} · {event.action}
                        {event.actor_email ? ` · ${event.actor_email}` : ''}
                        {event.reason ? ` · ${event.reason}` : ''}
                        {event.internal_note ? ` · Internal: ${event.internal_note}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {UNRESOLVED.has(selected.status) || selected.review?.hidden_at ? (
                <div className="space-y-2 border-t border-black/[0.06] pt-3">
                  <label className="block text-xs text-ink-muted">
                    Moderation reason
                    <input
                      className="mt-1 w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-sm"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <label className="block text-xs text-ink-muted">
                    Internal note
                    <textarea
                      className="mt-1 w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-sm"
                      rows={2}
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                    />
                  </label>
                  <label className="block text-xs text-ink-muted">
                    Supplier-facing resolution
                    <textarea
                      className="mt-1 w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-sm"
                      rows={2}
                      value={supplierMessage}
                      onChange={(e) => setSupplierMessage(e.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {selected.status !== 'under_review' ? (
                      <button
                        type="button"
                        className="tv-btn-secondary text-sm"
                        disabled={busyId === selected.id}
                        onClick={() => void runAction(selected, 'start_investigation')}
                      >
                        Start investigation
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="tv-btn-secondary text-sm"
                      disabled={busyId === selected.id}
                      onClick={() => void runAction(selected, 'internal_note')}
                    >
                      Add internal note
                    </button>
                    <button
                      type="button"
                      className="tv-btn-secondary text-sm"
                      disabled={busyId === selected.id}
                      onClick={() => void runAction(selected, 'request_information')}
                    >
                      Request additional information
                    </button>
                    <button
                      type="button"
                      className="tv-btn-secondary text-sm"
                      disabled={busyId === selected.id}
                      onClick={() => void runAction(selected, 'keep_published')}
                    >
                      Keep review published
                    </button>
                    {selected.review && !selected.review.hidden_at ? (
                      <button
                        type="button"
                        className="tv-btn-primary text-sm"
                        disabled={busyId === selected.id}
                        onClick={() => setConfirm({ kind: 'hide', report: selected })}
                      >
                        Hide review
                      </button>
                    ) : null}
                    {selected.review?.hidden_at ? (
                      <button
                        type="button"
                        className="tv-btn-secondary text-sm"
                        disabled={busyId === selected.id}
                        onClick={() => setConfirm({ kind: 'restore', report: selected })}
                      >
                        Restore review
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="tv-btn-secondary text-sm"
                      disabled={busyId === selected.id}
                      onClick={() => void runAction(selected, 'resolve')}
                    >
                      Resolve report
                    </button>
                    <button
                      type="button"
                      className="tv-btn-secondary text-sm"
                      disabled={busyId === selected.id}
                      onClick={() => void runAction(selected, 'dismiss')}
                    >
                      Dismiss report
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl bg-white p-4 text-sm text-ink-muted ring-1 ring-black/[0.06]">
              Select a report to investigate.
            </div>
          )}
        </div>
      )}

      <PartnerConfirmModal
        open={Boolean(confirm)}
        title={confirm?.kind === 'restore' ? 'Restore this review?' : 'Hide this review?'}
        description={
          confirm?.kind === 'restore'
            ? 'The review will appear on the public listing again and rating aggregates will update.'
            : 'The review will be removed from the public listing. History is kept and ratings will update.'
        }
        confirmLabel={confirm?.kind === 'restore' ? 'Restore review' : 'Hide review'}
        destructive={confirm?.kind === 'hide'}
        busy={Boolean(busyId)}
        onConfirm={() => {
          if (!confirm) return;
          void runAction(confirm.report, confirm.kind === 'restore' ? 'restore_review' : 'hide_review');
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
