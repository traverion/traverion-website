/**
 * Dedicated printable booking voucher.
 * Loads only the signed-in traveler's booking. URL parameters cannot invent a confirmation.
 */
import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured } from '../lib/supabase';
import { fetchMyBookingById, type BookingWithPaymentRow } from '../data/supabase-bookings';
import { fetchListingOpsByIds, pgTimeToHm } from '../data/supabase-listings';
import { fetchSupplierPublicLegal } from '../data/supabase-supplier-profile';
import { BRAND_LOGO_SRC } from '../lib/brandAssets';
import {
  displayListingTitleFromPurchase,
  displayOptionLabelFromPurchase,
  displayStartTimeFromPurchase,
  displayDepartureTimezoneFromPurchase,
  formatTravelerDepartureClock,
  displayFulfillmentFromPurchase,
} from '../lib/purchase-snapshot';
import { formatBookingDateDisplay } from '../lib/booking-flow';
import { formatBookingParticipantsLabel } from '../lib/participant-mix';
import { travelerPublicBookingReference } from '../lib/public-booking-reference';
import { resolvePartnerPickupCopy } from '../lib/pickup-completeness';
import { bookingVoucherPickupLines, bookingVoucherStatus } from '../lib/booking-voucher';
import { userFacingError, USER_ERROR } from '../lib/userFacingError';

function readBookingId(): string {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('booking')?.trim() ?? '';
}

export default function BookingVoucherPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const { user, loading: authLoading } = useAuth();
  const [bookingId] = useState(() => readBookingId());
  const [booking, setBooking] = useState<BookingWithPaymentRow | null>(null);
  const [title, setTitle] = useState('');
  const [optionLabel, setOptionLabel] = useState('');
  const [operatorName, setOperatorName] = useState('');
  const [meetingPoint, setMeetingPoint] = useState('');
  const [pickupInstructions, setPickupInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user?.id || !bookingId || !isSupabaseConfigured()) return;
    let cancelled = false;
    void (async () => {
      try {
        const row = await fetchMyBookingById(bookingId);
        if (cancelled) return;
        if (!row) {
          setBooking(null);
          setError('This voucher is not available for your account.');
          return;
        }
        setBooking(row);
        setTitle(displayListingTitleFromPurchase(row.purchase_snapshot, '', 'Experience'));
        setOptionLabel(displayOptionLabelFromPurchase(row.purchase_snapshot, ''));
        if (!row.listing_id) return;
        const ops = await fetchListingOpsByIds([row.listing_id]);
        if (cancelled) return;
        const meta = ops[row.listing_id];
        setTitle(displayListingTitleFromPurchase(row.purchase_snapshot, meta?.title, 'Experience'));
        const pickup = resolvePartnerPickupCopy({
          purchaseSnapshot: row.purchase_snapshot,
          bookingOptionId: row.booking_option_id,
          specialRequests: row.special_requests,
          listingMeetingPoint: meta?.meeting_point,
          listingPickupInstructions: meta?.pickup_instructions,
        });
        setMeetingPoint(pickup.meetingPoint || '');
        setPickupInstructions(pickup.pickupInstructions || '');
        if (meta?.supplier_id) {
          const legal = await fetchSupplierPublicLegal(meta.supplier_id);
          if (!cancelled) {
            setOperatorName(legal?.display_name?.trim() || legal?.company_legal_name?.trim() || '');
          }
        }
      } catch (e) {
        if (!cancelled) setError(userFacingError(e, USER_ERROR.booking));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, bookingId, user?.id]);

  if (!user?.id && !authLoading) {
    return (
      <div className="tv-voucher-page mx-auto max-w-2xl px-4 py-16">
        <p className="text-ink">Sign in to open this voucher.</p>
        <button type="button" className="tv-btn-primary mt-4" onClick={() => onNavigate('auth')}>
          Sign in
        </button>
      </div>
    );
  }

  if (!authLoading && user?.id && !bookingId) {
    return (
      <div className="tv-voucher-page mx-auto max-w-2xl px-4 py-16">
        <p className="text-ink">This voucher link is missing a booking.</p>
        <button type="button" className="tv-btn-primary mt-4" onClick={() => onNavigate('bookings')}>
          Open My bookings
        </button>
      </div>
    );
  }

  if (error || (!booking && !authLoading && bookingId)) {
    return (
      <div className="tv-voucher-page mx-auto max-w-2xl px-4 py-16">
        <p className="text-ink">{error || 'This voucher is not available for your account.'}</p>
        <button type="button" className="tv-btn-primary mt-4" onClick={() => onNavigate('bookings')}>
          Open My bookings
        </button>
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="tv-voucher-page mx-auto max-w-2xl px-4 py-16">
        <p className="text-ink-muted">Loading voucher…</p>
      </div>
    );
  }

  const status = bookingVoucherStatus(booking);
  const publicRef = travelerPublicBookingReference(booking.public_reference);
  const dateLabel = booking.booking_date ? formatBookingDateDisplay(booking.booking_date) : 'Date not published';
  const clock = formatTravelerDepartureClock(
    displayStartTimeFromPurchase(
      booking.purchase_snapshot,
      booking.start_time ? pgTimeToHm(booking.start_time) : ''
    ),
    displayDepartureTimezoneFromPurchase(booking.purchase_snapshot)
  );
  const pickupLines = bookingVoucherPickupLines({
    purchaseSnapshot: booking.purchase_snapshot,
    specialRequests: booking.special_requests,
    meetingPoint,
    pickupInstructions,
  });
  const fulfillment = displayFulfillmentFromPurchase(booking.purchase_snapshot);

  return (
    <div className="tv-voucher-page bg-paper min-h-screen">
      <div className="tv-voucher-toolbar tv-confirm-no-print mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-4">
        <button type="button" className="tv-btn-ghost" onClick={() => onNavigate('bookings')}>
          Back to My bookings
        </button>
        <button type="button" className="tv-btn-primary" onClick={() => window.print()}>
          <Printer className="h-4 w-4" aria-hidden />
          Print or save as PDF
        </button>
      </div>

      <article className="tv-voucher mx-auto max-w-3xl bg-white px-6 py-8 shadow-sm ring-1 ring-black/[0.06] sm:px-10">
        <header className="flex items-start justify-between gap-4 border-b border-black/[0.08] pb-5">
          <img src={BRAND_LOGO_SRC} alt="Traverion" className="h-10 w-auto" />
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Booking voucher</p>
            <p className="mt-1 font-mono text-lg font-bold tracking-wide text-ink">{publicRef ?? 'Reference pending'}</p>
          </div>
        </header>

        {status.notice ? (
          <p className="mt-5 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-900">{status.notice}</p>
        ) : null}

        <h1 className="mt-6 font-display text-3xl tracking-tight text-ink">{title || 'Experience'}</h1>
        {operatorName ? <p className="mt-1 text-sm text-ink-muted">Operated by {operatorName}</p> : null}
        {optionLabel ? <p className="mt-1 text-sm text-ink">{optionLabel}</p> : null}

        <dl className="mt-6 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Lead traveler</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">{(booking.guest_name ?? '').trim() || 'Not published'}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Participants</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">{formatBookingParticipantsLabel(booking)}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Date and local departure</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">
              {dateLabel}
              {clock ? ` · ${clock}` : ' · Departure time not published'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Reservation status</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">{status.reservation}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Payment status</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">{status.payment}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">
              {fulfillment === 'meeting_point' ? 'Meeting' : 'Pickup'}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-ink">
              {pickupLines.length ? pickupLines.map((line) => <p key={line}>{line}</p>) : 'Pickup details are not published.'}
            </dd>
          </div>
        </dl>

        <p className="mt-8 text-xs leading-relaxed text-ink-muted">
          This voucher records the booking held in the traveler’s Traverion account. It is not a scanned ticket and does not replace the reservation status in My bookings.
        </p>
      </article>
    </div>
  );
}
