import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Loader2, RefreshCw, Search } from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import ConfirmDialog from '../feedback/ConfirmDialog';
import { supabase } from '../../lib/supabase';
import {
  formatInquiryWhen,
  inquiryCategoryLabel,
  inquiryCountLabel,
  inquiryInitials,
  inquiryIsUnread,
  inquiryStatusLabel,
  type InquiryFolder,
  type InquiryListItem,
} from '../../lib/admin-inquiries';

type Counts = Record<InquiryFolder, number>;
type Assignee = { email: string; name: string };
type Note = { id: string; author_email: string; body: string; created_at: string };
type Reply = { id: string; author_email: string; body: string; email_status: string; created_at: string };
type Detail = {
  item: InquiryListItem & {
    email: string;
    phone: string | null;
    message: string;
    booking_reference: string | null;
  };
  notes: Note[];
  replies: Reply[];
  assignees: Assignee[];
};

const TABS: Array<{ id: InquiryFolder; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'open', label: 'Open' },
  { id: 'awaiting', label: 'Awaiting response' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'spam', label: 'Spam' },
];

const CATEGORIES = [
  ['', 'All categories'],
  ['general', 'General'],
  ['booking', 'Booking'],
  ['trip', 'Trip'],
  ['payment', 'Payment'],
  ['partner', 'Partner'],
  ['affiliate', 'Affiliate'],
  ['content_creator', 'Creator'],
  ['supplier', 'Supplier'],
] as const;

async function invokeInquiries<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Not signed in.');
  const { data, error } = await supabase.functions.invoke<T>('admin-inquiries', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message || 'Could not load inquiries');
  if (!data) throw new Error('Could not load inquiries');
  if (typeof data === 'object' && data !== null && 'error' in data && typeof (data as { error: unknown }).error === 'string') {
    throw new Error((data as { error: string }).error);
  }
  return data;
}

function statusTone(label: string): string {
  if (label === 'Resolved') return 'bg-[#ecfdf3] text-[#166534]';
  if (label === 'Spam') return 'bg-[#f4f4f5] text-[#52525b]';
  if (label === 'Awaiting response') return 'bg-[#eff6ff] text-[#073b83]';
  return 'bg-[#fff7ed] text-[#9a3412]';
}

export default function AdminInquiriesPanel() {
  const [folder, setFolder] = useState<InquiryFolder>('open');
  const [items, setItems] = useState<InquiryListItem[]>([]);
  const [counts, setCounts] = useState<Counts>({ all: 0, unread: 0, open: 0, awaiting: 0, resolved: 0, spam: 0 });
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [category, setCategory] = useState('');
  const [assigned, setAssigned] = useState('');
  const [sort, setSort] = useState('newest');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reply, setReply] = useState('');
  const [note, setNote] = useState('');
  const [assignee, setAssignee] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'spam' | 'bulk-spam' | 'reply' | null>(null);
  const pageSize = 25;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await invokeInquiries<{
        items: InquiryListItem[];
        total: number;
        counts: Counts;
        assignees: Assignee[];
      }>({
        action: 'list',
        folder,
        query,
        category: category || undefined,
        assigned: assigned || undefined,
        sort,
        page,
        pageSize,
      });
      setItems(payload.items ?? []);
      setTotal(payload.total ?? 0);
      setCounts(payload.counts ?? counts);
      setAssignees(payload.assignees ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load inquiries');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [folder, query, category, assigned, sort, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const openInquiry = async (id: string) => {
    setError(null);
    try {
      const payload = await invokeInquiries<Detail>({ action: 'detail', inquiryId: id });
      setDetail(payload);
      setReply('');
      setNote('');
      setAssignee(payload.item.assigned_to ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this inquiry');
    }
  };

  const run = async (body: Record<string, unknown>, refreshDetail = true) => {
    setBusy(true);
    setError(null);
    try {
      await invokeInquiries(body);
      await load();
      if (refreshDetail && detail?.item.id) await openInquiry(detail.item.id);
      setSelected([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update inquiries');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const copyValue = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setError('Could not copy that detail.');
    }
  };

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const allSelected = items.length > 0 && items.every((item) => selected.includes(item.id));
  const status = detail ? inquiryStatusLabel(detail.item) : '';
  const history = useMemo(() => {
    if (!detail) return [];
    return [
      {
        id: 'original',
        kind: 'Received',
        author: detail.item.name,
        body: detail.item.message,
        at: detail.item.created_at,
      },
      ...detail.replies.map((item) => ({
        id: item.id,
        kind: item.email_status === 'sent' ? 'Reply sent' : 'Reply recorded',
        author: item.author_email,
        body: item.body,
        at: item.created_at,
      })),
      ...detail.notes.map((item) => ({
        id: item.id,
        kind: 'Internal note',
        author: item.author_email,
        body: item.body,
        at: item.created_at,
      })),
    ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }, [detail]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">Inquiries</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="tv-btn-secondary inline-flex h-9 items-center gap-2 px-3 text-[13px]"
            onClick={() => setSearchOpen((open) => !open)}
          >
            <Search className="h-4 w-4" aria-hidden />
            Search inquiries
          </button>
          <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setFiltersOpen((open) => !open)}>
            Filters
          </button>
          <button
            type="button"
            className="tv-btn-secondary inline-flex h-9 items-center gap-2 px-3 text-[13px]"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
            Refresh
          </button>
        </div>
      </div>

      {searchOpen ? (
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" aria-hidden />
          <input
            className="tv-input h-9 w-full text-sm"
            style={{ paddingLeft: '2.25rem' }}
            value={query}
            onChange={(e) => {
              setPage(1);
              setQuery(e.target.value);
            }}
            placeholder="Search inquiries"
            aria-label="Search inquiries"
          />
        </label>
      ) : null}

      {filtersOpen ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <select className="tv-input h-9 text-sm" aria-label="Category" value={category} onChange={(e) => { setPage(1); setCategory(e.target.value); }}>
            {CATEGORIES.map(([value, label]) => (
              <option key={value || 'all'} value={value}>{label}</option>
            ))}
          </select>
          <select className="tv-input h-9 text-sm" aria-label="Assignment" value={assigned} onChange={(e) => { setPage(1); setAssigned(e.target.value); }}>
            <option value="">Anyone</option>
            <option value="unassigned">Unassigned</option>
            {assignees.map((item) => (
              <option key={item.email} value={item.email}>{item.name}</option>
            ))}
          </select>
          <select className="tv-input h-9 text-sm" aria-label="Sort inquiries" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="sender">Sender name</option>
          </select>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setFolder(tab.id);
              setPage(1);
              setSelected([]);
              setDetail(null);
            }}
            className={`h-8 rounded-md px-2.5 text-[13px] ${
              folder === tab.id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b] hover:bg-[#f4f4f5]'
            }`}
          >
            {tab.label} · {counts[tab.id] ?? 0}
          </button>
        ))}
      </div>

      {error ? <NoticeCallout title="Inquiries" tone="danger">{error}</NoticeCallout> : null}

      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#e5e7eb] bg-white px-3 py-2">
          <p className="text-[13px] text-[#52525b]">{selected.length} selected</p>
          <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" disabled={busy} onClick={() => void run({ action: 'mark_read', inquiryIds: selected }, false)}>
            Mark as read
          </button>
          <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" disabled={busy} onClick={() => void run({ action: 'resolve', inquiryIds: selected }, false)}>
            Mark as resolved
          </button>
          <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" disabled={busy} onClick={() => setConfirm('bulk-spam')}>
            Move to spam
          </button>
          <select
            className="tv-input h-8 text-[12px]"
            aria-label="Assign selected inquiries"
            defaultValue=""
            onChange={(e) => {
              const value = e.target.value;
              if (!value) return;
              void run({ action: 'assign', inquiryIds: selected, assignee: value === 'unassigned' ? '' : value }, false);
              e.target.value = '';
            }}
          >
            <option value="">Assign to employee</option>
            <option value="unassigned">Unassigned</option>
            {assignees.map((item) => (
              <option key={item.email} value={item.email}>{item.name}</option>
            ))}
          </select>
        </div>
      ) : null}

      <div className={`grid gap-3 ${detail ? 'lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]' : ''}`}>
        <section className={`overflow-hidden rounded-lg border border-[#e5e7eb] bg-white ${detail ? 'hidden lg:block' : ''}`}>
          <div className="flex items-center gap-2 border-b border-[#e5e7eb] px-3 py-2 text-[12px] text-[#71717a]">
            <input
              type="checkbox"
              aria-label="Select all inquiries on this page"
              checked={allSelected}
              onChange={(e) => setSelected(e.target.checked ? items.map((item) => item.id) : [])}
            />
            <span>{inquiryCountLabel(total)}</span>
          </div>
          {items.length === 0 && !loading ? (
            <p className="px-3 py-8 text-center text-sm text-[#71717a]">No inquiries in this folder.</p>
          ) : null}
          <ul>
            {items.map((item) => {
              const unread = inquiryIsUnread(item);
              const label = inquiryStatusLabel(item);
              const active = detail?.item.id === item.id;
              return (
                <li key={item.id} className={`border-b border-[#f4f4f5] ${active ? 'bg-[#f0f4fa]' : 'hover:bg-[#fafafa]'}`}>
                  <div className="flex items-start gap-2 px-3 py-2.5">
                    <input
                      type="checkbox"
                      className="mt-2"
                      aria-label={`Select ${item.subject || 'inquiry'}`}
                      checked={selected.includes(item.id)}
                      onChange={(e) => {
                        setSelected((current) => e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id));
                      }}
                    />
                    <button type="button" className="flex min-w-0 flex-1 items-start gap-3 text-left" onClick={() => void openInquiry(item.id)}>
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e8eef8] text-[11px] font-semibold text-[#073b83]">
                        {inquiryInitials(item.name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className={`truncate text-[13px] ${unread ? 'font-semibold text-[#18181b]' : 'font-medium text-[#3f3f46]'}`}>{item.name}</span>
                          <span className="shrink-0 text-[11px] text-[#71717a]">{formatInquiryWhen(item.created_at)}</span>
                        </span>
                        <span className={`mt-0.5 block truncate text-[13px] ${unread ? 'font-semibold text-[#18181b]' : 'text-[#3f3f46]'}`}>{item.subject || 'No subject'}</span>
                        <span className="mt-0.5 block truncate text-[12px] text-[#71717a]">{item.preview}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-[#f4f4f5] px-2 py-0.5 text-[11px] text-[#52525b]">{inquiryCategoryLabel(item.inquiry_type)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusTone(label)}`}>{label}</span>
                        </span>
                      </span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between px-3 py-2 text-[12px] text-[#52525b]">
            <button type="button" className="tv-btn-secondary h-8 px-2.5" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button type="button" className="tv-btn-secondary h-8 px-2.5" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Next</button>
          </div>
        </section>

        {detail ? (
          <aside className="rounded-lg border border-[#e5e7eb] bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#18181b]">{detail.item.subject || 'No subject'}</h2>
                <p className="mt-1 text-sm text-[#3f3f46]">{detail.item.name}</p>
              </div>
              <button type="button" className="text-[13px] text-[#073b83]" onClick={() => setDetail(null)}>Back to inbox</button>
            </div>
            <dl className="mt-3 space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <dt className="text-[#71717a]">Email</dt>
                  <dd>{detail.item.email}</dd>
                </div>
                <button type="button" className="tv-btn-secondary inline-flex h-8 items-center gap-1 px-2 text-[12px]" onClick={() => void copyValue(detail.item.email)}>
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                  Copy
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <dt className="text-[#71717a]">Phone</dt>
                  <dd>{detail.item.phone || 'Not provided'}</dd>
                </div>
                {detail.item.phone ? (
                  <button type="button" className="tv-btn-secondary inline-flex h-8 items-center gap-1 px-2 text-[12px]" onClick={() => void copyValue(detail.item.phone || '')}>
                    <Copy className="h-3.5 w-3.5" aria-hidden />
                    Copy
                  </button>
                ) : null}
              </div>
              <div>
                <dt className="text-[#71717a]">Received</dt>
                <dd>{formatInquiryWhen(detail.item.created_at)}</dd>
              </div>
              <div>
                <dt className="text-[#71717a]">Category</dt>
                <dd>{inquiryCategoryLabel(detail.item.inquiry_type)}</dd>
              </div>
              {detail.item.reference_code ? (
                <div>
                  <dt className="text-[#71717a]">Reference</dt>
                  <dd>{detail.item.reference_code}</dd>
                </div>
              ) : null}
            </dl>

            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="tv-btn-primary h-8 px-3 text-[12px]" onClick={() => document.getElementById('inquiry-reply')?.focus()}>
                Reply
              </button>
              {status !== 'Resolved' && status !== 'Spam' ? (
                <button type="button" className="tv-btn-secondary h-8 px-3 text-[12px]" disabled={busy} onClick={() => void run({ action: 'resolve', inquiryId: detail.item.id })}>
                  Mark resolved
                </button>
              ) : null}
              {status === 'Resolved' || status === 'Spam' ? (
                <button type="button" className="tv-btn-secondary h-8 px-3 text-[12px]" disabled={busy} onClick={() => void run({ action: 'reopen', inquiryId: detail.item.id })}>
                  {status === 'Spam' ? 'Restore' : 'Reopen'}
                </button>
              ) : null}
              {status !== 'Spam' ? (
                <button type="button" className="tv-btn-secondary h-8 px-3 text-[12px]" disabled={busy} onClick={() => setConfirm('spam')}>
                  Mark as spam
                </button>
              ) : null}
              <button type="button" className="tv-btn-secondary h-8 px-3 text-[12px]" disabled={busy || Boolean(detail.item.read_at)} onClick={() => void run({ action: 'mark_read', inquiryId: detail.item.id })}>
                Mark as read
              </button>
            </div>

            <label className="mt-4 block text-[12px] text-[#71717a]">
              Assign to employee
              <select
                className="tv-input mt-1 h-9 w-full text-sm"
                value={assignee}
                onChange={(e) => {
                  setAssignee(e.target.value);
                  void run({ action: 'assign', inquiryId: detail.item.id, assignee: e.target.value });
                }}
              >
                <option value="">Unassigned</option>
                {assignees.map((item) => (
                  <option key={item.email} value={item.email}>{item.name}</option>
                ))}
              </select>
            </label>

            <div className="mt-4 space-y-3">
              {history.map((entry) => (
                <article key={entry.id} className={`rounded-md border px-3 py-2 ${entry.kind === 'Internal note' ? 'border-[#fde68a] bg-[#fffbeb]' : 'border-[#e5e7eb] bg-[#fafafa]'}`}>
                  <p className="text-[11px] text-[#71717a]">{entry.kind} · {entry.author} · {formatInquiryWhen(entry.at)}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-[#18181b]">{entry.body}</p>
                </article>
              ))}
            </div>

            {status !== 'Spam' ? (
              <div className="mt-4">
                <label htmlFor="inquiry-reply" className="text-[12px] text-[#71717a]">Reply</label>
                <textarea
                  id="inquiry-reply"
                  className="tv-input mt-1 w-full text-sm"
                  rows={4}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write a reply"
                />
                <button
                  type="button"
                  className="tv-btn-primary mt-2 h-8 px-3 text-[12px]"
                  disabled={busy || reply.trim().length < 2}
                  onClick={() => setConfirm('reply')}
                >
                  Send reply
                </button>
              </div>
            ) : null}

            <div className="mt-4">
              <label htmlFor="inquiry-note" className="text-[12px] text-[#71717a]">Internal note</label>
              <textarea
                id="inquiry-note"
                className="tv-input mt-1 w-full text-sm"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Visible only to Traverion employees"
              />
              <button
                type="button"
                className="tv-btn-secondary mt-2 h-8 px-3 text-[12px]"
                disabled={busy || note.trim().length < 3}
                onClick={() => void run({ action: 'add_note', inquiryId: detail.item.id, note }).then(() => setNote(''))}
              >
                Add internal note
              </button>
            </div>
          </aside>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm != null}
        title={
          confirm === 'reply'
            ? 'Send this reply?'
            : confirm === 'bulk-spam'
              ? 'Move selected inquiries to spam?'
              : 'Mark this inquiry as spam?'
        }
        description={
          confirm === 'reply'
            ? 'The reply is saved on this inquiry and emailed to the sender.'
            : 'The inquiry stays in the Spam folder and can be restored later.'
        }
        confirmLabel={confirm === 'reply' ? 'Send reply' : 'Move to spam'}
        destructive={confirm !== 'reply'}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm === 'reply' && detail) void run({ action: 'reply', inquiryId: detail.item.id, reply, sendEmail: true });
          else if (confirm === 'bulk-spam') void run({ action: 'mark_spam', inquiryIds: selected }, false);
          else if (detail) void run({ action: 'mark_spam', inquiryId: detail.item.id });
        }}
      />
    </div>
  );
}
