/**
 * Consumer: list of the logged-in user's bookings with status.
 * RLS ensures only rows where guest_email = auth user email are returned.
 */
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { LogIn, RefreshCw, CalendarDays, MapPin, X, Star, MoreHorizontal } from 'lucide-react';
import TravelerReviewComposeDialog, {
  type TravelerReviewTarget,
} from '../components/TravelerReviewComposeDialog';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import { USER_ERROR, userFacingError } from '../lib/userFacingError';
import { travelerLoginHref } from '../lib/travelerAuthLinks';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { SkeletonListItem, SkeletonConsumerPage } from '../components/ui/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { fetchConsumerProfileRow } from '../data/supabase-consumer-profile';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  fetchMyBookings,
  cancelBookingAsCustomer,
  resumePendingBookingCheckout,
  type BookingRow,
} from '../data/supabase-bookings';
import { fetchListingOpsByIds, pgTimeToHm, type ListingOpsMeta } from '../data/supabase-listings';
import { stayRangeFromBooking, nightsOccupiedByStay } from '../lib/stayOccupancy';
import {
  stayPaidAdjacentNightCount,
} from '../lib/booking-confirmation-copy';
import { formatMoney } from '../lib/money';
import {
  travelerPaymentLabel,
  REFUND_DELAYED_COPY,
  bookingPaymentWasCollected,
  customerPaymentStatusLabel,
  customerRefundAmountLabel,
  customerRefundExplanation,
  customerRefundPhase,
} from '../lib/payment-states';
import { formatBookingParticipantsLabel } from '../lib/participant-mix';
import { formatBookingDateDisplay } from '../lib/booking-flow';
import { bookingLifecycleLabel } from '../lib/status-language';
import {
  travelerSelfCancelRefundChoice,
  travelerSelfCancelDeadlineMs,
  travelerSelfCancelStartHm,
  travelerSelfCancelBlock,
  travelerSelfCancelError,
  travelerSelfCancelIsUnpaidCheckout,
} from '../lib/cancellation-policy';
import { resolveStayCancelPolicyFromSnapshot } from '../lib/stay-cancellation-preset';
import { resolveDepartureTimezone } from '../lib/tour-departure-cutoff';
import { openHostCancelRequestVisible } from '../lib/host-cancel-request-visibility';
import {
  fetchCancellationRequestsForBookings,
  notifyCancellationResolved,
  respondToCancellationRequest,
  type CancellationRequestRow,
} from '../data/supabase-booking-ops';
import StatusChip, { toneForPaymentLabel } from '../components/StatusChip';
import NoticeCallout from '../components/NoticeCallout';
import {
  bookingIsRental,
  bookingIsStayNight,
  bookingProductNoun,
  listingPickupCopyIncomplete,
  resolvePartnerPickupCopy,
} from '../lib/pickup-completeness';
import { parseRentalPurchaseSnapshot } from '../lib/rental-booking-domain';
import { formatRentalQuantityLabel } from '../lib/rental-presentation';
import { rentalBookingSimpleStatusLabel } from '../lib/rental-booking-status';
import { isRentalCategoryId } from '../types/rental';
import { travelerPickupPresentation } from '../lib/traveler-pickup-presentation';
import {
  displayListingTitleFromPurchase,
  displayOptionLabelFromPurchase,
  displayStartTimeFromPurchase,
  displayDepartureTimezoneFromPurchase,
  formatTravelerDepartureClock,
  displayCheckInAddressFromPurchase,
  displayStayCheckInTimeFromPurchase,
  type PurchaseSnapshot,
} from '../lib/purchase-snapshot';
import { decrementAvailabilityBooked } from '../data/supabase-availability';
import { clearBookingsUnread } from '../lib/customerBookingNotifications';
import { bookingMatchesTripView, travelerTripIsLive, travelerBookingNeedsPayNow, travelerTripReferenceLabel, tripAllowsLeaveReview, travelerActiveCartHold, travelerHoldExpiresAtMs } from '../lib/trip-views';
import {
  TRAVELER_TRIP_PAGE_SIZE,
  featuredUpcomingTrip,
  sortTravelerTripRows,
  travelerCardPickupLine,
  travelerCheckoutHoldCopy,
  travelerTripDayLabel,
  type TravelerTripSort,
} from '../lib/traveler-trip-list';
import { bookingCalendarEligible, downloadBookingIcs } from '../lib/booking-calendar';
import {
  readTravelerBookingsListState,
  saveTravelerBookingsListState,
  travelerBookingDetailPath,
} from '../lib/traveler-booking-route';
import { travelerPublicBookingReference } from '../lib/public-booking-reference';
import { bookingEligibleForReview } from '../lib/review-eligibility';
import { partnerBookingNumberMatchesFilterQuery } from '../lib/partner-bookings-search';
import {
  BOOKING_CONFIRMATION_EMAIL_DISCLAIMER,
  BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE,
  STRIPE_CHECKOUT_CANCELLED_TOUR_COPY,
  STRIPE_CHECKOUT_CANCELLED_STAY_COPY,
  TRAVELER_SELF_CANCEL_DELIVERY_NOTE,
  TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY,
  TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE,
  TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY,
  TRAVELER_ACCEPT_CANCEL_SUCCESS,
  TRAVELER_DECLINE_CANCEL_SUCCESS,
  readStripeCheckoutReturnBanner,
} from '../lib/booking-confirmation-copy';
import { travelerPayNowCtaLabel } from '../lib/traveler-env-presentation';

interface MyBookingsProps {
  onNavigate: (page: string) => void;
  onTourSelect?: (tour: { id: string; listingExtras?: { inventoryFamily?: 'tour' | 'stay' } }) => void;
}

const TRIPS_HEADING_ID = 'trips-heading';
const TRIPS_TABPANEL_ID = 'trips-tabpanel';

function tripsTabId(view: 'upcoming' | 'past' | 'cancelled'): string {
  return `trips-tab-${view}`;
}

export default function MyBookings({ onNavigate }: MyBookingsProps) {
  const { user, loading: authLoading } = useAuth();
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [listingOps, setListingOps] = useState<Record<string, ListingOpsMeta>>({});
  const [cancelRequests, setCancelRequests] = useState<Record<string, CancellationRequestRow>>({});
  const [cancelRequestsError, setCancelRequestsError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [cancelConfirm, setCancelConfirm] = useState<BookingRow | null>(null);
  const cancelSheetRef = useRef<HTMLDivElement>(null);
  const closeCancelConfirm = useCallback(() => setCancelConfirm(null), []);
  useDialogFocus(cancelConfirm !== null, cancelSheetRef, closeCancelConfirm);
  const [paymentBanner, setPaymentBanner] = useState<'success' | 'cancelled' | null>(() =>
    typeof window === 'undefined' ? null : readStripeCheckoutReturnBanner(window.location.search)
  );
  const restoredList = typeof window === 'undefined' ? null : readTravelerBookingsListState();
  const [tripView, setTripView] = useState<'upcoming' | 'past' | 'cancelled'>(
    restoredList?.tripView ?? 'upcoming'
  );
  const [tripSearchQuery, setTripSearchQuery] = useState(restoredList?.search ?? '');
  const [tripSort, setTripSort] = useState<TravelerTripSort>(restoredList?.sort ?? 'departure');
  const [tripPageSize, setTripPageSize] = useState(restoredList?.pageSize ?? TRAVELER_TRIP_PAGE_SIZE);
  const [showAllHolds, setShowAllHolds] = useState(false);
  const [actionMenuId, setActionMenuId] = useState<string | null>(null);
  const [reviewedListingIds, setReviewedListingIds] = useState<Set<string>>(new Set());
  const [reviewTarget, setReviewTarget] = useState<TravelerReviewTarget | null>(null);
  const [reviewProfileDisplayName, setReviewProfileDisplayName] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<{ title: string; body: string } | null>(null);
  const [refundWatchId, setRefundWatchId] = useState<string | null>(null);
  const loadGenRef = useRef(0);
  const tripsUserIdRef = useRef<string | null>(null);

  const getSelfCancelStartHm = useCallback((b: BookingRow): string => {
    const isStay = bookingIsStayNight(b);
    const snap = b.purchase_snapshot;
    const rentalSnap = parseRentalPurchaseSnapshot(snap);
    if (rentalSnap?.pickupAt) {
      const d = new Date(rentalSnap.pickupAt);
      if (!Number.isNaN(d.getTime())) {
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }
    }
    // Official start only (never pickup). Blank snap clock → live start_time for SQL parity.
    const purchasedStart = displayStartTimeFromPurchase(snap, null);
    const liveStart = b.start_time ? pgTimeToHm(b.start_time) ?? null : null;
    const cancelRef =
      snap && typeof snap === 'object' && 'cancelReferenceStartHm' in snap
        ? String((snap as PurchaseSnapshot).cancelReferenceStartHm ?? '').trim()
        : '';
    return travelerSelfCancelStartHm({
      isStay,
      checkInHm: displayStayCheckInTimeFromPurchase(snap, null),
      startTimeHm: purchasedStart || liveStart,
      cancelReferenceStartHm: cancelRef || null,
    });
  }, []);

  const getRefundChoiceForCancel = useCallback((b: BookingRow): 'full_refund' | 'no_refund' => {
    const snapTz = displayDepartureTimezoneFromPurchase(b.purchase_snapshot);
    const policy = resolveStayCancelPolicyFromSnapshot(b.purchase_snapshot);
    return travelerSelfCancelRefundChoice({
      bookingDate: b.booking_date,
      startTimeHm: getSelfCancelStartHm(b),
      departureTimezone: snapTz,
      paymentStatus: b.payment_status,
      freeCancelHours: policy.freeCancelHours,
    });
  }, [getSelfCancelStartHm]);

  useEffect(() => {
    if (!refundWatchId) return;
    const row = bookings.find((item) => item.id === refundWatchId);
    if (!row) return;
    if (customerRefundPhase(row) !== 'completed') return;
    setActionSuccess({
      title: 'Booking cancelled',
      body: customerRefundExplanation(row) || 'Your refund has been processed.',
    });
    setRefundWatchId(null);
  }, [bookings, refundWatchId]);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured() || !user?.id) {
      setLoading(false);
      setBookings([]);
      return;
    }
    const gen = ++loadGenRef.current;
    setLoading(true);
    setLoadError(null);
    setCancelRequestsError(null);
    try {
      const list = await fetchMyBookings();
      if (gen !== loadGenRef.current) return;
      setBookings(list);
      const ids = [...new Set(list.map((b) => b.listing_id))];
      try {
        const ops = await fetchListingOpsByIds(ids);
        if (gen !== loadGenRef.current) return;
        setListingOps(ops);
        setTitles(Object.fromEntries(Object.entries(ops).map(([id, v]) => [id, v.title])));
      } catch {
        if (gen !== loadGenRef.current) return;
        // Keep prior ops/titles — purchased snap titles still render on Trips cards.
      }
      try {
        const reqs = await fetchCancellationRequestsForBookings(list.map((b) => b.id));
        if (gen !== loadGenRef.current) return;
        const open: Record<string, CancellationRequestRow> = {};
        for (const r of reqs) {
          if (r.status === 'requested' && !open[r.booking_id]) open[r.booking_id] = r;
        }
        setCancelRequests(open);
        setCancelRequestsError(null);
      } catch (cancelErr) {
        if (gen !== loadGenRef.current) return;
        // Keep prior open-cancel map — infrastructure failure must not hide Accept/Decline.
        setCancelRequestsError(userFacingError(cancelErr, USER_ERROR.trips));
      }
      if (supabase && user?.id) {
        const { data: reviewed, error: reviewErr } = await supabase
          .from('reviews')
          .select('listing_id, rating, comment, guest_name, is_anonymous')
          .eq('user_id', user.id);
        if (gen === loadGenRef.current && !reviewErr) {
          const byListing: Record<
            string,
            { rating: number; comment: string; guest_name: string; is_anonymous: boolean }
          > = {};
          for (const row of reviewed ?? []) {
            const lid = String((row as { listing_id?: string }).listing_id ?? '').trim();
            if (!lid) continue;
            byListing[lid] = {
              rating: Number((row as { rating?: number }).rating) || 0,
              comment: String((row as { comment?: string | null }).comment ?? '').trim(),
              guest_name: String((row as { guest_name?: string | null }).guest_name ?? '').trim(),
              is_anonymous: Boolean((row as { is_anonymous?: boolean | null }).is_anonymous),
            };
          }
          setReviewedListingIds(new Set(Object.keys(byListing)));
        }
      }
    } catch (e) {
      if (gen !== loadGenRef.current) return;
      // Keep prior trips visible — infrastructure failure must not look like an empty account.
      setLoadError(userFacingError(e, USER_ERROR.trips));
    } finally {
      if (gen === loadGenRef.current) setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setReviewProfileDisplayName(null);
      return;
    }
    let cancelled = false;
    void fetchConsumerProfileRow(user.id)
      .then((row) => {
        if (!cancelled) setReviewProfileDisplayName((row?.display_name ?? '').trim() || null);
      })
      .catch(() => {
        if (!cancelled) setReviewProfileDisplayName(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const handleCancelBooking = useCallback(async (b: BookingRow) => {
    setCancellingId(b.id);
    setActionError(null);
    setActionSuccess(null);
    const closed = travelerSelfCancelBlock(b);
    if (closed !== 'none') {
      setCancellingId(null);
      setCancelConfirm(null);
      setActionError(travelerSelfCancelError(closed));
      return;
    }
    const refundChoice = getRefundChoiceForCancel(b);
    const unpaid = travelerSelfCancelIsUnpaidCheckout(b);
    const res = await cancelBookingAsCustomer(b.id, refundChoice);
    setCancellingId(null);
    setCancelConfirm(null);
    if (res.success) {
      if (b.booking_date) await decrementAvailabilityBooked(b.listing_id, b.booking_date, b.guests ?? 1);
      // Phase 1726: toast follows server refund_choice (SQL may coerce near cutoff).
      const serverChoice = res.refundChoice ?? refundChoice;
      const serverUnpaid = res.unpaidCheckout ?? unpaid;
      const refundAmount = customerRefundAmountLabel(b);
      const dueBody = refundAmount
        ? `Your booking has been cancelled. A refund of ${refundAmount} is due.`
        : TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE;
      const pendingBody = refundAmount
        ? `Your booking has been cancelled. Your refund of ${refundAmount} is being processed by Traverion.`
        : 'Your booking has been cancelled. Your refund is being processed by Traverion.';
      let baseBody = serverUnpaid
        ? TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS
        : serverChoice === 'full_refund'
          ? dueBody
          : TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND;
      if (!serverUnpaid && serverChoice === 'full_refund' && res.refundExecution?.success) {
        baseBody = pendingBody;
        setRefundWatchId(b.id);
      } else if (
        !serverUnpaid &&
        serverChoice === 'full_refund' &&
        res.refundExecution &&
        !res.refundExecution.success
      ) {
        baseBody = `${dueBody} ${REFUND_DELAYED_COPY}`;
      }
      // Phase 1859: cancel is authoritative; append soft notify warning when present.
      setActionSuccess({
        title: serverUnpaid ? 'Checkout cancelled' : 'Booking cancelled',
        body: res.notifyWarning ? `${baseBody}\n\n${res.notifyWarning}` : baseBody,
      });
      setTripView('cancelled');
      load();
    } else {
      setActionError(userFacingError(res.error, 'Could not cancel this booking. Try again.'));
    }
  }, [getRefundChoiceForCancel, load]);

  const handleRespondCancellation = useCallback(
    async (b: BookingRow, req: CancellationRequestRow, accept: boolean) => {
      setRespondingId(req.id);
      setActionError(null);
      setActionSuccess(null);
      const res = await respondToCancellationRequest(req.id, accept, { bookingId: b.id });
      setRespondingId(null);
      if (!res.ok) {
        setActionError(userFacingError(res.error, 'Could not update this cancellation request.'));
        return;
      }
      const ops = listingOps[b.listing_id];
      // Phase 1707: fire resolves even when unpublished listing hid supplier_id from RLS.
      // Phase 1797: always notify — blank guest_email / missing ops still resolve via 1788/1729.
      // Phase 1859: await soft notify — response already committed.
      const notify = await notifyCancellationResolved({
        accepted: accept,
        customerEmail: b.guest_email,
        customerName: b.guest_name,
        listingTitle: displayListingTitleFromPurchase(
          b.purchase_snapshot,
          ops?.title || titles[b.listing_id],
          'Booking'
        ),
        bookingId: b.id,
        bookingNumber: typeof b.booking_number === 'number' ? b.booking_number : undefined,
        bookingDate: b.booking_date,
        supplierId: ops?.supplier_id ?? null,
        listingId: b.listing_id,
        guests: b.guests,
        // Phase 1721: unique key per cancellation_requests row (re-request after decline).
        requestId: req.id,
      });
      const soft = !notify.sent && !notify.skipped ? notify.error : null;
      if (accept) {
        setActionSuccess({
          title: 'Cancellation accepted',
          body: soft ? `${TRAVELER_ACCEPT_CANCEL_SUCCESS}\n\n${soft}` : TRAVELER_ACCEPT_CANCEL_SUCCESS,
        });
        setTripView('cancelled');
      } else {
        setActionSuccess({
          title: 'Cancellation declined',
          body: soft ? `${TRAVELER_DECLINE_CANCEL_SUCCESS}\n\n${soft}` : TRAVELER_DECLINE_CANCEL_SUCCESS,
        });
      }
      await load();
    },
    [listingOps, titles, load]
  );

  const handlePayNow = useCallback(async (b: BookingRow) => {
    setActionError(null);
    setPayingId(b.id);
    // Phase 1773: pass a lead name when the unpaid hold never captured guest_name.
    const fromMeta =
      typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '';
    const fromEmail = (user?.email ?? '').split('@')[0]?.trim() ?? '';
    const customerName = (b.guest_name ?? '').trim() || fromMeta || fromEmail || undefined;
    const res = await resumePendingBookingCheckout({ bookingId: b.id, customerName });
    setPayingId(null);
    if (!res.success || !res.checkoutUrl) {
      setActionError(userFacingError(res.error, USER_ERROR.checkout));
      return;
    }
    window.location.assign(res.checkoutUrl);
  }, [user]);

  // Phase 1379 + layout: clear prior traveler trips before paint on account switch (useEffect ran one frame too late).
  useLayoutEffect(() => {
    if (!user?.id) {
      tripsUserIdRef.current = null;
      loadGenRef.current += 1;
      setBookings([]);
      setListingOps({});
      setTitles({});
      setCancelRequests({});
      setCancelRequestsError(null);
      setLoadError(null);
      return;
    }
    if (tripsUserIdRef.current !== user.id) {
      const switchingAccount = tripsUserIdRef.current != null;
      tripsUserIdRef.current = user.id;
      loadGenRef.current += 1;
      setBookings([]);
      setListingOps({});
      setTitles({});
      setCancelRequests({});
      setCancelRequestsError(null);
      setLoadError(null);
      setActionError(null);
      setActionSuccess(null);
      setCancelConfirm(null);
      if (switchingAccount) setTripSearchQuery('');
    }
  }, [user?.id]);

  useEffect(() => {
    if (authLoading) return;
    if (!user?.id) {
      setLoading(false);
      return;
    }
    void load();
  }, [user?.id, load, authLoading]);

  useEffect(() => {
    if (user?.id) clearBookingsUnread(user.id);
  }, [user?.id]);

  /** Webhook may lag a few seconds behind the redirect — refresh once more after payment. */
  useEffect(() => {
    if (paymentBanner !== 'success') return;
    const id = window.setTimeout(() => void load(), 2800);
    return () => window.clearTimeout(id);
  }, [paymentBanner, load]);

  const pendingPayBookings = useMemo(
    () => bookings.filter((b) => travelerBookingNeedsPayNow(b)),
    [bookings]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (!readStripeCheckoutReturnBanner(url.search)) return;
    url.searchParams.delete('payment');
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, '', next);
  }, []);

  const selectTripView = useCallback((view: 'upcoming' | 'past' | 'cancelled') => {
    setTripView(view);
  }, []);

  const tripViewBookings = useMemo(() => {
    const rows = bookings.filter((b) => bookingMatchesTripView(b, tripView));
    return sortTravelerTripRows(rows, tripView, tripSort, (row) =>
      displayListingTitleFromPurchase(
        row.purchase_snapshot,
        titles[row.listing_id] || listingOps[row.listing_id]?.title,
        bookingProductNoun(row)
      )
    );
  }, [bookings, tripView, tripSort, titles, listingOps]);

  const cartHolds = useMemo(
    () => bookings.filter((b) => travelerActiveCartHold(b)),
    [bookings]
  );

  const confirmedTripCount = useMemo(
    () => bookings.filter((b) => bookingMatchesTripView(b, 'upcoming') || bookingMatchesTripView(b, 'past') || bookingMatchesTripView(b, 'cancelled')).length,
    [bookings]
  );

  const visibleBookings = useMemo(() => {
    const q = tripSearchQuery.trim();
    if (!q) return tripViewBookings;
    const qLower = q.toLowerCase();
    return tripViewBookings.filter((b) => {
      const ops = listingOps[b.listing_id];
      const title = displayListingTitleFromPurchase(
        b.purchase_snapshot,
        titles[b.listing_id] || ops?.title,
        bookingProductNoun(b)
      ).toLowerCase();
      // Phase 1486: desk parity — match Ref # on collapsed cards (Partner Bookings 1484 / admin 1053).
      const publicRef = (travelerPublicBookingReference(b.public_reference) ?? '').toLowerCase();
      const destination = `${ops?.city ?? ''} ${ops?.destination ?? ''}`.toLowerCase();
      return (
        partnerBookingNumberMatchesFilterQuery(q, b.booking_number) ||
        title.includes(qLower) ||
        (publicRef.length > 0 && publicRef.includes(qLower)) ||
        destination.includes(qLower)
      );
    });
  }, [tripViewBookings, tripSearchQuery, listingOps, titles]);

  const featuredTrip = useMemo(() => {
    if (tripView !== 'upcoming' || tripSearchQuery.trim()) return null;
    return featuredUpcomingTrip(visibleBookings);
  }, [tripView, tripSearchQuery, visibleBookings]);

  const remainingBookings = useMemo(
    () => (featuredTrip ? visibleBookings.filter((b) => b.id !== featuredTrip.id) : visibleBookings),
    [featuredTrip, visibleBookings]
  );

  const pagedBookings = useMemo(() => {
    const featured = featuredTrip ? [featuredTrip] : [];
    return [...featured, ...remainingBookings.slice(0, tripPageSize)];
  }, [featuredTrip, remainingBookings, tripPageSize]);

  useEffect(() => {
    setTripPageSize(TRAVELER_TRIP_PAGE_SIZE);
  }, [tripView, tripSearchQuery, tripSort]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = window.sessionStorage.getItem('tv-bookings-scroll');
    const saved = readTravelerBookingsListState();
    const y = raw ? Number(raw) : saved?.scrollY;
    if (raw) window.sessionStorage.removeItem('tv-bookings-scroll');
    if (y != null && Number.isFinite(y)) {
      window.requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }, [loading]);

  const persistListState = useCallback(() => {
    saveTravelerBookingsListState({
      tripView,
      search: tripSearchQuery,
      sort: tripSort,
      pageSize: tripPageSize,
      scrollY: typeof window === 'undefined' ? 0 : window.scrollY,
    });
  }, [tripPageSize, tripSearchQuery, tripSort, tripView]);

  const openBookingPage = useCallback(
    (id: string, hash?: string) => {
      persistListState();
      window.history.pushState({}, '', travelerBookingDetailPath(id, hash));
      onNavigate('booking-detail');
    },
    [onNavigate, persistListState]
  );

  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    const ret = window.sessionStorage.getItem('tv-booking-auth-return');
    if (!ret || !/^[0-9a-f-]{36}$/i.test(ret)) return;
    window.sessionStorage.removeItem('tv-booking-auth-return');
    openBookingPage(ret);
  }, [user?.id, openBookingPage]);

  if (!isSupabaseConfigured()) {
    return (
      <div className="min-h-screen bg-paper tv-page">
        <div className="tv-shell px-4 sm:px-6 lg:px-8 py-8 pb-12">
          <header className="mb-6 border-b border-black/[0.06] pb-5">
            <p className="tv-eyebrow">Your travel</p>
            <h1 id={TRIPS_HEADING_ID} className="tv-page-title">
              My bookings
            </h1>
            <p className="mt-2 text-sm text-ink-muted">Upcoming and past tours, stays, and rentals you booked.</p>
          </header>
          <section aria-labelledby={TRIPS_HEADING_ID}>
          <div className="max-w-md tv-card p-5">
            <h2 className="tv-section-heading">Bookings unavailable</h2>
            <p className="mt-3 text-sm text-ink-muted">
              Booking history is available only in the live app setup.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('packages')}
                className="tv-btn-primary"
              >
                Browse tours
              </button>
              <button
                type="button"
                onClick={() => onNavigate('stays')}
                className="tv-btn-ghost"
              >
                Browse stays
              </button>
              <button
                type="button"
                onClick={() => onNavigate('contact')}
                className="tv-btn-ghost"
              >
                Contact support
              </button>
            </div>
          </div>
          </section>
        </div>
      </div>
    );
  }

  if (!user) {
    if (authLoading) {
      return <SkeletonConsumerPage titleWidth="w-28" />;
    }
    return (
      <div className="min-h-screen bg-paper tv-page">
        <div className="tv-shell px-4 sm:px-6 lg:px-8 py-8 pb-12">
          <header className="mb-6 border-b border-black/[0.06] pb-5">
            <p className="tv-eyebrow">Your travel</p>
            <h1 id={TRIPS_HEADING_ID} className="tv-page-title">
              My bookings
            </h1>
            <p className="mt-2 text-sm text-ink-muted leading-relaxed max-w-xl">
              Manage upcoming, past, and cancelled tours, stays, and rentals after you sign in.
            </p>
          </header>
          <section aria-labelledby={TRIPS_HEADING_ID}>
          <EmptyState
            icon={LogIn}
            className="pt-2 pb-0"
            title="Log in to see your bookings"
            body="Bookings are tied to your traveler account. You have not signed in, so there is nothing to show."
            action={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    window.history.pushState({}, '', travelerLoginHref('bookings'));
                    onNavigate('auth');
                  }}
                  className="tv-btn-primary"
                >
                  Log in
                </button>
                {/* Phase 1612: Wishlist parity — browse while logged out. */}
                <button type="button" onClick={() => onNavigate('packages')} className="tv-btn-ghost">
                  Browse tours
                </button>
                <button type="button" onClick={() => onNavigate('stays')} className="tv-btn-ghost">
                  Browse stays
                </button>
              </div>
            }
          />
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-paper tv-page">
      <div className="tv-shell px-4 sm:px-6 lg:px-8 py-6 pb-10 sm:py-7">
        <header className="tv-trips-header mx-auto mb-4 max-w-[1080px]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 id={TRIPS_HEADING_ID} className="tv-page-title !text-[1.5rem] sm:!text-[1.625rem]">
                My bookings
              </h1>
            </div>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="lux-flat inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-muted hover:bg-black/[0.04] hover:text-ink disabled:opacity-50"
              aria-label="Refresh bookings"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
              Refresh
            </button>
          </div>
        </header>

        <section className="mx-auto max-w-[1080px]" aria-labelledby={TRIPS_HEADING_ID}>
        {loadError && (
          <ErrorState
            className="py-6"
            title="My bookings unavailable"
            body={userFacingError(loadError, USER_ERROR.trips)}
            retry={{ onClick: () => void load() }}
            extra={
              <button type="button" onClick={() => onNavigate('contact')} className="tv-btn-ghost">
                Contact support
              </button>
            }
          />
        )}
        {!loadError && cancelRequestsError ? (
          <div className="mb-5 max-w-lg">
            <NoticeCallout title="Cancellation status unavailable" tone="warn">
              <p>{cancelRequestsError}</p>
              <button type="button" onClick={() => void load()} className="tv-btn-ghost mt-3 -ml-2">
                Retry
              </button>
            </NoticeCallout>
          </div>
        ) : null}
        {actionError ? (
          <div className="mb-5 max-w-lg">
            <NoticeCallout title="Could not complete that action" tone="danger">
              <p>{actionError}</p>
              <button type="button" onClick={() => setActionError(null)} className="tv-btn-ghost mt-3 -ml-2">
                Dismiss
              </button>
            </NoticeCallout>
          </div>
        ) : null}
        {actionSuccess ? (
          <div className="mb-5 max-w-lg">
            <NoticeCallout title={actionSuccess.title} tone="warn">
              <p>{actionSuccess.body}</p>
              <button type="button" onClick={() => setActionSuccess(null)} className="tv-btn-ghost mt-3 -ml-2">
                Dismiss
              </button>
            </NoticeCallout>
          </div>
        ) : null}
        {paymentBanner === 'success' && (
          <div className="mb-5 max-w-lg">
            <h2 className="tv-section-heading">Payment received</h2>
            <p className="mt-2 text-sm text-ink-muted">
              {loading
                ? 'Updating your bookings…'
                : pendingPayBookings.length > 0
                  ? 'Traverion received the payment. If a booking still shows Pay now, wait a moment and refresh — confirmation can lag the return from checkout.'
                  : `Your booking is confirmed. Open this page anytime for details. ${BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE} ${BOOKING_CONFIRMATION_EMAIL_DISCLAIMER}`}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => onNavigate('home')} className="tv-btn-primary">
                Home
              </button>
              <button type="button" onClick={() => setPaymentBanner(null)} className="tv-btn-ghost">
                Dismiss
              </button>
            </div>
          </div>
        )}
        {paymentBanner === 'cancelled' && (
          <div className="mb-5 max-w-lg">
            <h2 className="tv-section-heading">Payment not completed</h2>
            <p className="mt-2 text-sm text-ink-muted">
              {pendingPayBookings.some((b) => bookingIsStayNight(b))
                ? STRIPE_CHECKOUT_CANCELLED_STAY_COPY
                : STRIPE_CHECKOUT_CANCELLED_TOUR_COPY}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {pendingPayBookings[0] ? (
                <button type="button" onClick={() => onNavigate('cart')} className="tv-btn-primary">
                  Continue checkout
                </button>
              ) : (
                <>
                  <button type="button" onClick={() => onNavigate('packages')} className="tv-btn-primary">
                    Browse tours
                  </button>
                  <button type="button" onClick={() => onNavigate('stays')} className="tv-btn-ghost">
                    Browse stays
                  </button>
                </>
              )}
              <button type="button" onClick={() => setPaymentBanner(null)} className="tv-btn-ghost">
                Dismiss
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading your trips">
            <SkeletonListItem />
            <SkeletonListItem />
            <SkeletonListItem />
          </div>
        ) : loadError && bookings.length === 0 ? null : confirmedTripCount === 0 ? (
          <div className="space-y-5">
            {cartHolds.length > 0 ? (
              <section className="tv-finish-booking" aria-labelledby="finish-booking-heading">
                <h2 id="finish-booking-heading" className="tv-section-heading">Finish your booking</h2>
                <p className="mt-1 text-sm text-ink-muted">These checkouts are not confirmed trips yet.</p>
                <ul className="mt-3 space-y-3">
                  {(showAllHolds ? cartHolds : cartHolds.slice(0, 1)).map((row) => {
                    const title = displayListingTitleFromPurchase(row.purchase_snapshot, titles[row.listing_id], bookingProductNoun(row));
                    const amount =
                      typeof row.total_amount === 'number' && row.total_amount > 0 && row.currency
                        ? formatMoney(row.total_amount, row.currency)
                        : typeof row.amount_paid === 'number' && row.amount_paid > 0 && row.currency
                          ? formatMoney(row.amount_paid, row.currency)
                          : null;
                    const thumb = listingOps[row.listing_id]?.image ?? null;
                    return (
                      <li key={row.id} className="tv-finish-booking__card">
                        <div className="tv-finish-booking__main">
                          {thumb ? (
                            <img src={thumb} alt="" className="tv-finish-booking__thumb" width={68} height={68} />
                          ) : null}
                          <div className="min-w-0">
                            <p className="font-semibold text-ink">{title}</p>
                            <p className="mt-1 text-sm text-ink-muted">
                              {row.booking_date ? formatBookingDateDisplay(row.booking_date) : 'Date pending'}
                              {row.guests ? ` · ${row.guests} ${row.guests === 1 ? 'guest' : 'guests'}` : ''}
                              {amount ? ` · ${amount}` : ''}
                            </p>
                            <p className="mt-1 text-sm text-ink">{travelerCheckoutHoldCopy(row, travelerHoldExpiresAtMs(row))}</p>
                          </div>
                        </div>
                        <button type="button" className="tv-btn-primary" onClick={() => onNavigate('cart')}>
                          Continue checkout
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {cartHolds.length > 1 && !showAllHolds ? (
                  <button type="button" className="tv-btn-ghost mt-3" onClick={() => setShowAllHolds(true)}>
                    View all unfinished checkouts
                  </button>
                ) : null}
              </section>
            ) : (
              <EmptyState
                icon={CalendarDays}
                title="No trips yet"
                body="You have not booked a tour or stay, so this list is empty. When you complete a booking, it appears here."
                action={
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => onNavigate('packages')} className="tv-btn-primary">
                      Browse tours
                    </button>
                    <button type="button" onClick={() => onNavigate('stays')} className="tv-btn-ghost">
                      Browse stays
                    </button>
                  </div>
                }
              />
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {cartHolds.length > 0 ? (
              <section className="tv-finish-booking" aria-labelledby="finish-booking-heading">
                <h2 id="finish-booking-heading" className="tv-section-heading">Finish your booking</h2>
                <p className="mt-1 text-sm text-ink-muted">These checkouts are not confirmed trips yet.</p>
                <ul className="mt-3 space-y-3">
                  {(showAllHolds ? cartHolds : cartHolds.slice(0, 1)).map((row) => {
                    const title = displayListingTitleFromPurchase(row.purchase_snapshot, titles[row.listing_id], bookingProductNoun(row));
                    const amount =
                      typeof row.total_amount === 'number' && row.total_amount > 0 && row.currency
                        ? formatMoney(row.total_amount, row.currency)
                        : typeof row.amount_paid === 'number' && row.amount_paid > 0 && row.currency
                          ? formatMoney(row.amount_paid, row.currency)
                          : null;
                    const thumb = listingOps[row.listing_id]?.image ?? null;
                    return (
                      <li key={row.id} className="tv-finish-booking__card">
                        <div className="tv-finish-booking__main">
                          {thumb ? (
                            <img src={thumb} alt="" className="tv-finish-booking__thumb" width={68} height={68} />
                          ) : null}
                          <div className="min-w-0">
                            <p className="font-semibold text-ink">{title}</p>
                            <p className="mt-1 text-sm text-ink-muted">
                              {row.booking_date ? formatBookingDateDisplay(row.booking_date) : 'Date pending'}
                              {row.guests ? ` · ${row.guests} ${row.guests === 1 ? 'guest' : 'guests'}` : ''}
                              {amount ? ` · ${amount}` : ''}
                            </p>
                            <p className="mt-1 text-sm text-ink">{travelerCheckoutHoldCopy(row, travelerHoldExpiresAtMs(row))}</p>
                          </div>
                        </div>
                        <button type="button" className="tv-btn-primary" onClick={() => onNavigate('cart')}>
                          Continue checkout
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {cartHolds.length > 1 && !showAllHolds ? (
                  <button type="button" className="tv-btn-ghost mt-3" onClick={() => setShowAllHolds(true)}>
                    View all unfinished checkouts
                  </button>
                ) : null}
              </section>
            ) : null}
            <div className="tv-trips-toolbar">
              <div
                className="tv-trips-toolbar__tabs"
                role="tablist"
                aria-label="Trip status"
              >
                {([
                  ['upcoming', 'Upcoming'],
                  ['past', 'Past'],
                  ['cancelled', 'Cancelled'],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={tripsTabId(id)}
                    aria-controls={TRIPS_TABPANEL_ID}
                    aria-selected={tripView === id}
                    onClick={() => selectTripView(id)}
                    className={`tv-trips-toolbar__tab lux-flat${
                      tripView === id ? ' is-active' : ''
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {tripViewBookings.length > 0 || tripSearchQuery.trim() ? (
                <>
                  <label className="tv-trips-toolbar__search">
                    <span className="sr-only">Search bookings</span>
                    <input
                      id="trips-search"
                      type="search"
                      value={tripSearchQuery}
                      onChange={(e) => setTripSearchQuery(e.target.value)}
                      placeholder="Search bookings"
                      className="tv-input tv-trips-toolbar__search-input"
                    />
                  </label>
                  {tripViewBookings.length > 1 ? (
                    <label className="tv-trips-toolbar__sort">
                      <span className="sr-only">Sort bookings</span>
                      <select
                        value={tripSort}
                        onChange={(e) => setTripSort(e.target.value as TravelerTripSort)}
                        className="tv-input tv-trips-toolbar__sort-input"
                      >
                        <option value="departure">
                          {tripView === 'past' ? 'Most recent' : 'Nearest departure'}
                        </option>
                        <option value="title">Experience name</option>
                      </select>
                    </label>
                  ) : null}
                </>
              ) : null}
            </div>
            <div
              id={TRIPS_TABPANEL_ID}
              role="tabpanel"
              aria-labelledby={tripsTabId(tripView)}
            >
            {visibleBookings.length === 0 ? (
              tripSearchQuery.trim() && tripViewBookings.length > 0 ? (
                <EmptyState
                  icon={CalendarDays}
                  className="py-8"
                  title="No trips match your search"
                  body="Try the booking reference from your confirmation (for example TV- or #42) or a word from the trip name or destination."
                  action={
                    <button type="button" onClick={() => setTripSearchQuery('')} className="tv-btn-secondary">
                      Clear search
                    </button>
                  }
                />
              ) : (
              <EmptyState
                icon={CalendarDays}
                className="py-8"
                title={
                  tripView === 'upcoming'
                    ? 'No upcoming reservations'
                    : tripView === 'past'
                      ? 'No past reservations'
                      : 'No cancelled reservations'
                }
                body={
                  tripView === 'upcoming'
                    ? cartHolds.length > 0
                      ? 'You have an unfinished checkout above. Confirmed trips will appear here after payment.'
                      : 'Nothing is scheduled yet. Book a tour or stay to see it here.'
                    : tripView === 'past'
                      ? 'Completed experiences will appear here after the booked date has passed.'
                      : 'Cancelled bookings stay here with their refund status.'
                }
                action={
                  tripView === 'upcoming' ? (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => onNavigate('packages')} className="tv-btn-primary">
                        Browse tours
                      </button>
                      <button type="button" onClick={() => onNavigate('stays')} className="tv-btn-ghost">
                        Browse stays
                      </button>
                    </div>
                  ) : bookings.length > 0 ? (
                    // Phase 1610: Past/Cancelled empty but other trips exist — jump to Upcoming.
                    <button type="button" onClick={() => selectTripView('upcoming')} className="tv-btn-secondary">
                      View upcoming trips
                    </button>
                  ) : undefined
                }
              />
              )
            ) : (
          <div className="space-y-4">
          <div className="space-y-3">
            {featuredTrip ? (
              <p className="tv-trips-kicker">Next upcoming experience</p>
            ) : null}
            {pagedBookings.map((b) => {
              const lifecycle = bookingIsRental(b)
                ? rentalBookingSimpleStatusLabel(b)
                : bookingLifecycleLabel(
                    b.status,
                    b.payment_status,
                    {
                      hold_expires_at: b.hold_expires_at,
                      created_at: b.created_at,
                    },
                    {
                      approval_status: b.approval_status,
                      approval_expires_at: b.approval_expires_at,
                    }
                  );
              const payLabel = travelerPaymentLabel(b);
              const openCancelRaw = cancelRequests[b.id];
              const openCancel =
                openCancelRaw &&
                openHostCancelRequestVisible({
                  bookingStatus: b.status,
                  requestStatus: openCancelRaw.status,
                })
                  ? openCancelRaw
                  : undefined;
              const isStay = bookingIsStayNight(b);
              const isRental = bookingIsRental(b);
              const rentalSnap = isRental ? parseRentalPurchaseSnapshot(b.purchase_snapshot) : null;
              const ops = listingOps[b.listing_id];
              const rentalQtyLabel = (() => {
                if (!rentalSnap) return null;
                const rawCat = (b.purchase_snapshot as { rentalCategory?: unknown } | null)?.rentalCategory;
                const cat =
                  typeof rawCat === 'string' && isRentalCategoryId(rawCat) ? rawCat : null;
                const extras =
                  ops?.listing_extras && typeof ops.listing_extras === 'object'
                    ? (ops.listing_extras as { rental?: { category?: unknown } })
                    : null;
                const extrasCat = extras?.rental?.category;
                const fromExtras =
                  typeof extrasCat === 'string' && isRentalCategoryId(extrasCat) ? extrasCat : null;
                return formatRentalQuantityLabel(rentalSnap.quantity, cat ?? fromExtras);
              })();
              const tripTitle = displayListingTitleFromPurchase(
                b.purchase_snapshot,
                titles[b.listing_id] || ops?.title,
                bookingProductNoun(b)
              );
              const tripOption = displayOptionLabelFromPurchase(b.purchase_snapshot, null);
              // Phase 1716: host Pickup Planner saves override notes — same precedence as partner UI.
              const tripPickup = resolvePartnerPickupCopy({
                purchaseSnapshot: b.purchase_snapshot,
                bookingOptionId: b.booking_option_id,
                specialRequests: b.special_requests,
                listingMeetingPoint: ops?.meeting_point,
                listingPickupInstructions: ops?.pickup_instructions,
              });
              const tripMeeting = tripPickup.meetingPoint;
              const tripPickupInstructions = tripPickup.pickupInstructions;
              const pickupView = travelerPickupPresentation({
                purchaseSnapshot: b.purchase_snapshot,
                specialRequests: b.special_requests,
                meetingPoint: tripMeeting,
              });
              const liveTrip = travelerTripIsLive(b);
              const pickupMissing =
                liveTrip &&
                !isStay &&
                !isRental &&
                listingPickupCopyIncomplete(tripMeeting || null, tripPickupInstructions || null) &&
                !b.pickup_time;
              const thumb = ops?.image ?? null;
              const destinationLine = (ops?.city || ops?.destination || '').trim();
              const pickupCardLine = !isStay && !isRental
                ? travelerCardPickupLine(pickupView, tripView)
                : null;
              const placeLine = (() => {
                if (!isStay && !isRental && pickupView.value) return pickupView.value;
                if (rentalSnap?.pickupAddress?.trim()) return rentalSnap.pickupAddress.trim();
                const snapAddr = displayCheckInAddressFromPurchase(
                  b.purchase_snapshot,
                  b.payment_status
                );
                if (snapAddr) return snapAddr;
                return (ops?.city || ops?.destination || '').trim() || null;
              })();
              const dateLine = (() => {
                if (rentalSnap?.pickupAt && rentalSnap.returnAt) {
                  const pick = new Date(rentalSnap.pickupAt);
                  const ret = new Date(rentalSnap.returnAt);
                  if (!Number.isNaN(pick.getTime()) && !Number.isNaN(ret.getTime())) {
                    const fmt = (d: Date) =>
                      d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
                    const option = rentalSnap.variantName?.trim();
                    // Quantity lives in the meta row — keep the when-line to option + window only.
                    return [option, `${fmt(pick)} → ${fmt(ret)}`].filter(Boolean).join(' · ');
                  }
                }
                if (isStay) {
                  const stay = stayRangeFromBooking(b);
                  if (stay) {
                    return `${formatBookingDateDisplay(stay.checkIn)} → ${formatBookingDateDisplay(stay.checkOut)}`;
                  }
                }
                const day = travelerTripDayLabel(b);
                const date = b.booking_date ? formatBookingDateDisplay(b.booking_date) : 'Date TBC';
                return day ? `${day} · ${date}` : date;
              })();
              // Phase 1551/1581/1588: nights from stayRange; paid+nightly via stayPaidAdjacentNightCount.
              const stayNightsSuffix = (() => {
                if (!isStay) return '';
                const stay = stayRangeFromBooking(b);
                if (!stay) return '';
                const stayNights = nightsOccupiedByStay(stay.checkIn, stay.checkOut).length;
                const n = stayPaidAdjacentNightCount({
                  amountPaid: b.original_amount_paid ?? b.amount_paid,
                  nightlyAmount: b.nightly_amount,
                  cleaningFee: b.cleaning_fee,
                  paymentCollected: bookingPaymentWasCollected(b.payment_status),
                  columnNights: b.nights,
                  snapshotNights: (b.purchase_snapshot as PurchaseSnapshot | null | undefined)?.nights,
                  occupancyNights: stayNights,
                });
                return n != null && n > 0 ? ` · ${n === 1 ? '1 night' : `${n} nights`}` : '';
              })();
              const timeBit = (() => {
                if (isStay || rentalSnap?.pickupAt) return null;
                const live = b.start_time ? pgTimeToHm(b.start_time) : null;
                const shown = displayStartTimeFromPurchase(b.purchase_snapshot, live);
                if (!shown) return null;
                return formatTravelerDepartureClock(
                  shown,
                  displayDepartureTimezoneFromPurchase(b.purchase_snapshot)
                );
              })();
              const ref =
                travelerPublicBookingReference(b.public_reference) ??
                travelerTripReferenceLabel(b.booking_number);
              const needsPay = travelerBookingNeedsPayNow(b);
              return (
              <div key={b.id}>
              {featuredTrip && remainingBookings[0]?.id === b.id ? (
                <p className="tv-trips-kicker">Remaining reservations</p>
              ) : null}
              <article
                data-open='false'
                className={`tv-trip-card${
                  featuredTrip?.id === b.id ? ' tv-trip-card--featured' : ''
                }${
                  openCancel ? ' tv-trip-card--host-cancel' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => openBookingPage(b.id)}
                  className="tv-trip-card__hit lux-flat"
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="tv-trip-card__thumb"
                      width={88}
                      height={88}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="tv-trip-card__thumb tv-trip-card__thumb--empty" aria-hidden>
                      <CalendarDays className="h-5 w-5 text-finland/45" />
                    </div>
                  )}
                  <div className="tv-trip-card__body min-w-0 flex-1">
                    <div className="tv-trip-card__top">
                      <div className="tv-trip-card__lead min-w-0">
                        <h3 className="tv-trip-card__title" title={tripTitle}>
                          {tripTitle}
                        </h3>
                        {destinationLine ? (
                          <p className="tv-trip-card__destination">{destinationLine}</p>
                        ) : null}
                        <p className="tv-trip-card__when">
                          {dateLine}
                          {timeBit ? ` · ${timeBit}` : ''}
                          {tripOption ? ` · ${tripOption}` : ''}
                        </p>
                      </div>
                      <div className="tv-trip-card__aside" />
                    </div>
                    <div className="tv-trip-card__meta">
                      <span className="tv-trip-card__chips">
                        {openCancel ? <StatusChip tone="warn">Host cancellation</StatusChip> : null}
                        <StatusChip tone={toneForPaymentLabel(lifecycle)}>{lifecycle}</StatusChip>
                        {payLabel !== lifecycle ? (
                          <StatusChip tone={toneForPaymentLabel(payLabel)}>{customerPaymentStatusLabel(payLabel)}</StatusChip>
                        ) : null}
                        {tripView === 'upcoming' && pickupMissing ? (
                          <StatusChip tone="warn">Pickup needed</StatusChip>
                        ) : null}
                      </span>
                      <span className="tv-trip-card__facts-inline">
                        {((!isStay && !isRental ? pickupCardLine : placeLine)) ? (
                          <span className="tv-trip-card__place">
                            <MapPin className="h-3 w-3 shrink-0 text-ink-faint" aria-hidden />
                            <span>{!isStay && !isRental ? pickupCardLine : placeLine}</span>
                          </span>
                        ) : null}
                        <span className="shrink-0">
                          {isRental ? rentalQtyLabel : formatBookingParticipantsLabel(b)}
                          {stayNightsSuffix}
                        </span>
                        {ref ? (
                          <span className="tv-trip-card__ref shrink-0 font-mono">{ref}</span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </button>
                {tripView !== 'cancelled' ? (
                  <div className="tv-trip-card__actions">
                    <button
                      type="button"
                      className={`tv-trip-card__action-link lux-flat${
                        featuredTrip?.id === b.id ? ' tv-trip-card__action-link--primary' : ''
                      }`}
                      onClick={() => openBookingPage(b.id)}
                    >
                      View booking
                    </button>
                    {bookingPaymentWasCollected(b.payment_status) ? (
                      <button
                        type="button"
                        className="tv-trip-card__action-link lux-flat"
                        onClick={() => {
                          persistListState();
                          window.sessionStorage.setItem('tv-bookings-scroll', String(window.scrollY));
                          window.history.pushState({}, '', `/booking-voucher?booking=${encodeURIComponent(b.id)}`);
                          onNavigate('booking-voucher');
                        }}
                      >
                        Voucher
                      </button>
                    ) : null}
                    {tripView === 'past' &&
                    tripAllowsLeaveReview(ops) &&
                    bookingEligibleForReview(b) ? (
                      <button
                        type="button"
                        onClick={() =>
                          setReviewTarget({
                            bookingId: b.id,
                            listingId: b.listing_id,
                            listingTitle: tripTitle,
                            imageUrl: thumb,
                            mode: reviewedListingIds.has(b.listing_id) ? 'edit' : 'write',
                          })
                        }
                        className="tv-trip-card__action-link lux-flat"
                      >
                        <Star className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        {reviewedListingIds.has(b.listing_id) ? 'Edit review' : 'Write review'}
                      </button>
                    ) : null}
                    <div className="tv-trip-card__more">
                      <button
                        type="button"
                        className="tv-trip-card__action-link lux-flat"
                        aria-expanded={actionMenuId === b.id}
                        aria-haspopup="menu"
                        onClick={() => setActionMenuId((cur) => (cur === b.id ? null : b.id))}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden />
                        More
                      </button>
                      {actionMenuId === b.id ? (
                        <div className="tv-trip-card__menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setActionMenuId(null);
                              openBookingPage(b.id, 'messages');
                            }}
                          >
                            {isStay ? 'Message host' : 'Contact operator'}
                          </button>
                          {tripView === 'upcoming' && pickupCardLine ? (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setActionMenuId(null);
                                openBookingPage(b.id, 'pickup');
                              }}
                            >
                              Pickup or meeting details
                            </button>
                          ) : null}
                          {bookingCalendarEligible(b) ? (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setActionMenuId(null);
                                downloadBookingIcs({
                                  id: b.id,
                                  status: b.status,
                                  payment_status: b.payment_status,
                                  booking_date: b.booking_date,
                                  start_time: b.start_time,
                                  special_requests: b.special_requests,
                                  purchase_snapshot: b.purchase_snapshot,
                                  public_reference: b.public_reference,
                                  title: tripTitle,
                                  meetingPoint: tripMeeting,
                                });
                              }}
                            >
                              Add to calendar
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {tripView === 'cancelled' ? (
                  <div className="tv-trip-card__actions">
                    <button
                      type="button"
                      className="tv-trip-card__action-link lux-flat"
                      onClick={() => openBookingPage(b.id)}
                    >
                      View cancellation details
                    </button>
                  </div>
                ) : null}
                {needsPay || openCancel ? (
                  <div className="tv-trip-card__urgent">
                    {needsPay ? (
                      <button
                        type="button"
                        onClick={() => void handlePayNow(b)}
                        disabled={payingId === b.id}
                        className="tv-btn-primary"
                      >
                        {travelerPayNowCtaLabel(payingId === b.id)}
                      </button>
                    ) : null}
                    {openCancel ? (
                      <>
                        <button
                          type="button"
                          className="tv-btn-primary bg-red-700 hover:bg-red-800"
                          disabled={respondingId === openCancel.id}
                          onClick={() => void handleRespondCancellation(b, openCancel, true)}
                        >
                          {respondingId === openCancel.id ? 'Saving…' : 'Accept cancellation'}
                        </button>
                        <button
                          type="button"
                          className="tv-btn-secondary"
                          disabled={respondingId === openCancel.id}
                          onClick={() => void handleRespondCancellation(b, openCancel, false)}
                        >
                          Decline
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </article>
              </div>
            );
            })}
            {remainingBookings.length > tripPageSize ? (
              <button
                type="button"
                className="tv-btn-secondary"
                onClick={() => setTripPageSize((n) => n + TRAVELER_TRIP_PAGE_SIZE)}
              >
                Load more bookings
              </button>
            ) : null}
          </div>
          </div>
            )}
            </div>
          </div>
        )}
        </section>

        {cancelConfirm && (
          <div ref={cancelSheetRef} className="tv-sheet-overlay z-50">
            <button type="button" tabIndex={-1} className="absolute inset-0" aria-label="Close" onClick={closeCancelConfirm} />
            <div className="tv-sheet-panel relative max-w-lg motion-safe:animate-slide-up" role="dialog" aria-modal="true" aria-labelledby="cancel-trip-title">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="tv-eyebrow !mb-0">Cancellation</p>
                  <h3 id="cancel-trip-title" className="mt-2 font-sans text-xl font-bold tracking-tight text-ink">
                    {travelerSelfCancelIsUnpaidCheckout(cancelConfirm)
                      ? 'Cancel checkout?'
                      : 'Cancel your booking?'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closeCancelConfirm}
                  className="lux-flat lux-tap-target inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-black/[0.04] hover:text-ink"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" aria-hidden />
                </button>
              </div>
              <div className="mt-4 rounded-2xl bg-paper px-4 py-3.5 ring-1 ring-black/[0.05]">
                <p className="font-semibold text-ink leading-snug">
                  {displayListingTitleFromPurchase(
                    cancelConfirm.purchase_snapshot,
                    titles[cancelConfirm.listing_id],
                    'This booking'
                  )}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {(() => {
                    if (bookingIsStayNight(cancelConfirm)) {
                      const stay = stayRangeFromBooking(cancelConfirm);
                      if (stay) {
                        return `${formatBookingDateDisplay(stay.checkIn)} → ${formatBookingDateDisplay(stay.checkOut)}`;
                      }
                    }
                    return cancelConfirm.booking_date
                      ? formatBookingDateDisplay(cancelConfirm.booking_date)
                      : 'Date TBC';
                  })()}
                  {(() => {
                    if (bookingIsStayNight(cancelConfirm)) return null;
                    const shown = displayStartTimeFromPurchase(
                      cancelConfirm.purchase_snapshot,
                      cancelConfirm.start_time ? pgTimeToHm(cancelConfirm.start_time) : null
                    );
                    if (!shown) return null;
                    return ` · ${formatTravelerDepartureClock(
                      shown,
                      displayDepartureTimezoneFromPurchase(cancelConfirm.purchase_snapshot)
                    )}`;
                  })()}
                  {travelerPublicBookingReference(cancelConfirm.public_reference)
                    ? ` · ${travelerPublicBookingReference(cancelConfirm.public_reference)}`
                    : ''}
                </p>
                <p className="mt-1.5 text-sm text-ink">
                  {(() => {
                    if (bookingIsRental(cancelConfirm)) {
                      const snap = parseRentalPurchaseSnapshot(cancelConfirm.purchase_snapshot);
                      if (!snap) return null;
                      const rawCat = (cancelConfirm.purchase_snapshot as { rentalCategory?: unknown } | null)
                        ?.rentalCategory;
                      const cat =
                        typeof rawCat === 'string' && isRentalCategoryId(rawCat) ? rawCat : null;
                      const extras = listingOps[cancelConfirm.listing_id]?.listing_extras as
                        | { rental?: { category?: unknown } }
                        | null
                        | undefined;
                      const extrasCat = extras?.rental?.category;
                      const fromExtras =
                        typeof extrasCat === 'string' && isRentalCategoryId(extrasCat) ? extrasCat : null;
                      return formatRentalQuantityLabel(snap.quantity, cat ?? fromExtras);
                    }
                    return formatBookingParticipantsLabel(cancelConfirm);
                  })()}
                </p>
              </div>
              {travelerSelfCancelIsUnpaidCheckout(cancelConfirm) ? (
                <div className="mt-4 rounded-2xl bg-finland/[0.06] px-4 py-3.5 ring-1 ring-finland/15">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-finland">No payment taken</p>
                  <p className="mt-1.5 text-sm text-ink leading-relaxed">{TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY}</p>
                </div>
              ) : (
                <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3.5 ring-1 ring-emerald-200/80">
                  <p className="text-sm text-ink leading-relaxed">
                    {(() => {
                      const startHm = getSelfCancelStartHm(cancelConfirm);
                      const tz = resolveDepartureTimezone(
                        displayDepartureTimezoneFromPurchase(cancelConfirm.purchase_snapshot)
                      );
                      const policy = resolveStayCancelPolicyFromSnapshot(cancelConfirm.purchase_snapshot);
                      const deadline = travelerSelfCancelDeadlineMs({
                        bookingDate: cancelConfirm.booking_date,
                        startTimeHm: startHm,
                        departureTimezone: tz,
                        freeCancelHours: policy.freeCancelHours,
                      });
                      const when = deadline
                        ? new Intl.DateTimeFormat('en-GB', {
                            timeZone: tz,
                            day: 'numeric',
                            month: 'long',
                            hour: '2-digit',
                            minute: '2-digit',
                            hourCycle: 'h23',
                          }).format(new Date(deadline))
                        : null;
                      return when
                        ? `You can cancel for a full refund until ${when} (local time).`
                        : TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY;
                    })()}
                  </p>
                  {Number(cancelConfirm.original_amount_paid ?? cancelConfirm.amount_paid ?? 0) > 0 ? (
                    <p className="mt-2 text-sm font-semibold text-ink">
                      Refund: {formatMoney(Number(cancelConfirm.original_amount_paid ?? cancelConfirm.amount_paid), cancelConfirm.currency)}
                    </p>
                  ) : null}
                </div>
              )}
              <p className="mt-3 text-xs text-ink-muted leading-relaxed">{TRAVELER_SELF_CANCEL_DELIVERY_NOTE}</p>
              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap">
                <button
                  type="button"
                  onClick={closeCancelConfirm}
                  className="tv-btn-secondary w-full sm:w-auto"
                >
                  {travelerSelfCancelIsUnpaidCheckout(cancelConfirm) ? 'Keep checkout' : 'Keep booking'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCancelBooking(cancelConfirm)}
                  disabled={cancellingId !== null}
                  className="tv-btn-primary w-full sm:w-auto bg-red-700 hover:bg-red-800"
                >
                  {cancellingId === cancelConfirm.id
                    ? 'Cancelling…'
                    : travelerSelfCancelIsUnpaidCheckout(cancelConfirm)
                      ? TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA
                      : 'Confirm cancellation'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {user ? (
        <TravelerReviewComposeDialog
          open={reviewTarget !== null}
          target={reviewTarget}
          userId={user.id}
          userMetadata={(user.user_metadata as Record<string, unknown> | null) ?? null}
          profileDisplayName={
            reviewProfileDisplayName ||
            (typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : null) ||
            (typeof user.user_metadata?.display_name === 'string'
              ? user.user_metadata.display_name
              : null)
          }
          onClose={() => setReviewTarget(null)}
          onSubmitted={(listingId) => {
            setReviewedListingIds((prev) => {
              const next = new Set(prev);
              next.add(listingId);
              return next;
            });
          }}
        />
      ) : null}
    </div>
  );
}
