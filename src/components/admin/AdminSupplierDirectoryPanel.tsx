import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import { supabase } from '../../lib/supabase';
import { fetchAdminStaffRole } from '../../lib/admin-staff-role';
import {
  formatCommissionRate,
  supplierVerificationLabel,
  type SupplierDirectoryTab,
} from '../../lib/admin-supplier-directory';
import AdminSupplierProfile from './AdminSupplierProfile';

type DirectoryItem = {
  id: string;
  company_name: string;
  legal_name: string | null;
  email: string | null;
  phone: string | null;
  business_id: string | null;
  country: string | null;
  tab: SupplierDirectoryTab;
  verification_status: string | null;
  live_listings: number;
  confirmed_bookings: number;
  commission_bps: number | null;
  payout_status: string;
  test_account: boolean;
};

type DetailPayload = Parameters<typeof AdminSupplierProfile>[0]['detail'];

const TABS: Array<{ id: SupplierDirectoryTab; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'pending', label: 'Pending approval' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'archived', label: 'Archived' },
];

async function invokeDirectory<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Not signed in.');
  const { data, error } = await supabase.functions.invoke<T>('admin-supplier-directory', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message || 'Could not load suppliers');
  if (!data) throw new Error('Could not load suppliers');
  return data;
}

export default function AdminSupplierDirectoryPanel({ initialTab = 'active' }: { initialTab?: SupplierDirectoryTab }) {
  const [tab, setTab] = useState<SupplierDirectoryTab>(initialTab);
  const [items, setItems] = useState<DirectoryItem[]>([]);
  const [query, setQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [country, setCountry] = useState('');
  const [verification, setVerification] = useState('');
  const [payout, setPayout] = useState('');
  const [showTests, setShowTests] = useState(false);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailPayload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [payload, role] = await Promise.all([
        invokeDirectory<{ items: DirectoryItem[] }>({ action: 'list' }),
        fetchAdminStaffRole(),
      ]);
      setItems(Array.isArray(payload.items) ? payload.items : []);
      setOwner(role === 'owner');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load suppliers');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const raw = window.location.hash.replace(/^#/, '');
    const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '';
    const supplierId = new URLSearchParams(query).get('supplier');
    if (supplierId) void openProfile(supplierId);
  }, []);

  const productionItems = useMemo(
    () => items.filter((row) => showTests || !row.test_account),
    [items, showTests]
  );

  const counts = useMemo(() => {
    const next = { active: 0, pending: 0, rejected: 0, suspended: 0, archived: 0 };
    for (const row of productionItems) next[row.tab] += 1;
    return next;
  }, [productionItems]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return productionItems.filter((row) => {
      if (row.tab !== tab) return false;
      if (country && (row.country ?? '') !== country) return false;
      if (verification && (row.verification_status ?? '') !== verification) return false;
      if (payout && row.payout_status !== payout) return false;
      if (!needle) return true;
      return [row.company_name, row.legal_name, row.email, row.phone, row.business_id, row.id]
        .some((value) => String(value ?? '').toLowerCase().includes(needle));
    });
  }, [productionItems, tab, query, country, verification, payout]);

  const countries = useMemo(
    () => [...new Set(productionItems.map((row) => row.country).filter(Boolean))] as string[],
    [productionItems]
  );

  const openProfile = async (supplierId: string) => {
    setSelectedId(supplierId);
    setDetail(null);
    setError(null);
    try {
      setDetail(await invokeDirectory<DetailPayload>({ action: 'detail', supplierId }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load supplier');
    }
  };

  if (selectedId) {
    return detail ? (
      <AdminSupplierProfile
        detail={detail}
        onBack={() => { setSelectedId(null); setDetail(null); }}
        onReload={async () => { await load(); await openProfile(selectedId); }}
        onAddNote={async (note) => {
          await invokeDirectory({ action: 'add_note', supplierId: selectedId, note });
          await openProfile(selectedId);
        }}
      />
    ) : (
      <div className="space-y-3">
        <button type="button" className="text-sm font-medium text-[#073b83]" onClick={() => setSelectedId(null)}>Back to suppliers</button>
        {error ? <NoticeCallout title="Supplier profile" tone="danger">{error}</NoticeCallout> : <p className="text-sm text-[#71717a]">Loading supplier…</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">Suppliers</h1>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Supplier status">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`h-8 rounded-md px-2.5 text-[13px] ${tab === item.id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'}`}
            onClick={() => setTab(item.id)}
          >
            {item.label} {counts[item.id]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="tv-input h-9 min-w-[16rem] flex-1 text-sm"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search company, email, phone or ID"
          aria-label="Search suppliers"
        />
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setFiltersOpen((open) => !open)}>
          Filters
        </button>
        {owner ? (
          <label className="flex items-center gap-2 text-[13px] text-[#52525b]">
            <input type="checkbox" checked={showTests} onChange={(e) => setShowTests(e.target.checked)} />
            Show test accounts
          </label>
        ) : null}
      </div>

      {filtersOpen ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <select className="tv-input h-9 text-sm" aria-label="Country" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">All countries</option>
            {countries.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
          <select className="tv-input h-9 text-sm" aria-label="Verification" value={verification} onChange={(e) => setVerification(e.target.value)}>
            <option value="">All verification statuses</option>
            <option value="verified">Verified</option>
            <option value="pending">Pending approval</option>
            <option value="rejected">Rejected</option>
          </select>
          <select className="tv-input h-9 text-sm" aria-label="Payout status" value={payout} onChange={(e) => setPayout(e.target.value)}>
            <option value="">All payout statuses</option>
            {['Connected', 'Pending verification', 'Restricted', 'Disconnected', 'Not connected'].map((status) => (
              <option key={status} value={status}>{status}</option>
            ))}
          </select>
        </div>
      ) : null}

      {error ? <NoticeCallout title="Could not load suppliers" tone="danger">{error}</NoticeCallout> : null}

      <div className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
        <table className="min-w-full text-left text-[13px]">
          <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
            <tr>
              <th className="px-3 py-2 font-medium">Company</th>
              <th className="px-3 py-2 font-medium">Country</th>
              <th className="px-3 py-2 font-medium">Verification</th>
              <th className="px-3 py-2 font-medium">Live listings</th>
              <th className="px-3 py-2 font-medium">Confirmed bookings</th>
              <th className="px-3 py-2 font-medium">Commission</th>
              <th className="px-3 py-2 font-medium">Payout status</th>
              <th className="px-3 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className="cursor-pointer border-b border-[#f4f4f5] last:border-0 hover:bg-[#f8fafc]" onClick={() => void openProfile(row.id)}>
                <td className="px-3 py-2">
                  <p className="font-medium text-[#18181b]">{row.company_name}</p>
                  <p className="text-[12px] text-[#71717a]">{row.email || 'Email released'}</p>
                </td>
                <td className="px-3 py-2">{row.country || '—'}</td>
                <td className="px-3 py-2">{supplierVerificationLabel(row.verification_status)}</td>
                <td className="px-3 py-2 tabular-nums">{row.live_listings}</td>
                <td className="px-3 py-2 tabular-nums">{row.confirmed_bookings}</td>
                <td className="px-3 py-2">{formatCommissionRate(row.commission_bps)}</td>
                <td className="px-3 py-2">{row.payout_status}</td>
                <td className="px-3 py-2">
                  <button type="button" className="font-medium text-[#073b83]" onClick={(event) => { event.stopPropagation(); void openProfile(row.id); }}>
                    View
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && visible.length === 0 ? <p className="px-3 py-8 text-center text-sm text-[#71717a]">No suppliers in this view.</p> : null}
      </div>
    </div>
  );
}
