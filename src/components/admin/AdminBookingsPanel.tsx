import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Loader2, Search, SlidersHorizontal } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import { formatMoney, isStripeTestCheckoutSession } from '../../lib/money';
import { STRIPE_TEST_AMOUNT_BADGE } from '../../lib/traveler-env-presentation';
import AdminStripeTestNotice from './AdminStripeTestNotice';
import { isCollectedBooking, type MoneyBookingRow } from '../../lib/payment-states';
import { bookingLifecycleLabel } from '../../lib/status-language';
import NoticeCallout from '../NoticeCallout';
import StatusChip, { toneForPaymentLabel } from '../StatusChip';
import EmptyState from '../EmptyState';
import { adminBookingDateLine } from '../../lib/admin-bookings-date-line';
import { travelerPublicBookingReference } from '../../lib/public-booking-reference';
import {
  displayListingTitleFromPurchase,
  displayStartTimeFromPurchase,
  formatTravelerDepartureClock,
  displayDepartureTimezoneFromPurchase,
} from '../../lib/purchase-snapshot';
import { adminBookingAmountCaption, adminBookingTotalMajor } from '../../lib/admin-booking-ops';
import AdminBookingDrawer from './AdminBookingDrawer';

export type AdminBookingRow = MoneyBookingRow & {
  id: string;
  listing_id: string;
  listing_title: string | null;
  listing_image?: string | null;
  listing_city: string | null;
  listing_country: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  guest_email: string | null;
  guest_name: string | null;
  guests: number | null;
  guest_breakdown?: { label?: string; quantity?: number }[] | null;
  booking_date: string | null;
  check_out: string | null;
  nights: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
  booking_number: number | null;
  public_reference?: string | null;
  start_time?: string | null;
  checkout_session_id?: string | null;
  payment_intent_id?: string | null;
  hold_expires_at?: string | null;
  created_at: string;
};

type Queue =
  | 'all'
  | 'pending'
  | 'confirmed'
  | 'cancelled'
  | 'payment_failed'
  | 'refund_due'
  | 'refunded'
  | 'partial_refund'
  | 'disputed';

type SortKey = 'created_desc' | 'created_asc' | 'departure_asc' | 'amount_desc' | 'amount_asc';

type ListResponse = {
  items: AdminBookingRow[];
  total: number;
  page: number;
  pageSize: number;
};

type RentalOpsException = {
  exception_kind?: string;
  entity_id?: string;
  booking_id?: string | null;
};

function rentalExceptionTitle(kind: string | undefined): string {
  switch (kind) {
    case 'stuck_hold':
      return 'A rental hold is still reserved';
    case 'pending_hold_expired':
      return 'An unpaid rental hold has expired';
    case 'paid_unconfirmed':
      return 'A rental was paid but not confirmed';
    case 'failed_refund':
      return 'A rental refund did not finish';
    case 'earnings_missing':
      return 'Rental earnings are missing';
    default:
      return 'A rental needs review';
  }
}

const QUEUES: Array<[Queue, string]> = [
  ['all', 'All statuses'],
  ['pending', 'Pending'],
  ['confirmed', 'Confirmed'],
  ['cancelled', 'Cancelled'],
  ['payment_failed', 'Payment failed'],
  ['refund_due', 'Refund due'],
  ['refunded', 'Refunded'],
  ['partial_refund', 'Partially refunded'],
  ['disputed', 'Disputed'],
];

function readHashState() {
  const raw = typeof window === 'undefined' ? '' : window.location.hash.replace(/^#/, '');
  const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '';
  const params = new URLSearchParams(query);
  const status = params.get('status');
  const queue = QUEUES.some(([id]) => id === status) ? (status as Queue) : 'all';
  const sort = params.get('sort');
  const sortKey: SortKey =
    sort === 'created_asc' || sort === 'departure_asc' || sort === 'amount_desc' || sort === 'amount_asc'
      ? sort
      : 'created_desc';
  return {
    queue,
    search: params.get('q') ?? '',
    supplierId: params.get('supplier') ?? '',
    listingId: params.get('listing') ?? '',
    travelFrom: params.get('from') ?? '',
    travelTo: params.get('to') ?? '',
    createdFrom: params.get('createdFrom') ?? '',
    createdTo: params.get('createdTo') ?? '',
    paymentStatus: params.get('pay') ?? '',
    sort: sortKey,
    page: Math.max(1, Number(params.get('page') || '1') || 1),
    bookingId: params.get('booking') ?? '',
  };
}

function writeHashState(state: ReturnType<typeof readHashState>) {
  const params = new URLSearchParams();
  if (state.queue !== 'all') params.set('status', state.queue);
  if (state.search) params.set('q', state.search);
  if (state.supplierId) params.set('supplier', state.supplierId);
  if (state.listingId) params.set('listing', state.listingId);
  if (state.travelFrom) params.set('from', state.travelFrom);
  if (state.travelTo) params.set('to', state.travelTo);
  if (state.createdFrom) params.set('createdFrom', state.createdFrom);
  if (state.createdTo) params.set('createdTo', state.createdTo);
  if (state.paymentStatus) params.set('pay', state.paymentStatus);
  if (state.sort !== 'created_desc') params.set('sort', state.sort);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.bookingId) params.set('booking', state.bookingId);
  const query = params.toString();
  window.history.replaceState({}, '', query ? `#bookings?${query}` : '#bookings');
}

export default function AdminBookingsPanel() {
  const initial = readHashState();
  const [items, setItems] = useState<AdminBookingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queue, setQueue] = useState<Queue>(initial.queue);
  const [searchInput, setSearchInput] = useState(initial.search);
  const [search, setSearch] = useState(initial.search);
  const [supplierId, setSupplierId] = useState(initial.supplierId);
  const [listingId, setListingId] = useState(initial.listingId);
  const [travelFrom, setTravelFrom] = useState(initial.travelFrom);
  const [travelTo, setTravelTo] = useState(initial.travelTo);
  const [createdFrom, setCreatedFrom] = useState(initial.createdFrom);
  const [createdTo, setCreatedTo] = useState(initial.createdTo);
  const [paymentStatus, setPaymentStatus] = useState(initial.paymentStatus);
  const [sort, setSort] = useState<SortKey>(initial.sort);
  const [page, setPage] = useState(initial.page);
  const [bookingId, setBookingId] = useState(initial.bookingId);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [listings, setListings] = useState<Array<{ id: string; title: string | null }>>([]);
  const [rentalExceptions, setRentalExceptions] = useState<RentalOpsException[]>([]);

  const loadRentalExceptions = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const data = await invokeAdminEdgeFunction<{ items?: RentalOpsException[] }>({
        action: 'rental_ops_exceptions',
        bookingPageSize: 40,
      });
      setRentalExceptions(Array.isArray(data.items) ? data.items : []);
    } catch {
      setRentalExceptions([]);
    }
  }, []);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<ListResponse>({
        action: 'bookings_list',
        bookingStatus: queue,
        bookingSearch: search,
        bookingSupplierId: supplierId,
        bookingListingId: listingId,
        bookingTravelFrom: travelFrom,
        bookingTravelTo: travelTo,
        bookingCreatedFrom: createdFrom,
        bookingCreatedTo: createdTo,
        bookingPaymentStatus: paymentStatus,
        bookingSort: sort,
        bookingPage: page,
        bookingPageSize: 25,
      });
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotal(Number(data.total) || 0);
      setPageSize(Number(data.pageSize) || 25);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load bookings');
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [queue, search, supplierId, listingId, travelFrom, travelTo, createdFrom, createdTo, paymentStatus, sort, page]);

  useEffect(() => {
    if (isSupabaseConfigured()) void load();
  }, [load]);

  useEffect(() => {
    if (isSupabaseConfigured()) void loadRentalExceptions();
  }, [loadRentalExceptions]);

  useEffect(() => {
    const id = window.setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  useEffect(() => {
    writeHashState({
      queue,
      search,
      supplierId,
      listingId,
      travelFrom,
      travelTo,
      createdFrom,
      createdTo,
      paymentStatus,
      sort,
      page,
      bookingId,
    });
  }, [queue, search, supplierId, listingId, travelFrom, travelTo, createdFrom, createdTo, paymentStatus, sort, page, bookingId]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    void invokeAdminEdgeFunction<{ suppliers: Array<{ id: string; name: string }>; listings: Array<{ id: string; title: string | null }> }>({
      action: 'booking_filter_options',
    })
      .then((data) => {
        setSuppliers(data.suppliers ?? []);
        setListings(data.listings ?? []);
      })
      .catch(() => {
        setSuppliers([]);
        setListings([]);
      });
  }, []);

  const extraFiltersActive = Boolean(
    supplierId || listingId || createdFrom || createdTo || paymentStatus || sort !== 'created_desc'
  );
  const filtersActive =
    queue !== 'all' || Boolean(search || travelFrom || travelTo) || extraFiltersActive;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const clearFilters = () => {
    setQueue('all');
    setSearchInput('');
    setSearch('');
    setSupplierId('');
    setListingId('');
    setTravelFrom('');
    setTravelTo('');
    setCreatedFrom('');
    setCreatedTo('');
    setPaymentStatus('');
    setSort('created_desc');
    setPage(1);
  };

  return (
    <div className="admin-bookings space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">Bookings</h1>
        <button
          type="button"
          className="tv-btn-secondary h-9 px-3 text-[13px]"
          disabled={loading}
          onClick={() => {
            void load();
            void loadRentalExceptions();
          }}
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
        </button>
      </div>

      <AdminStripeTestNotice
        body="These amounts are from the Stripe test environment. No real money has moved."
      />

      {!isSupabaseConfigured() ? (
        <NoticeCallout title="Bookings are unavailable" tone="warn">
          This workspace is not connected.
        </NoticeCallout>
      ) : null}

      <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <label className="relative block min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              placeholder="Search reference, customer, supplier, or experience"
              className="tv-input w-full pl-9 text-sm"
              aria-label="Search bookings"
            />
          </label>
          <select
            className="tv-input text-sm lg:w-48"
            aria-label="Status"
            value={queue}
            onChange={(e) => {
              setQueue(e.target.value as Queue);
              setPage(1);
            }}
          >
            {QUEUES.map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
          <input
            className="tv-input text-sm lg:w-40"
            type="date"
            aria-label="Travel date from"
            value={travelFrom}
            onChange={(e) => { setTravelFrom(e.target.value); setPage(1); }}
          />
          <input
            className="tv-input text-sm lg:w-40"
            type="date"
            aria-label="Travel date to"
            value={travelTo}
            onChange={(e) => { setTravelTo(e.target.value); setPage(1); }}
          />
          <button
            type="button"
            className="tv-btn-secondary inline-flex h-10 items-center gap-2 px-3 text-[13px]"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden />
            Filters{extraFiltersActive ? ' · On' : ''}
          </button>
        </div>
        {filtersOpen ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <select className="tv-input text-sm" aria-label="Supplier" value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setPage(1); }}>
              <option value="">All suppliers</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
              ))}
            </select>
            <select className="tv-input text-sm" aria-label="Experience" value={listingId} onChange={(e) => { setListingId(e.target.value); setPage(1); }}>
              <option value="">All experiences</option>
              {listings.map((listing) => (
                <option key={listing.id} value={listing.id}>{listing.title || 'Untitled'}</option>
              ))}
            </select>
            <select className="tv-input text-sm" aria-label="Payment status" value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }}>
              <option value="">Any payment status</option>
              <option value="pending">Payment pending</option>
              <option value="paid">Paid</option>
              <option value="failed">Payment failed</option>
              <option value="refunded">Refunded</option>
            </select>
            <select className="tv-input text-sm" aria-label="Sort bookings" value={sort} onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}>
              <option value="created_desc">Newest bookings</option>
              <option value="created_asc">Oldest bookings</option>
              <option value="departure_asc">Upcoming departures</option>
              <option value="amount_desc">Highest amount</option>
              <option value="amount_asc">Lowest amount</option>
            </select>
            <input className="tv-input text-sm" type="date" aria-label="Created from" value={createdFrom} onChange={(e) => { setCreatedFrom(e.target.value); setPage(1); }} />
            <input className="tv-input text-sm" type="date" aria-label="Created to" value={createdTo} onChange={(e) => { setCreatedTo(e.target.value); setPage(1); }} />
          </div>
        ) : null}
      </div>

      {rentalExceptions.length > 0 ? (
        <div className="rounded-lg border border-[#fcd34d] bg-[#fffbeb] px-3 py-3">
          <p className="text-[13px] font-semibold text-[#92400e]">
            {rentalExceptions.length} rental {rentalExceptions.length === 1 ? 'item needs' : 'items need'} review
          </p>
          <ul className="mt-2 space-y-1">
            {rentalExceptions.slice(0, 8).map((ex) => {
              const bid = ex.booking_id || ex.entity_id || '';
              return (
                <li key={`${ex.exception_kind}-${ex.entity_id}`}>
                  <button
                    type="button"
                    className="text-left text-[13px] font-medium text-[#92400e] underline-offset-2 hover:underline"
                    onClick={() => {
                      if (bid) setBookingId(bid);
                    }}
                  >
                    {rentalExceptionTitle(ex.exception_kind)}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {error ? (
        <NoticeCallout title="Could not load bookings" tone="danger">
          {error}
        </NoticeCallout>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <div className="rounded-lg border border-[#e5e7eb] bg-white px-4 py-2">
          <EmptyState
            icon={CalendarDays}
            title={filtersActive ? 'No bookings match' : 'No bookings yet'}
            body={filtersActive ? 'Try a different search or filter.' : 'Bookings appear here when a customer starts checkout.'}
            action={filtersActive ? <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={clearFilters}>Clear filters</button> : undefined}
          />
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-[#e5e7eb] bg-white">
          <table className="min-w-full text-left text-[13px]">
            <thead className="border-b border-[#e5e7eb] bg-[#fafafa] text-[12px] font-medium text-[#52525b]">
              <tr>
                <th className="px-3 py-2 font-medium">Reference</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 font-medium">Supplier</th>
                <th className="px-3 py-2 font-medium">Experience</th>
                <th className="px-3 py-2 font-medium">Departure</th>
                <th className="px-3 py-2 font-medium">Amount</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((booking) => {
                const lifecycle = bookingLifecycleLabel(booking.status, booking.payment_status, booking);
                const collected = isCollectedBooking(booking);
                const reference = travelerPublicBookingReference(booking.public_reference) ?? 'Reference pending';
                const title = displayListingTitleFromPurchase(booking.purchase_snapshot, booking.listing_title, 'Listing removed');
                const clock = formatTravelerDepartureClock(
                  displayStartTimeFromPurchase(booking.purchase_snapshot, booking.start_time),
                  displayDepartureTimezoneFromPurchase(booking.purchase_snapshot)
                );
                const totalAmount = adminBookingTotalMajor(booking);
                const caption = adminBookingAmountCaption(booking);
                return (
                  <tr
                    key={booking.id}
                    className="cursor-pointer border-b border-[#f4f4f5] last:border-b-0 hover:bg-[#f7f8fa]"
                    onClick={() => setBookingId(booking.id)}
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium text-[#073b83]">{reference}</td>
                    <td className="max-w-[10rem] truncate px-3 py-2.5">{booking.guest_name?.trim() || booking.guest_email || 'Customer'}</td>
                    <td className="max-w-[10rem] truncate px-3 py-2.5">{booking.supplier_name ?? 'Supplier'}</td>
                    <td className="max-w-[14rem] truncate px-3 py-2.5">{title}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[#52525b]">
                      {adminBookingDateLine(booking)}{clock ? ` · ${clock}` : ''}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                      {totalAmount != null ? formatMoney(totalAmount, booking.currency) : '—'}
                      {collected && isStripeTestCheckoutSession(booking.checkout_session_id) ? (
                        <span className="ml-1 text-[11px] font-semibold text-amber-700">{STRIPE_TEST_AMOUNT_BADGE}</span>
                      ) : null}
                      <span className="mt-0.5 block text-[11px] text-[#71717a]">{caption}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusChip tone={toneForPaymentLabel(lifecycle)}>{lifecycle}</StatusChip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {total > pageSize ? (
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <p className="text-[#71717a]">{total} bookings</p>
          <div className="flex gap-2">
            <button type="button" className="tv-btn-secondary h-8 px-2" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button>
            <button type="button" className="tv-btn-secondary h-8 px-2" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)}>Next</button>
          </div>
        </div>
      ) : null}

      {bookingId ? <AdminBookingDrawer bookingId={bookingId} onClose={() => setBookingId('')} /> : null}
    </div>
  );
}
