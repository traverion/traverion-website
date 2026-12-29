import { useCallback, useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import NoticeCallout from '../NoticeCallout';
import ConfirmDialog from '../feedback/ConfirmDialog';
import { supabase } from '../../lib/supabase';
import { customerCountLabel } from '../../lib/admin-customer-directory';

type CustomerRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  country: string | null;
  confirmed_bookings: number;
  net_spending: number;
  last_booking: string | null;
  registered_at: string | null;
  account_status: string;
};

type Profile = {
  role: string;
  item: CustomerRow & { lead_guest_phone: string | null };
  summary: { upcoming: number; completed: number; cancelled: number; spending: number | null; refunded: number | null };
  bookings: Array<{
    id: string;
    reference: string | null;
    experience: string;
    supplier: string;
    travel_date: string | null;
    participants: number | null;
    amount: number;
    booking_status: string | null;
    payment_status: string | null;
  }>;
  payments: Array<{ reference: string | null; amount: number; refunded: number; payment_status: string | null; refund_eligible: boolean; booking_id: string }>;
  support: Array<{ public_reference: string; status: string; reported_at: string | null }>;
  notes: Array<{ id: string; body: string; created_at: string }>;
  notes_available: boolean;
  activity: Array<{ at: string | null; label: string }>;
};

async function invokeCustomers<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Not signed in.');
  const { data, error } = await supabase.functions.invoke<T>('admin-customer-directory', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) throw new Error(error.message || 'Could not load customers');
  if (!data) throw new Error('Could not load customers');
  return data;
}

function money(value: number | null | undefined): string {
  if (value == null) return 'Restricted';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(value);
}

export default function AdminCustomersPanel() {
  const [items, setItems] = useState<CustomerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('registered_desc');
  const [status, setStatus] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [includeInternal, setIncludeInternal] = useState(false);
  const [role, setRole] = useState('owner');
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [tab, setTab] = useState('Overview');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [dangerOpen, setDangerOpen] = useState(false);
  const [pendingAccess, setPendingAccess] = useState<'restrict' | 'restore' | null>(null);
  const pageSize = 20;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await invokeCustomers<{ items: CustomerRow[]; total: number; role: string }>({
        action: 'list',
        query,
        page,
        pageSize,
        sort,
        status: status || undefined,
        includeInternal,
      });
      setItems(payload.items ?? []);
      setTotal(payload.total ?? 0);
      setRole(payload.role ?? 'owner');
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load customers');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [query, page, sort, status, includeInternal]);

  useEffect(() => {
    void load();
  }, [load]);

  const openProfile = async (customerId: string) => {
    setError(null);
    try {
      setProfile(await invokeCustomers<Profile>({ action: 'detail', customerId }));
      setTab('Overview');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load customer');
    }
  };

  if (profile) {
    const tabs = ['Overview', 'Bookings', 'Payments & refunds', 'Support', 'Activity', 'Internal notes'];
    return (
      <div className="space-y-4">
        <button type="button" className="text-sm font-medium text-[#073b83]" onClick={() => setProfile(null)}>Back to customers</button>
        {error ? <NoticeCallout title="Customer profile" tone="danger">{error}</NoticeCallout> : null}
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">{profile.item.name}</h1>
              <p className="text-sm text-[#52525b]">{profile.item.account_status}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {profile.item.email ? <a className="tv-btn-secondary inline-flex h-9 items-center px-3 text-[13px]" href={`mailto:${profile.item.email}`}>Contact customer</a> : null}
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setTab('Bookings')}>View bookings</button>
              <a className="tv-btn-secondary inline-flex h-9 items-center px-3 text-[13px]" href="#support_cases">Open support case</a>
            </div>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
            <div><dt className="text-[#71717a]">Email</dt><dd>{profile.item.email || '—'}</dd></div>
            <div><dt className="text-[#71717a]">Phone</dt><dd>{profile.item.phone || 'Not on file'}</dd></div>
            <div><dt className="text-[#71717a]">Country</dt><dd>{profile.item.country || '—'}</dd></div>
            <div><dt className="text-[#71717a]">Member since</dt><dd>{profile.item.registered_at?.slice(0, 10) || '—'}</dd></div>
            <div><dt className="text-[#71717a]">Lead guest phone</dt><dd>{profile.item.lead_guest_phone || 'Not on file'}</dd></div>
          </dl>
        </section>
        <section className="grid gap-2 sm:grid-cols-5">
          {[
            ['Upcoming bookings', String(profile.summary.upcoming)],
            ['Completed bookings', String(profile.summary.completed)],
            ['Cancelled bookings', String(profile.summary.cancelled)],
            ['Total spending', money(profile.summary.spending)],
            ['Total refunded', money(profile.summary.refunded)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2.5">
              <p className="text-[12px] text-[#71717a]">{label}</p>
              <p className="mt-1 text-sm font-semibold">{value}</p>
            </div>
          ))}
        </section>
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((name) => (
            <button key={name} type="button" className={`h-8 rounded-md px-2.5 text-[13px] ${tab === name ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'}`} onClick={() => setTab(name)}>{name}</button>
          ))}
        </div>
        {tab === 'Overview' || tab === 'Bookings' ? (
          <section className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
            <table className="min-w-full text-left text-[13px]">
              <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
                <tr>
                  <th className="px-3 py-2 font-medium">Reference</th>
                  <th className="px-3 py-2 font-medium">Experience</th>
                  <th className="px-3 py-2 font-medium">Supplier</th>
                  <th className="px-3 py-2 font-medium">Travel date</th>
                  <th className="px-3 py-2 font-medium">Participants</th>
                  <th className="px-3 py-2 font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {profile.bookings.map((booking) => (
                  <tr key={booking.id} className="border-b border-[#f4f4f5]">
                    <td className="px-3 py-2"><a className="font-medium text-[#073b83]" href={`#bookings?booking=${booking.id}`}>{booking.reference || 'Booking'}</a></td>
                    <td className="px-3 py-2">{booking.experience}</td>
                    <td className="px-3 py-2">{booking.supplier}</td>
                    <td className="px-3 py-2">{booking.travel_date || '—'}</td>
                    <td className="px-3 py-2">{booking.participants ?? '—'}</td>
                    <td className="px-3 py-2">{money(booking.amount)}</td>
                    <td className="px-3 py-2">{booking.booking_status} · {booking.payment_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
        {tab === 'Payments & refunds' ? (
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
            {profile.payments.map((payment) => (
              <p key={payment.booking_id} className="border-b border-[#f4f4f5] py-2">
                {payment.reference} · {money(payment.amount)} · refunded {money(payment.refunded)} · {payment.payment_status}
                {payment.refund_eligible ? ' · Refund can be reviewed' : ''}
                {' '}<a className="font-medium text-[#073b83]" href={`#bookings?booking=${payment.booking_id}`}>Review refund eligibility</a>
              </p>
            ))}
            {profile.payments.length === 0 ? <p className="text-[#71717a]">No payments to show.</p> : null}
          </section>
        ) : null}
        {tab === 'Support' ? (
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
            {profile.support.map((row) => <p key={row.public_reference}>{row.public_reference} · {row.status}</p>)}
            {profile.support.length === 0 ? <p className="text-[#71717a]">No support cases.</p> : null}
          </section>
        ) : null}
        {tab === 'Activity' ? (
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm">
            {profile.activity.map((row, index) => <p key={`${row.at}-${index}`}>{row.at ? String(row.at).slice(0, 10) : '—'} · {row.label}</p>)}
          </section>
        ) : null}
        {tab === 'Internal notes' ? (
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-4 text-sm space-y-3">
            {profile.notes.map((row) => <p key={row.id}>{row.created_at.slice(0, 10)} · {row.body}</p>)}
            {profile.notes_available ? (
              <>
                <textarea className="tv-input w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Internal note" />
                <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={note.trim().length < 3} onClick={() => void invokeCustomers({ action: 'add_note', customerId: profile.item.id, note }).then(() => openProfile(profile.item.id)).then(() => setNote(''))}>Add internal note</button>
              </>
            ) : <p className="text-[#71717a]">Notes are not available.</p>}
            {role === 'owner' ? (
              <div>
                <button type="button" className="font-semibold" onClick={() => setDangerOpen((open) => !open)}>Danger zone</button>
                {dangerOpen ? (
                  <div className="mt-2 space-y-2">
                    <textarea className="tv-input w-full" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Account access reason" />
                    {profile.item.account_status === 'Restricted' ? (
                      <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={reason.trim().length < 8} onClick={() => setPendingAccess('restore')}>Restore account access</button>
                    ) : (
                      <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={reason.trim().length < 8} onClick={() => setPendingAccess('restrict')}>Restrict account access</button>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
        <ConfirmDialog
          open={pendingAccess != null}
          title={pendingAccess === 'restore' ? 'Restore this account?' : 'Restrict this account?'}
          description="This changes sign-in access only. Bookings and payment history stay in place."
          confirmLabel="Confirm"
          destructive={pendingAccess === 'restrict'}
          onCancel={() => setPendingAccess(null)}
          onConfirm={() => {
            if (!pendingAccess) return;
            void invokeCustomers({ action: pendingAccess, customerId: profile.item.id, reason }).then(() => {
              setPendingAccess(null);
              return openProfile(profile.item.id);
            }).catch((e) => setError(e instanceof Error ? e.message : 'Could not update access'));
          }}
        />
      </div>
    );
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Customers</h1>
          <p className="text-sm text-[#52525b]">{loaded ? customerCountLabel(total, 'customer') : 'Loading customers'}</p>
        </div>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
          <input className="tv-input h-9 w-full pl-9 text-sm" value={query} onChange={(e) => { setPage(1); setQuery(e.target.value); }} placeholder="Search name, email, phone, booking reference or ID" aria-label="Search customers" />
        </label>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setFiltersOpen((open) => !open)}>Filters</button>
      </div>
      {filtersOpen ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <select className="tv-input h-9 text-sm" aria-label="Sort customers" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="registered_desc">Newest registration</option>
            <option value="name">Name</option>
            <option value="spending">Spending</option>
            <option value="last_booking">Last booking</option>
          </select>
          <select className="tv-input h-9 text-sm" aria-label="Account status" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
            <option value="">All account statuses</option>
            <option value="active">Active</option>
            <option value="restricted">Restricted</option>
          </select>
          {role === 'owner' ? (
            <label className="flex items-center gap-2 text-[13px] text-[#52525b]">
              <input type="checkbox" checked={includeInternal} onChange={(e) => { setPage(1); setIncludeInternal(e.target.checked); }} />
              Show internal accounts
            </label>
          ) : null}
        </div>
      ) : null}
      {error ? <NoticeCallout title="Could not load customers" tone="danger">{error}</NoticeCallout> : null}
      <div className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
        <table className="min-w-full text-left text-[13px]">
          <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
            <tr>
              <th className="px-3 py-2 font-medium">Customer</th>
              <th className="px-3 py-2 font-medium">Country</th>
              <th className="px-3 py-2 font-medium">Confirmed bookings</th>
              <th className="px-3 py-2 font-medium">Total net spending</th>
              <th className="px-3 py-2 font-medium">Last booking</th>
              <th className="px-3 py-2 font-medium">Registered</th>
              <th className="px-3 py-2 font-medium">Account status</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.id} className="cursor-pointer border-b border-[#f4f4f5] hover:bg-[#f8fafc]" onClick={() => void openProfile(row.id)}>
                <td className="px-3 py-2">
                  <p className="font-medium">{row.name}</p>
                  <p className="text-[12px] text-[#71717a]">{row.email || '—'}</p>
                </td>
                <td className="px-3 py-2">{row.country || '—'}</td>
                <td className="px-3 py-2">{customerCountLabel(row.confirmed_bookings, 'booking')}</td>
                <td className="px-3 py-2">{money(row.net_spending)}</td>
                <td className="px-3 py-2">{row.last_booking || '—'}</td>
                <td className="px-3 py-2">{row.registered_at?.slice(0, 10) || '—'}</td>
                <td className="px-3 py-2">{row.account_status}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 ? <p className="px-3 py-8 text-center text-sm text-[#71717a]">No customers match this search.</p> : null}
      </div>
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
        <span>Page {page} of {pages}</span>
        <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Next</button>
      </div>
    </div>
  );
}
