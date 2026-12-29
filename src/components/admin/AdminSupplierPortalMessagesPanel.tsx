import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import ConfirmDialog from '../feedback/ConfirmDialog';
import { supabase } from '../../lib/supabase';
import {
  announcementTypeLabel,
  audienceLabel,
  canPublishAudience,
  recipientCountLabel,
  supplierInitials,
  supplierPlaceLabel,
  type AnnouncementTab,
  type AnnouncementType,
  type AudienceMode,
} from '../../lib/admin-supplier-announcements';

type SupplierHit = {
  id: string;
  company_name: string;
  legal_name: string | null;
  email: string | null;
  city: string | null;
  country: string | null;
  logo_url: string | null;
  verification_label: string;
  archived?: boolean;
  test_account?: boolean;
};

type Announcement = {
  id: string;
  title: string;
  body: string;
  variant: string;
  audience: string;
  supplier_user_id: string | null;
  created_at: string;
  status: string | null;
  published_by: string | null;
  publish_at: string | null;
  expires_at: string | null;
  action_label: string | null;
  action_url: string | null;
  audience_filter: Record<string, unknown> | null;
  recipient_count: number | null;
  tab: AnnouncementTab;
};

const TABS: Array<{ id: AnnouncementTab; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'expired', label: 'Expired' },
  { id: 'archived', label: 'Archived' },
];

const TYPES: Array<{ id: AnnouncementType; label: string }> = [
  { id: 'info', label: 'Information' },
  { id: 'success', label: 'Success' },
  { id: 'warning', label: 'Warning' },
  { id: 'urgent', label: 'Urgent' },
  { id: 'maintenance', label: 'Maintenance' },
];

async function invokeAnnouncements<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Not signed in.');
  const { data, error } = await supabase.functions.invoke<T>('admin-supplier-announcements', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message || 'Could not load announcements');
  if (!data) throw new Error('Could not load announcements');
  if (typeof data === 'object' && data !== null && 'error' in data && typeof (data as { error: unknown }).error === 'string') {
    throw new Error((data as { error: string }).error);
  }
  return data;
}

function typeClass(type: string): string {
  if (type === 'success') return 'border-emerald-200 bg-emerald-50 text-emerald-950';
  if (type === 'warning') return 'border-amber-200 bg-amber-50 text-amber-950';
  if (type === 'urgent') return 'border-rose-200 bg-rose-50 text-rose-950';
  if (type === 'maintenance') return 'border-slate-200 bg-slate-50 text-slate-900';
  return 'border-sky-200 bg-sky-50 text-sky-950';
}

function formatWhen(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function toLocalInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function AdminSupplierPortalMessagesPanel() {
  const [tab, setTab] = useState<AnnouncementTab>('active');
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [variant, setVariant] = useState<AnnouncementType>('info');
  const [audience, setAudience] = useState<AudienceMode>('all');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SupplierHit[]>([]);
  const [selected, setSelected] = useState<SupplierHit[]>([]);
  const [country, setCountry] = useState('');
  const [destination, setDestination] = useState('');
  const [verification, setVerification] = useState('verified');
  const [productType, setProductType] = useState('tour');
  const [options, setOptions] = useState<{ countries: string[]; destinations: string[] }>({ countries: [], destinations: [] });
  const [recipientCount, setRecipientCount] = useState(0);
  const [actionLabel, setActionLabel] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [publishAt, setPublishAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [preview, setPreview] = useState<Announcement | null>(null);
  const [confirm, setConfirm] = useState<'publish' | 'broadcast' | 'unpublish' | 'archive' | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const filter = useMemo(() => {
    if (audience === 'suppliers') return { supplier_ids: selected.map((item) => item.id) };
    if (audience === 'country') return { country };
    if (audience === 'destination') return { destination };
    if (audience === 'verification') return { verification };
    if (audience === 'product_type') return { product_type: productType };
    return {};
  }, [audience, selected, country, destination, verification, productType]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await invokeAnnouncements<{ items: Announcement[] }>({ action: 'list' });
      setItems(payload.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load announcements');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void invokeAnnouncements<{ countries: string[]; destinations: string[] }>({ action: 'audience_options' })
      .then((payload) => setOptions({ countries: payload.countries ?? [], destinations: payload.destinations ?? [] }))
      .catch(() => undefined);
  }, [load]);

  useEffect(() => {
    if (!composerOpen) return;
    const handle = window.setTimeout(() => {
      void invokeAnnouncements<{ recipient_count: number }>({ action: 'preview_audience', audience, filter })
        .then((payload) => setRecipientCount(payload.recipient_count ?? 0))
        .catch(() => setRecipientCount(0));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [composerOpen, audience, filter]);

  useEffect(() => {
    if (!composerOpen || audience !== 'suppliers' || query.trim().length < 1) {
      setHits([]);
      return;
    }
    const handle = window.setTimeout(() => {
      void invokeAnnouncements<{ items: SupplierHit[] }>({ action: 'search_suppliers', query })
        .then((payload) => setHits(payload.items ?? []))
        .catch(() => setHits([]));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [composerOpen, audience, query]);

  const resetComposer = () => {
    setEditingId(null);
    setTitle('');
    setMessage('');
    setVariant('info');
    setAudience('all');
    setQuery('');
    setSelected([]);
    setActionLabel('');
    setActionUrl('');
    setPublishAt('');
    setExpiresAt('');
  };

  const openComposer = (row?: Announcement) => {
    if (!row) {
      resetComposer();
      setComposerOpen(true);
      return;
    }
    setEditingId(row.id);
    setTitle(row.title);
    setMessage(row.body);
    setVariant((['info', 'success', 'warning', 'urgent', 'maintenance'].includes(row.variant) ? row.variant : 'info') as AnnouncementType);
    const mode = row.audience === 'supplier' || row.audience === 'suppliers' ? 'suppliers' : (row.audience as AudienceMode);
    setAudience(mode === 'all' || mode === 'suppliers' || mode === 'country' || mode === 'destination' || mode === 'verification' || mode === 'product_type' ? mode : 'suppliers');
    setCountry(String(row.audience_filter?.country ?? ''));
    setDestination(String(row.audience_filter?.destination ?? ''));
    setVerification(String(row.audience_filter?.verification ?? 'verified'));
    setProductType(String(row.audience_filter?.product_type ?? 'tour'));
    setActionLabel(row.action_label ?? '');
    setActionUrl(row.action_url ?? '');
    setPublishAt(toLocalInput(row.publish_at));
    setExpiresAt(toLocalInput(row.expires_at));
    const ids = Array.isArray(row.audience_filter?.supplier_ids)
      ? (row.audience_filter?.supplier_ids as string[])
      : row.supplier_user_id
        ? [row.supplier_user_id]
        : [];
    if (ids.length) {
      void invokeAnnouncements<{ items: SupplierHit[] }>({ action: 'search_suppliers', query: ids[0] }).then((payload) => {
        setSelected((payload.items ?? []).filter((item) => ids.includes(item.id)));
      });
    } else {
      setSelected([]);
    }
    setComposerOpen(true);
  };

  const save = async (publish: boolean, confirmBroadcast = false) => {
    setBusy(true);
    setError(null);
    try {
      await invokeAnnouncements({
        action: publish ? 'publish' : 'save',
        id: editingId,
        title,
        message,
        variant,
        audience,
        filter,
        actionLabel,
        actionUrl,
        publishAt: publishAt ? new Date(publishAt).toISOString() : null,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        confirmPublish: publish,
        confirmBroadcast,
      });
      setComposerOpen(false);
      resetComposer();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this announcement');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const visible = items.filter((item) => item.tab === tab);
  const publishReady =
    Boolean(title.trim() && message.trim()) &&
    canPublishAudience({
      mode: audience,
      supplierIds: selected.map((item) => item.id),
      country,
      destination,
      verification,
      productType,
      recipientCount,
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">Supplier announcements</h1>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
          </button>
          <button type="button" className="tv-btn-primary h-9 px-3 text-[13px]" onClick={() => openComposer()}>
            New announcement
          </button>
        </div>
      </div>

      {error ? <NoticeCallout title="Announcements" tone="danger">{error}</NoticeCallout> : null}

      {composerOpen ? (
        <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-3 rounded-lg border border-[#e5e7eb] bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{editingId ? 'Edit announcement' : 'New announcement'}</h2>
              <button type="button" className="text-[13px] text-[#073b83]" onClick={() => setComposerOpen(false)}>Close</button>
            </div>
            <label className="block text-[13px]">
              Announcement title
              <input className="tv-input mt-1 w-full text-sm" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="block text-[13px]">
              Message
              <textarea className="tv-input mt-1 min-h-[7rem] w-full text-sm" value={message} onChange={(e) => setMessage(e.target.value)} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-[13px]">
                Announcement type
                <select className="tv-input mt-1 w-full text-sm" value={variant} onChange={(e) => setVariant(e.target.value as AnnouncementType)}>
                  {TYPES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <label className="block text-[13px]">
                Audience
                <select className="tv-input mt-1 w-full text-sm" value={audience} onChange={(e) => setAudience(e.target.value as AudienceMode)}>
                  <option value="all">All active suppliers</option>
                  <option value="suppliers">Specific suppliers</option>
                  <option value="country">Suppliers by country</option>
                  <option value="destination">Suppliers by destination</option>
                  <option value="verification">Suppliers by verification status</option>
                  <option value="product_type">Suppliers by product type</option>
                </select>
              </label>
            </div>

            {audience === 'suppliers' ? (
              <div>
                <label className="relative block">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
                  <input
                    className="tv-input w-full text-sm"
                    style={{ paddingLeft: '2.25rem' }}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search suppliers"
                    aria-label="Search suppliers"
                  />
                </label>
                {hits.length > 0 ? (
                  <ul className="mt-2 overflow-hidden rounded-md border border-[#e5e7eb]">
                    {hits.map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[#f8fafc]"
                          onClick={() => {
                            setSelected((current) => current.some((item) => item.id === hit.id) ? current : [...current, hit]);
                            setQuery('');
                            setHits([]);
                          }}
                        >
                          {hit.logo_url ? <img src={hit.logo_url} alt="" className="h-8 w-8 rounded-full object-cover" /> : (
                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8eef8] text-[11px] font-semibold text-[#073b83]">{supplierInitials(hit.company_name)}</span>
                          )}
                          <span className="min-w-0">
                            <span className="block text-[13px] font-medium">{hit.company_name}</span>
                            <span className="block truncate text-[12px] text-[#71717a]">{hit.email || 'No email'} · {supplierPlaceLabel(hit.city, hit.country)} · {hit.verification_label}</span>
                            {hit.legal_name && hit.legal_name !== hit.company_name ? <span className="block text-[12px] text-[#71717a]">{hit.legal_name}</span> : null}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selected.map((item) => (
                    <span key={item.id} className="inline-flex items-center gap-1 rounded-full bg-[#f0f4fa] px-2 py-1 text-[12px] text-[#073b83]">
                      {item.company_name}{item.email ? ` · ${item.email}` : ''}
                      <button type="button" aria-label={`Remove ${item.company_name}`} onClick={() => setSelected((current) => current.filter((row) => row.id !== item.id))}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {audience === 'country' ? (
              <select className="tv-input w-full text-sm" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country">
                <option value="">Choose a country</option>
                {options.countries.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            ) : null}
            {audience === 'destination' ? (
              <select className="tv-input w-full text-sm" value={destination} onChange={(e) => setDestination(e.target.value)} aria-label="Destination">
                <option value="">Choose a destination</option>
                {options.destinations.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            ) : null}
            {audience === 'verification' ? (
              <select className="tv-input w-full text-sm" value={verification} onChange={(e) => setVerification(e.target.value)} aria-label="Verification status">
                <option value="verified">Verified</option>
                <option value="pending">Pending approval</option>
                <option value="rejected">Rejected</option>
              </select>
            ) : null}
            {audience === 'product_type' ? (
              <select className="tv-input w-full text-sm" value={productType} onChange={(e) => setProductType(e.target.value)} aria-label="Product type">
                <option value="tour">Tours</option>
                <option value="stay">Stays</option>
                <option value="rental">Rentals</option>
              </select>
            ) : null}

            <p className="text-[13px] text-[#3f3f46]">{recipientCountLabel(recipientCount)} · Shown on the supplier Home dashboard</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-[13px]">
                Action button
                <input className="tv-input mt-1 w-full text-sm" value={actionLabel} onChange={(e) => setActionLabel(e.target.value)} placeholder="Optional" />
              </label>
              <label className="block text-[13px]">
                Destination link
                <input className="tv-input mt-1 w-full text-sm" value={actionUrl} onChange={(e) => setActionUrl(e.target.value)} placeholder="Optional" />
              </label>
              <label className="block text-[13px]">
                Publish date and time
                <input type="datetime-local" className="tv-input mt-1 w-full text-sm" value={publishAt} onChange={(e) => setPublishAt(e.target.value)} />
              </label>
              <label className="block text-[13px]">
                Expiration date and time
                <input type="datetime-local" className="tv-input mt-1 w-full text-sm" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={busy || !title.trim() || !message.trim()} onClick={() => void save(false)}>
                Save draft
              </button>
              <button
                type="button"
                className="tv-btn-primary h-9 px-3 text-[13px]"
                disabled={busy || !publishReady}
                onClick={() => setConfirm(audience === 'all' ? 'broadcast' : 'publish')}
              >
                Publish
              </button>
            </div>
          </div>

          <aside className={`rounded-lg border p-4 ${typeClass(variant)}`}>
            <p className="text-[11px] font-medium uppercase tracking-wide opacity-70">Supplier Home preview</p>
            <p className="mt-2 text-sm font-semibold">{title || 'Announcement title'}</p>
            <p className="mt-1 whitespace-pre-wrap text-sm">{message || 'The announcement message appears here.'}</p>
            {actionLabel ? <p className="mt-3 text-[13px] font-medium underline">{actionLabel}</p> : null}
            <p className="mt-3 text-[12px] opacity-70">{announcementTypeLabel(variant)}</p>
          </aside>
        </section>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`h-8 rounded-md px-2.5 text-[13px] ${tab === item.id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b] hover:bg-[#f4f4f5]'}`}
          >
            {item.label} · {items.filter((row) => row.tab === item.id).length}
          </button>
        ))}
      </div>

      <section className="overflow-hidden rounded-lg border border-[#e5e7eb] bg-white">
        {visible.length === 0 ? <p className="px-3 py-8 text-center text-sm text-[#71717a]">No announcements in this folder.</p> : null}
        <ul>
          {visible.map((item) => (
            <li key={item.id} className="border-b border-[#f4f4f5] px-3 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#18181b]">{item.title}</p>
                  <p className="mt-1 text-[12px] text-[#71717a]">
                    {audienceLabel(item.audience, item.audience_filter)} · {recipientCountLabel(item.recipient_count ?? (item.audience === 'supplier' ? 1 : 0))} · {item.published_by || 'Traverion'} · {formatWhen(item.publish_at || item.created_at)} · Expires {formatWhen(item.expires_at)} · {item.tab}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" onClick={() => setPreview(item)}>Preview</button>
                  <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" onClick={() => openComposer(item)}>Edit</button>
                  <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" onClick={() => void invokeAnnouncements({ action: 'duplicate', id: item.id }).then(() => load()).catch((e) => setError(e instanceof Error ? e.message : 'Could not duplicate'))}>Duplicate</button>
                  {item.tab === 'active' || item.tab === 'scheduled' ? (
                    <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" onClick={() => { setPendingId(item.id); setConfirm('unpublish'); }}>Unpublish</button>
                  ) : null}
                  {item.tab !== 'archived' ? (
                    <button type="button" className="tv-btn-secondary h-8 px-2.5 text-[12px]" onClick={() => { setPendingId(item.id); setConfirm('archive'); }}>Archive</button>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {preview ? (
        <div className={`rounded-lg border p-4 ${typeClass(preview.variant)}`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">{preview.title}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{preview.body}</p>
              {preview.action_label ? <p className="mt-2 text-[13px] font-medium underline">{preview.action_label}</p> : null}
            </div>
            <button type="button" className="text-[13px]" onClick={() => setPreview(null)}>Close</button>
          </div>
        </div>
      ) : null}

      {confirm === 'publish' || confirm === 'broadcast' ? (
        <div className="fixed inset-0 z-[55000] flex items-center justify-center bg-black/40 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="announcement-publish-title" className="w-full max-w-lg rounded-lg bg-white p-4 shadow-xl">
            <h2 id="announcement-publish-title" className="text-base font-semibold text-[#18181b]">
              {confirm === 'broadcast' ? 'Publish to all active suppliers?' : 'Publish this announcement?'}
            </h2>
            <div className={`mt-3 rounded-lg border p-3 ${typeClass(variant)}`}>
              <p className="text-sm font-semibold">{title}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{message}</p>
            </div>
            <dl className="mt-3 space-y-1 text-[13px] text-[#3f3f46]">
              <div><dt className="inline font-medium">Audience: </dt><dd className="inline">{audienceLabel(audience, filter)}</dd></div>
              <div><dt className="inline font-medium">Recipients: </dt><dd className="inline">{recipientCountLabel(recipientCount)}</dd></div>
              <div><dt className="inline font-medium">Delivery: </dt><dd className="inline">Supplier Home dashboard</dd></div>
              <div><dt className="inline font-medium">Expires: </dt><dd className="inline">{expiresAt ? formatWhen(new Date(expiresAt).toISOString()) : 'No expiry'}</dd></div>
            </dl>
            {confirm === 'broadcast' ? (
              <p className="mt-3 text-[13px] text-[#3f3f46]">This sends the announcement to every active supplier.</p>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
              <button
                type="button"
                className="tv-btn-primary h-9 px-3 text-[13px]"
                disabled={busy}
                onClick={() => void save(true, confirm === 'broadcast')}
              >
                {confirm === 'broadcast' ? 'Confirm broadcast' : 'Publish'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirm === 'unpublish' || confirm === 'archive'}
        title={confirm === 'unpublish' ? 'Unpublish this announcement?' : 'Archive this announcement?'}
        description="Suppliers will no longer see this announcement on Home."
        confirmLabel={confirm === 'unpublish' ? 'Unpublish' : 'Archive'}
        destructive
        busy={busy}
        onCancel={() => { setConfirm(null); setPendingId(null); }}
        onConfirm={() => {
          if (pendingId && confirm === 'unpublish') void invokeAnnouncements({ action: 'unpublish', id: pendingId }).then(() => { setConfirm(null); return load(); });
          else if (pendingId && confirm === 'archive') void invokeAnnouncements({ action: 'archive', id: pendingId }).then(() => { setConfirm(null); return load(); });
        }}
      />
    </div>
  );
}
