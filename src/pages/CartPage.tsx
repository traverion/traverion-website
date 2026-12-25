/**
 * Unfinished Instant Book checkouts. Confirmed trips stay on My bookings.
 * Tour and stay pending holds occupy inventory while hold_expires_at is live.
 * Rental Instant Book checkout does not reserve inventory until payment succeeds.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LogIn, ShoppingBag } from 'lucide-react';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import { SkeletonListItem } from '../components/ui/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { fetchMyBookings, resumePendingBookingCheckout, type BookingRow } from '../data/supabase-bookings';
import { formatBookingDateDisplay } from '../lib/booking-flow';
import {
  STRIPE_CHECKOUT_CANCELLED_TOUR_COPY,
  readStripeCheckoutReturnBanner,
} from '../lib/booking-confirmation-copy';
import { travelerPayNowCtaLabel } from '../lib/traveler-env-presentation';
import { formatMoney } from '../lib/money';
import { travelerActiveCartHold, travelerHoldExpiresAtMs } from '../lib/trip-views';
import { travelerCheckoutHoldCopy } from '../lib/traveler-trip-list';
import { USER_ERROR, userFacingError } from '../lib/userFacingError';

type Props = {
  onNavigate: (page: string) => void;
};

function holdTitle(row: BookingRow): string {
  const title = row.purchase_snapshot?.listingTitle?.trim();
  return title || 'Reservation';
}

function holdAmount(row: BookingRow): string | null {
  const amount =
    typeof row.total_amount === 'number' && row.total_amount > 0
      ? row.total_amount
      : typeof row.amount_paid === 'number' && row.amount_paid > 0
        ? row.amount_paid
        : null;
  return amount != null && row.currency ? formatMoney(amount, row.currency) : null;
}

export default function CartPage({ onNavigate }: Props) {
  const { user, loading: authLoading, requestAuth } = useAuth();
  const [rows, setRows] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [paymentCancelled] = useState(
    () => typeof window !== 'undefined' && readStripeCheckoutReturnBanner(window.location.search) === 'cancelled'
  );

  const load = useCallback(async () => {
    if (!user) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const bookings = await fetchMyBookings();
      setRows(bookings);
    } catch (err) {
      setError(userFacingError(err instanceof Error ? err.message : undefined, USER_ERROR.bookings));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const holds = useMemo(
    () => rows.filter((row) => travelerActiveCartHold(row, Date.now())),
    [rows]
  );

  const pay = async (row: BookingRow) => {
    if (!travelerActiveCartHold(row, Date.now())) {
      setActionError('This reservation expired. Choose the experience again so availability can be checked.');
      setRows((current) => current.filter((item) => item.id !== row.id));
      return;
    }
    setActionError(null);
    setPayingId(row.id);
    const fromMeta =
      typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '';
    const fromEmail = (user?.email ?? '').split('@')[0]?.trim() ?? '';
    const customerName = (row.guest_name ?? '').trim() || fromMeta || fromEmail || undefined;
    const res = await resumePendingBookingCheckout({ bookingId: row.id, customerName });
    setPayingId(null);
    if (!res.success || !res.checkoutUrl) {
      setActionError(userFacingError(res.error, USER_ERROR.checkout));
      await load();
      return;
    }
    window.location.assign(res.checkoutUrl);
  };

  return (
    <div className="min-h-screen bg-paper tv-page">
      <div className="tv-shell px-4 sm:px-6 lg:px-8 py-8 pb-16">
        <header className="mb-6 border-b border-black/[0.06] pb-5">
          <p className="tv-eyebrow">Your travel</p>
          <h1 className="tv-page-title !text-[1.75rem] sm:!text-[2rem]">Cart</h1>
          <p className="tv-lede mt-2">
            Finish an open checkout here. Confirmed trips stay in My bookings.
          </p>
        </header>

        {paymentCancelled ? (
          <div className="mb-5 max-w-2xl">
            <h2 className="text-xl font-semibold text-ink">Payment not completed</h2>
            <p className="mt-2 text-sm text-ink-muted">{STRIPE_CHECKOUT_CANCELLED_TOUR_COPY}</p>
          </div>
        ) : null}

        {actionError ? (
          <p className="mb-4 max-w-2xl text-sm text-ink" role="alert">
            {actionError}
          </p>
        ) : null}

        {authLoading || (user && loading) ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading your cart">
            <SkeletonListItem />
            <SkeletonListItem />
          </div>
        ) : !user ? (
          <EmptyState
            icon={LogIn}
            title="Log in to see your cart"
            body="Unfinished checkouts are kept on your traveler account."
            action={
              <button type="button" className="tv-btn-primary" onClick={() => requestAuth()}>
                Log in
              </button>
            }
          />
        ) : error ? (
          <ErrorState
            title="Could not load your cart"
            body={error}
            retry={{ label: 'Try again', onClick: () => void load() }}
          />
        ) : holds.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title="Your cart is empty"
            body="An unpaid checkout appears here after you continue to payment, and leaves when the checkout window ends or payment succeeds."
            action={
              <div className="flex flex-wrap gap-2">
                <button type="button" className="tv-btn-primary" onClick={() => onNavigate('packages')}>
                  Browse tours
                </button>
                <button type="button" className="tv-btn-ghost" onClick={() => onNavigate('bookings')}>
                  My bookings
                </button>
              </div>
            }
          />
        ) : (
          <ul className="mx-auto max-w-3xl space-y-3">
            {holds.map((row) => {
              const expiresAt = travelerHoldExpiresAtMs(row);
              const amount = holdAmount(row);
              return (
                <li key={row.id} className="rounded-xl border border-black/[0.08] bg-white p-4">
                  <p className="text-sm font-semibold text-ink">{holdTitle(row)}</p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {row.booking_date ? formatBookingDateDisplay(row.booking_date) : 'Date pending'}
                    {row.guests ? ` · ${row.guests} ${row.guests === 1 ? 'guest' : 'guests'}` : ''}
                    {amount ? ` · ${amount}` : ''}
                  </p>
                  <p className="mt-2 text-sm font-medium text-ink">
                    {travelerCheckoutHoldCopy(row, expiresAt)}
                  </p>
                  <button
                    type="button"
                    className="tv-btn-primary mt-3"
                    disabled={payingId === row.id}
                    onClick={() => void pay(row)}
                  >
                    {travelerPayNowCtaLabel(payingId === row.id)}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
