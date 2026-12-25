/**
 * Dedicated traveler booking page. Loads only the signed-in traveler's booking.
 * URL parameters cannot invent ownership or payment success.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  Copy,
  LogIn,
  MapPin,
  MessageSquare,
  Printer,
  Star,
} from 'lucide-react';
import TravelerReviewComposeDialog, {
  type TravelerReviewTarget,
} from '../components/TravelerReviewComposeDialog';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import NoticeCallout from '../components/NoticeCallout';
import StatusChip, { toneForPaymentLabel } from '../components/StatusChip';
import StayRequestActions from '../components/StayRequestActions';
import SupplierCancelResolutionPanel from '../components/SupplierCancelResolutionPanel';
import BookingSupportCasePanel from '../components/BookingSupportCasePanel';
import BookingMessageThread from '../components/BookingMessageThread';
import SavedStayPrice from '../components/booking/SavedStayPrice';
import RentalCollectionMap from '../components/supplier/listing-creation/RentalCollectionMap';
import { SkeletonConsumerPage } from '../components/ui/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { USER_ERROR, userFacingError } from '../lib/userFacingError';
import { travelerLoginHref } from '../lib/travelerAuthLinks';
import { navigateBackOrFallback } from '../lib/appRouting';
import {
  readTravelerBookingIdFromPath,
  travelerBookingMapsHref,
} from '../lib/traveler-booking-route';
import {
  cancelBookingAsCustomer,
  executeBookingRefund,
  fetchMyBookingById,
  resumePendingBookingCheckout,
  updateGuestBookingSpecialRequests,
  type BookingWithPaymentRow,
} from '../data/supabase-bookings';
import {
  fetchListingOpsByIds,
  fetchListingSupplierMetaForParty,
  pgTimeToHm,
  type ListingOpsMeta,
} from '../data/supabase-listings';
import { fetchSupplierPublicLegal } from '../data/supabase-supplier-profile';
import { fetchConsumerProfileRow } from '../data/supabase-consumer-profile';
import {
  fetchCancellationRequestsForBookings,
  messagingComposeBlock,
  notifyCancellationResolved,
  respondToCancellationRequest,
  type CancellationRequestRow,
} from '../data/supabase-booking-ops';
import {
  fetchSupportCasesForBookings,
  type BookingSupportCaseRow,
} from '../data/supabase-support-cases';
import { decrementAvailabilityBooked } from '../data/supabase-availability';
import { formatMoney } from '../lib/money';
import { travelerBookingMoneyBreakdown } from '../lib/traveler-booking-money';
import {
  bookingPaymentWasCollected,
  customerPaymentStatusLabel,
  customerRefundAmountLabel,
  customerRefundExplanation,
  customerRefundPhase,
  customerRefundStatusTitle,
  travelerPaymentLabel,
  REFUND_DELAYED_COPY,
} from '../lib/payment-states';
import { formatBookingParticipantsLabel } from '../lib/participant-mix';
import { formatBookingDateDisplay } from '../lib/booking-flow';
import { bookingLifecycleLabel } from '../lib/status-language';
import {
  customerFacingCancellationReason,
  travelerSelfCancelAvailable,
  travelerSelfCancelBlock,
  travelerSelfCancelDeadlineMs,
  travelerSelfCancelError,
  travelerSelfCancelIsUnpaidCheckout,
  travelerSelfCancelRefundChoice,
  travelerSelfCancelStartHm,
  travelerSelfCancelUnavailableMessage,
} from '../lib/cancellation-policy';
import { resolveStayCancelPolicyFromSnapshot } from '../lib/stay-cancellation-preset';
import { resolveDepartureTimezone } from '../lib/tour-departure-cutoff';
import { openHostCancelRequestVisible } from '../lib/host-cancel-request-visibility';
import {
  bookingIsRental,
  bookingIsStayNight,
  bookingProductNoun,
  listingPickupCopyIncomplete,
  resolvePartnerPickupCopy,
} from '../lib/pickup-completeness';
import { parseRentalPurchaseSnapshot } from '../lib/rental-booking-domain';
import { formatRentalQuantityLabel, rentalReturnPoint } from '../lib/rental-presentation';
import { rentalBookingSimpleStatusLabel } from '../lib/rental-booking-status';
import { isRentalCategoryId } from '../types/rental';
import { travelerPickupPresentation } from '../lib/traveler-pickup-presentation';
import {
  displayBookingContactPhoneFromPurchase,
  displayCancellationPolicyFromPurchase,
  displayCheckInAddressFromPurchase,
  displayDepartureTimezoneFromPurchase,
  displayDurationFromPurchase,
  displayExcludesFromPurchase,
  displayFulfillmentFromPurchase,
  displayIncludesFromPurchase,
  displayListingTitleFromPurchase,
  displayOptionLabelFromPurchase,
  displayStayCheckInTimeFromPurchase,
  displayStayCheckOutTimeFromPurchase,
  displayStayHouseRulesFromPurchase,
  displayStartTimeFromPurchase,
  formatTravelerDepartureClock,
  type PurchaseSnapshot,
} from '../lib/purchase-snapshot';
import { optionLogisticsLines, readOptionLogistics } from '../lib/option-logistics';
import { readStayBookingPrice } from '../lib/stay-price';
import { TRAVERION_STANDARD_CANCELLATION_POLICY } from '../types/listingExtras';
import { formatBookingContactForDisplay } from '../lib/listing-booking-contact-phone';
import { guestFacingBookingNotes } from '../lib/booking-notes';
import {
  bookingMatchesTripView,
  travelerBookingNeedsPayNow,
  travelerTripIsLive,
  travelerTripReferenceLabel,
  tripAllowsBrowseLiveListing,
  tripAllowsLeaveReview,
} from '../lib/trip-views';
import { bookingCalendarEligible, downloadBookingIcs } from '../lib/booking-calendar';
import { travelerPublicBookingReference } from '../lib/public-booking-reference';
import { bookingEligibleForReview } from '../lib/review-eligibility';
import { displayReviewGuestName } from '../lib/review-public-identity';
import { stayRangeFromBooking, nightsOccupiedByStay } from '../lib/stayOccupancy';
import { stayPaidAdjacentNightCount } from '../lib/booking-confirmation-copy';
import { isStayRequestAwaitingHost } from '../lib/stay-request-approval';
import {
  TRAVELER_ACCEPT_CANCEL_SUCCESS,
  TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS,
  TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE,
  TRAVELER_DECLINE_CANCEL_SUCCESS,
  TRAVELER_HOLD_EXPIRED_PAY_NOW_NOTE,
  TRAVELER_PICKUP_PENDING_UI_NOTE,
  TRAVELER_SELF_CANCEL_CTA,
  TRAVELER_SELF_CANCEL_DELIVERY_NOTE,
  TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY,
  TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND,
  TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE,
} from '../lib/booking-confirmation-copy';
import { travelerPayNowCtaLabel } from '../lib/traveler-env-presentation';

const AUTH_RETURN_KEY = 'tv-booking-auth-return';

type Props = {
  bookingId: string | null;
  onNavigate: (page: string) => void;
  onTourSelect?: (tour: { id: string; listingExtras?: { inventoryFamily?: 'tour' | 'stay' } }) => void;
};

function extractPlaceOfStay(notes: string | null | undefined): string {
  const text = (notes ?? '').trim();
  if (!text) return '';
  const line = text
    .split(/\n+/)
    .map((l) => l.trim())
    .find((l) => /^place of stay:/i.test(l));
  return line ? line.replace(/^place of stay:/i, '').trim() : '';
}

function mergePlaceOfStayIntoNotes(notes: string | null | undefined, place: string): string {
  const raw = (notes ?? '').trim();
  const kept = raw
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .filter((l) => !/^place of stay:/i.test(l));
  const normalized = place.trim();
  if (normalized) kept.unshift(`Place of stay: ${normalized}`);
  return kept.join('\n');
}

function snapshotCoords(snapshot: unknown): { lat: number | null; lng: number | null } {
  if (!snapshot || typeof snapshot !== 'object') return { lat: null, lng: null };
  const snap = snapshot as { travelerPickupLat?: unknown; travelerPickupLng?: unknown };
  const lat = typeof snap.travelerPickupLat === 'number' ? snap.travelerPickupLat : null;
  const lng = typeof snap.travelerPickupLng === 'number' ? snap.travelerPickupLng : null;
  return { lat, lng };
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children == null || children === '') return null;
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">{label}</dt>
      <dd className="mt-1 text-sm font-semibold leading-snug text-ink break-words [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

function pickupStateLabel(kind: string): string | null {
  if (kind === 'verified_pickup') return 'Confirmed pickup';
  if (kind === 'meeting_point') return 'Meeting point confirmed';
  if (kind === 'place_of_stay') return 'Unverified pickup';
  if (kind === 'deferred') return 'Pickup pending';
  if (kind === 'unconfirmed') return 'Pickup unconfirmed';
  return null;
}

export default function TravelerBookingDetailPage({ bookingId, onNavigate, onTourSelect }: Props) {
  const { user, loading: authLoading } = useAuth();
  const resolvedId = useMemo(() => {
    if (typeof window === 'undefined') return bookingId;
    return readTravelerBookingIdFromPath(window.location.pathname) || bookingId;
  }, [bookingId]);

  const [booking, setBooking] = useState<BookingWithPaymentRow | null>(null);
  const [ops, setOps] = useState<ListingOpsMeta | null>(null);
  const [operatorName, setOperatorName] = useState('');
  const [operatorLogo, setOperatorLogo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<{ title: string; body: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [stayDraft, setStayDraft] = useState('');
  const [staySaving, setStaySaving] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [openCancel, setOpenCancel] = useState<CancellationRequestRow | null>(null);
  const [responding, setResponding] = useState(false);
  const [supportCases, setSupportCases] = useState<BookingSupportCaseRow[]>([]);
  const [reviewTarget, setReviewTarget] = useState<TravelerReviewTarget | null>(null);
  const [reviewProfileDisplayName, setReviewProfileDisplayName] = useState<string | null>(null);
  const [myReview, setMyReview] = useState<{
    rating: number;
    comment: string;
    guest_name: string;
    is_anonymous: boolean;
  } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const cancelSheetRef = useRef<HTMLDivElement>(null);
  const closeCancelConfirm = useCallback(() => setCancelConfirm(false), []);
  useDialogFocus(cancelConfirm, cancelSheetRef, closeCancelConfirm);

  const load = useCallback(async () => {
    if (!resolvedId || !isSupabaseConfigured() || !user?.id) {
      setLoading(false);
      setBooking(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setMissing(false);
    try {
      const row = await fetchMyBookingById(resolvedId);
      if (!row) {
        setBooking(null);
        setMissing(true);
        return;
      }
      setBooking(row);
      setStayDraft(extractPlaceOfStay(row.special_requests));
      if (row.listing_id) {
        try {
          const map = await fetchListingOpsByIds([row.listing_id]);
          const meta = map[row.listing_id] ?? null;
          setOps(meta);
          let supplierId = meta?.supplier_id ?? null;
          if (!supplierId) {
            const party = await fetchListingSupplierMetaForParty(row.listing_id);
            supplierId = party.supplier_id;
          }
          if (supplierId) {
            const legal = await fetchSupplierPublicLegal(supplierId);
            setOperatorName(legal?.display_name?.trim() || legal?.company_legal_name?.trim() || '');
            setOperatorLogo(legal?.business_logo_url?.trim() || null);
          } else {
            setOperatorName('');
            setOperatorLogo(null);
          }
        } catch {
          setOps(null);
        }
      }
      try {
        const reqs = await fetchCancellationRequestsForBookings([row.id]);
        const open = reqs.find((r) => r.status === 'requested') ?? null;
        setOpenCancel(
          open &&
            openHostCancelRequestVisible({
              bookingStatus: row.status,
              requestStatus: open.status,
            })
            ? open
            : null
        );
      } catch {
        setOpenCancel(null);
      }
      try {
        const cases = await fetchSupportCasesForBookings([row.id]);
        setSupportCases(cases[row.id] ?? []);
      } catch {
        setSupportCases([]);
      }
      if (supabase && user.id) {
        const { data } = await supabase
          .from('reviews')
          .select('listing_id, rating, comment, guest_name, is_anonymous')
          .eq('user_id', user.id)
          .eq('listing_id', row.listing_id)
          .maybeSingle();
        if (data) {
          setMyReview({
            rating: Number(data.rating) || 0,
            comment: String(data.comment ?? '').trim(),
            guest_name: String(data.guest_name ?? '').trim(),
            is_anonymous: Boolean(data.is_anonymous),
          });
        } else {
          setMyReview(null);
        }
      }
    } catch (e) {
      setLoadError(userFacingError(e, USER_ERROR.booking));
    } finally {
      setLoading(false);
    }
  }, [resolvedId, user?.id]);

  useEffect(() => {
    if (authLoading) return;
    void load();
  }, [authLoading, load]);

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

  useEffect(() => {
    if (typeof window === 'undefined' || loading || !booking) return;
    const hash = window.location.hash.replace('#', '');
    if (!hash) return;
    window.requestAnimationFrame(() => {
      document.getElementById(`booking-${hash}`)?.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  }, [loading, booking]);

  const goBack = () => {
    navigateBackOrFallback(() => {
      window.history.pushState({}, '', '/bookings');
      onNavigate('bookings');
    });
  };

  const goLogin = () => {
    if (resolvedId) {
      try {
        sessionStorage.setItem(AUTH_RETURN_KEY, resolvedId);
      } catch {
        /* ignore */
      }
    }
    window.history.pushState({}, '', travelerLoginHref('bookings'));
    onNavigate('auth');
  };

  if (!isSupabaseConfigured()) {
    return (
      <div className="tv-booking-detail tv-page bg-paper">
        <div className="tv-shell px-4 py-16">
          <EmptyState title="Booking unavailable" body="Bookings are not available in this environment." />
        </div>
      </div>
    );
  }

  if (authLoading || (user?.id && loading)) {
    return <SkeletonConsumerPage titleWidth="w-40" />;
  }

  if (!user?.id) {
    return (
      <div className="tv-booking-detail tv-page bg-paper">
        <div className="tv-shell mx-auto max-w-lg px-4 py-16">
          <EmptyState
            icon={LogIn}
            title="Log in to open this booking"
            body="Booking details are available only to the traveler who owns the reservation."
            action={
              <button type="button" className="tv-btn-primary" onClick={goLogin}>
                Log in
              </button>
            }
          />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="tv-booking-detail tv-page bg-paper">
        <div className="tv-shell mx-auto max-w-lg px-4 py-16">
          <ErrorState
            title="Booking unavailable"
            body={loadError}
            retry={{ onClick: () => void load() }}
          />
        </div>
      </div>
    );
  }

  if (!resolvedId || missing || !booking) {
    return (
      <div className="tv-booking-detail tv-page bg-paper">
        <div className="tv-shell mx-auto max-w-lg px-4 py-16">
          <EmptyState
            title="This booking is not available for your account"
            body="Open My bookings to see the reservations on this account."
            action={
              <button type="button" className="tv-btn-primary" onClick={() => onNavigate('bookings')}>
                Back to My bookings
              </button>
            }
          />
        </div>
      </div>
    );
  }

  const b = booking;
  const isStay = bookingIsStayNight(b);
  const isRental = bookingIsRental(b);
  const tripView = bookingMatchesTripView(b, 'cancelled')
    ? 'cancelled'
    : bookingMatchesTripView(b, 'past')
      ? 'past'
      : 'upcoming';
  const liveTrip = travelerTripIsLive(b);
  const title = displayListingTitleFromPurchase(b.purchase_snapshot, ops?.title, bookingProductNoun(b));
  const option = displayOptionLabelFromPurchase(b.purchase_snapshot, null);
  const destination = (ops?.city || ops?.destination || '').trim();
  const thumb = ops?.image ?? null;
  const rentalSnap = isRental ? parseRentalPurchaseSnapshot(b.purchase_snapshot) : null;
  const rentalReturn = rentalSnap ? rentalReturnPoint(rentalSnap) : null;
  // Phase 1716: host Pickup Planner saves override notes — same precedence as partner UI.
  const pickupCopy = resolvePartnerPickupCopy({
    purchaseSnapshot: b.purchase_snapshot,
    bookingOptionId: b.booking_option_id,
    specialRequests: b.special_requests,
    listingMeetingPoint: ops?.meeting_point,
    listingPickupInstructions: ops?.pickup_instructions,
  });
  const pickupView = travelerPickupPresentation({
    purchaseSnapshot: b.purchase_snapshot,
    specialRequests: b.special_requests,
    meetingPoint: pickupCopy.meetingPoint,
  });
  const logistics = readOptionLogistics(b.purchase_snapshot);
  const logisticsLines = optionLogisticsLines({
    ...logistics,
    fulfillment: displayFulfillmentFromPurchase(b.purchase_snapshot),
  });
  const hidesExactPickup = logistics?.pickupTiming === 'before_start';
  const pickupMissing =
    liveTrip &&
    tripView === 'upcoming' &&
    !isStay &&
    !isRental &&
    listingPickupCopyIncomplete(pickupCopy.meetingPoint || null, pickupCopy.pickupInstructions || null) &&
    !b.pickup_time;
  const duration = displayDurationFromPurchase(b.purchase_snapshot, null);
  const includes = displayIncludesFromPurchase(b.purchase_snapshot);
  const excludes = displayExcludesFromPurchase(b.purchase_snapshot);
  const cancelPolicy = displayCancellationPolicyFromPurchase(
    b.purchase_snapshot,
    TRAVERION_STANDARD_CANCELLATION_POLICY
  );
  const guestNotes = guestFacingBookingNotes(b.special_requests)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^place of stay\s*:/i.test(line) && !/^guest phone\s*:/i.test(line))
    .join('\n\n');
  const ref =
    travelerPublicBookingReference(b.public_reference) ?? travelerTripReferenceLabel(b.booking_number);
  const lifecycle = isRental
    ? rentalBookingSimpleStatusLabel(b)
    : bookingLifecycleLabel(
        b.status,
        b.payment_status,
        { hold_expires_at: b.hold_expires_at, created_at: b.created_at },
        { approval_status: b.approval_status, approval_expires_at: b.approval_expires_at }
      );
  const payLabel = travelerPaymentLabel(b);
  const money = travelerBookingMoneyBreakdown(b);
  const startHm = displayStartTimeFromPurchase(
    b.purchase_snapshot,
    b.start_time ? pgTimeToHm(b.start_time) : null
  );
  const clock = formatTravelerDepartureClock(
    startHm,
    displayDepartureTimezoneFromPurchase(b.purchase_snapshot)
  );
  const dateLine = (() => {
    if (rentalSnap?.pickupAt && rentalSnap.returnAt) {
      const pick = new Date(rentalSnap.pickupAt);
      const ret = new Date(rentalSnap.returnAt);
      if (!Number.isNaN(pick.getTime()) && !Number.isNaN(ret.getTime())) {
        const fmt = (d: Date) => d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        return `${fmt(pick)} → ${fmt(ret)}`;
      }
    }
    if (isStay) {
      const stay = stayRangeFromBooking(b);
      if (stay) return `${formatBookingDateDisplay(stay.checkIn)} → ${formatBookingDateDisplay(stay.checkOut)}`;
    }
    return b.booking_date ? formatBookingDateDisplay(b.booking_date) : 'Date to be confirmed';
  })();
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
  const participants = isRental
    ? (() => {
        if (!rentalSnap) return formatBookingParticipantsLabel(b);
        const rawCat = (b.purchase_snapshot as { rentalCategory?: unknown } | null)?.rentalCategory;
        const cat = typeof rawCat === 'string' && isRentalCategoryId(rawCat) ? rawCat : null;
        return formatRentalQuantityLabel(rentalSnap.quantity, cat);
      })()
    : `${formatBookingParticipantsLabel(b)}${stayNightsSuffix}`;
  const voucherAvailable = bookingPaymentWasCollected(b.payment_status);
  const calendarAvailable = tripView === 'upcoming' && bookingCalendarEligible(b);
  const coords = snapshotCoords(b.purchase_snapshot);
  const mapsHref =
    pickupView.kind === 'verified_pickup' || pickupView.kind === 'meeting_point'
      ? travelerBookingMapsHref({
          query: pickupView.directionsQuery,
          lat: pickupView.kind === 'verified_pickup' ? coords.lat : rentalSnap?.pickupLat,
          lng: pickupView.kind === 'verified_pickup' ? coords.lng : rentalSnap?.pickupLng,
        })
      : isRental && rentalSnap?.pickupAddress
        ? travelerBookingMapsHref({
            query: rentalSnap.pickupAddress,
            lat: rentalSnap.pickupLat,
            lng: rentalSnap.pickupLng,
          })
        : null;
  const canUpdateStay =
    tripView === 'upcoming' &&
    liveTrip &&
    !isStay &&
    !isRental &&
    displayFulfillmentFromPurchase(b.purchase_snapshot) === 'pickup' &&
    pickupView.kind !== 'verified_pickup';
  const contactPhone = displayBookingContactPhoneFromPurchase(b.purchase_snapshot, b.payment_status);
  const cancelStartHm = (() => {
    if (rentalSnap?.pickupAt) {
      const d = new Date(rentalSnap.pickupAt);
      if (!Number.isNaN(d.getTime())) {
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }
    }
    const purchasedStart = displayStartTimeFromPurchase(b.purchase_snapshot, null);
    const liveStart = b.start_time ? pgTimeToHm(b.start_time) ?? null : null;
    const cancelRef =
      b.purchase_snapshot && typeof b.purchase_snapshot === 'object' && 'cancelReferenceStartHm' in b.purchase_snapshot
        ? String((b.purchase_snapshot as PurchaseSnapshot).cancelReferenceStartHm ?? '').trim()
        : '';
    return travelerSelfCancelStartHm({
      isStay,
      checkInHm: displayStayCheckInTimeFromPurchase(b.purchase_snapshot, null),
      startTimeHm: purchasedStart || liveStart,
      cancelReferenceStartHm: cancelRef || null,
    });
  })();
  const cancelPolicySnap = resolveStayCancelPolicyFromSnapshot(b.purchase_snapshot);
  const cancelTz = displayDepartureTimezoneFromPurchase(b.purchase_snapshot);
  const selfCancelAvailable = travelerSelfCancelAvailable({
    bookingDate: b.booking_date,
    startTimeHm: cancelStartHm,
    departureTimezone: cancelTz,
    paymentStatus: b.payment_status,
    freeCancelHours: cancelPolicySnap.freeCancelHours,
  });
  const canReview =
    tripView === 'past' && tripAllowsLeaveReview(ops) && bookingEligibleForReview(b);
  const canBrowse = tripAllowsBrowseLiveListing(ops);
  const showPickupSection = !isStay && pickupView.kind !== 'none';
  const prepVisible = tripView === 'upcoming';

  const openVoucher = () => {
    window.history.pushState({}, '', `/booking-voucher?booking=${encodeURIComponent(b.id)}`);
    onNavigate('booking-voucher');
  };

  const addCalendar = () => {
    downloadBookingIcs({
      id: b.id,
      status: b.status,
      payment_status: b.payment_status,
      booking_date: b.booking_date,
      start_time: b.start_time,
      special_requests: b.special_requests,
      purchase_snapshot: b.purchase_snapshot,
      public_reference: b.public_reference,
      title,
      meetingPoint: pickupCopy.meetingPoint,
    });
  };

  const handleSaveStay = async () => {
    setActionError(null);
    const place = stayDraft.trim();
    const nextNotes = mergePlaceOfStayIntoNotes(b.special_requests, place);
    if (nextNotes.trim() === (b.special_requests ?? '').trim()) return;
    setStaySaving(true);
    setActionSuccess(null);
    const res = await updateGuestBookingSpecialRequests(b.id, nextNotes);
    setStaySaving(false);
    // Phase 1859 / 1794: success:true may still carry a soft secondary warning (thread/email).
    if (res.success) {
      await load();
      if (res.error) {
        setActionSuccess({ title: 'Place of stay saved', body: res.error });
      }
    } else {
      setActionError(userFacingError(res.error, 'Could not save place of stay.'));
    }
  };

  const handlePayNow = async () => {
    setActionError(null);
    setPaying(true);
    // Phase 1773: pass a lead name when the unpaid hold never captured guest_name.
    const fromMeta =
      typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '';
    const fromEmail = (user.email ?? '').split('@')[0]?.trim() ?? '';
    const customerName = (b.guest_name ?? '').trim() || fromMeta || fromEmail || undefined;
    const res = await resumePendingBookingCheckout({ bookingId: b.id, customerName });
    setPaying(false);
    if (!res.success || !res.checkoutUrl) {
      setActionError(userFacingError(res.error, USER_ERROR.checkout));
      return;
    }
    window.location.assign(res.checkoutUrl);
  };

  const handleCancelBooking = async () => {
    setCancelling(true);
    setActionError(null);
    const closed = travelerSelfCancelBlock(b);
    if (closed !== 'none') {
      setCancelling(false);
      setCancelConfirm(false);
      setActionError(travelerSelfCancelError(closed));
      return;
    }
    const refundChoice = travelerSelfCancelRefundChoice({
      bookingDate: b.booking_date,
      startTimeHm: cancelStartHm,
      departureTimezone: cancelTz,
      paymentStatus: b.payment_status,
      freeCancelHours: cancelPolicySnap.freeCancelHours,
    });
    const unpaid = travelerSelfCancelIsUnpaidCheckout(b);
    const res = await cancelBookingAsCustomer(b.id, refundChoice);
    setCancelling(false);
    setCancelConfirm(false);
    if (res.success) {
      if (b.booking_date) await decrementAvailabilityBooked(b.listing_id, b.booking_date, b.guests ?? 1);
      // Phase 1726: toast follows server refund_choice (SQL may coerce near cutoff).
      const serverChoice = res.refundChoice ?? refundChoice;
      const serverUnpaid = res.unpaidCheckout ?? unpaid;
      const refundAmount = customerRefundAmountLabel(b);
      const dueBody = refundAmount
        ? `Your booking has been cancelled. A refund of ${refundAmount} is due.`
        : TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE;
      let baseBody = serverUnpaid
        ? TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS
        : serverChoice === 'full_refund'
          ? dueBody
          : TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND;
      if (!serverUnpaid && serverChoice === 'full_refund' && res.refundExecution?.success) {
        baseBody = refundAmount
          ? `Your booking has been cancelled. Your refund of ${refundAmount} is being processed by Traverion.`
          : 'Your booking has been cancelled. Your refund is being processed by Traverion.';
      } else if (!serverUnpaid && serverChoice === 'full_refund' && res.refundExecution && !res.refundExecution.success) {
        baseBody = `${dueBody} ${REFUND_DELAYED_COPY}`;
      }
      setActionSuccess({
        title: serverUnpaid ? 'Checkout cancelled' : 'Booking cancelled',
        body: res.notifyWarning ? `${baseBody}\n\n${res.notifyWarning}` : baseBody,
      });
      await load();
    } else {
      setActionError(userFacingError(res.error, 'Could not cancel this booking. Try again.'));
    }
  };

  const handleRespondCancellation = async (accept: boolean) => {
    if (!openCancel) return;
    setResponding(true);
    setActionError(null);
    const res = await respondToCancellationRequest(openCancel.id, accept, { bookingId: b.id });
    setResponding(false);
    if (!res.ok) {
      setActionError(userFacingError(res.error, 'Could not update this cancellation request.'));
      return;
    }
    // Phase 1707: fire resolves even when unpublished listing hid supplier_id from RLS.
    // Phase 1797: always notify — blank guest_email / missing ops still resolve via 1788/1729.
    const notify = await notifyCancellationResolved({
      accepted: accept,
      customerEmail: b.guest_email,
      customerName: b.guest_name,
      listingTitle: title,
      bookingId: b.id,
      bookingNumber: typeof b.booking_number === 'number' ? b.booking_number : undefined,
      bookingDate: b.booking_date,
      supplierId: ops?.supplier_id ?? null,
      listingId: b.listing_id,
      guests: b.guests,
      // Phase 1721: unique key per cancellation_requests row (re-request after decline).
      requestId: openCancel.id,
    });
    const soft = !notify.sent && !notify.skipped ? notify.error : null;
    setActionSuccess({
      title: accept ? 'Cancellation accepted' : 'Cancellation declined',
      body: soft
        ? `${accept ? TRAVELER_ACCEPT_CANCEL_SUCCESS : TRAVELER_DECLINE_CANCEL_SUCCESS}\n\n${soft}`
        : accept
          ? TRAVELER_ACCEPT_CANCEL_SUCCESS
          : TRAVELER_DECLINE_CANCEL_SUCCESS,
    });
    await load();
  };

  const messageBlock = messagingComposeBlock({
    status: b.status,
    payment_status: b.payment_status,
    openCancellation: Boolean(openCancel),
  });

  return (
    <div className="tv-booking-detail tv-page bg-paper" data-trip-lifecycle={tripView}>
      <div className="tv-booking-detail__hero">
        {thumb ? (
          <img src={thumb} alt="" className="tv-booking-detail__photo" />
        ) : (
          <div className="tv-booking-detail__photo tv-booking-detail__photo--empty" aria-hidden />
        )}
        <div className="tv-booking-detail__hero-shade" />
        <div className="tv-shell tv-booking-detail__hero-inner">
          <button type="button" className="tv-booking-detail__back" onClick={goBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back to My bookings
          </button>
          <div className="tv-booking-detail__status-row">
            <p className={`tv-booking-detail__status tv-booking-detail__status--${tripView}`}>{lifecycle}</p>
            {tripView === 'past' ? <p className="tv-booking-detail__status tv-booking-detail__status--past">Past</p> : null}
            {payLabel !== lifecycle ? (
              <p className="tv-booking-detail__status tv-booking-detail__status--pay">
                {customerPaymentStatusLabel(payLabel)}
              </p>
            ) : null}
          </div>
          <h1 className="tv-booking-detail__title">{title}</h1>
          {operatorName ? <p className="tv-booking-detail__operator">Operated by {operatorName}</p> : null}
          {destination ? <p className="tv-booking-detail__destination">{destination}</p> : null}
          <p className="tv-booking-detail__when">
            {dateLine}
            {clock ? ` · ${clock}` : ''}
          </p>
          <p className="tv-booking-detail__party">{participants}</p>
          {ref ? (
            <div className="tv-booking-detail__ref">
              {/* Phase 1677: Copy/Print parity with booking confirmation. */}
              <span className="font-mono">{ref}</span>
              <button
                type="button"
                className="tv-booking-detail__copy"
                aria-label="Copy booking reference"
                onClick={() => {
                  void navigator.clipboard?.writeText(ref).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  });
                }}
              >
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="tv-shell tv-booking-detail__body">
        {actionError ? (
          <NoticeCallout title="Could not complete that action" tone="danger">
            <p>{actionError}</p>
          </NoticeCallout>
        ) : null}
        {actionSuccess ? (
          <NoticeCallout title={actionSuccess.title} tone="warn">
            <p>{actionSuccess.body}</p>
          </NoticeCallout>
        ) : null}

        {tripView === 'cancelled' ? (
          <section className="tv-booking-detail__banner tv-booking-detail__banner--cancel">
            <h2>This reservation is cancelled</h2>
            {b.cancelled_at ? (
              <p>Cancelled on {new Date(b.cancelled_at).toLocaleString()}</p>
            ) : null}
            {customerRefundPhase(b) !== 'none' ? (
              <>
                <p>Refund status: {customerRefundStatusTitle(customerRefundPhase(b))}</p>
                {customerRefundAmountLabel(b) ? <p>Refund amount: {customerRefundAmountLabel(b)}</p> : null}
                <p>{customerRefundExplanation(b)}</p>
              </>
            ) : null}
          </section>
        ) : null}

        {tripView === 'past' ? (
          <section className="tv-booking-detail__banner">
            <h2>This experience has ended</h2>
            <p>The details below are the reservation you booked.</p>
          </section>
        ) : null}

        {isStayRequestAwaitingHost(b) ? (
          <StayRequestActions role="traveler" booking={{ ...b, listingTitle: title }} onDone={() => void load()} />
        ) : null}
        {tripView === 'upcoming' ? (
          <SupplierCancelResolutionPanel
            booking={b}
            listingExtras={ops?.listing_extras}
            onContactOperator={() =>
              document.getElementById('booking-messages')?.scrollIntoView({ behavior: 'smooth' })
            }
            onContactSupport={() => onNavigate('contact')}
            onResolved={(opts) => {
              void load().then(() => {
                if (opts?.newBookingId) {
                  window.history.replaceState({}, '', `/bookings/${opts.newBookingId}`);
                  window.location.reload();
                }
              });
            }}
          />
        ) : null}

        {openCancel && tripView === 'upcoming' ? (
          <NoticeCallout
            title="The host requested cancellation"
            tone="danger"
            action={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="tv-btn-primary bg-red-700 hover:bg-red-800"
                  disabled={responding}
                  onClick={() => void handleRespondCancellation(true)}
                >
                  {responding ? 'Saving…' : 'Accept cancellation'}
                </button>
                <button
                  type="button"
                  className="tv-btn-secondary"
                  disabled={responding}
                  onClick={() => void handleRespondCancellation(false)}
                >
                  Keep booking
                </button>
              </div>
            }
          >
            <p>Reason: {customerFacingCancellationReason(openCancel.reason_code)}</p>
            <p className="mt-1">
              {TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY}
              {openCancel.expires_at
                ? ` (request noted until ${new Date(openCancel.expires_at).toLocaleString()}).`
                : '.'}{' '}
              {TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE}
            </p>
          </NoticeCallout>
        ) : null}

        {showPickupSection ? (
          <section
            id="booking-pickup"
            className="tv-booking-detail__card tv-booking-detail__pickup"
            data-pickup-kind={pickupView.kind}
          >
            <div className="tv-booking-detail__pickup-head">
              <p className="tv-eyebrow">Pickup and meeting</p>
              {pickupStateLabel(pickupView.kind) ? (
                <span className={`tv-booking-detail__pickup-state tv-booking-detail__pickup-state--${pickupView.kind}`}>
                  {pickupStateLabel(pickupView.kind)}
                </span>
              ) : null}
            </div>
            <h2>{pickupView.heading}</h2>
            <p className="tv-booking-detail__pickup-value">{pickupView.value || 'Details are not published yet.'}</p>
            {pickupView.detail && (prepVisible || pickupView.kind === 'place_of_stay' || pickupView.kind === 'verified_pickup') ? (
              <p className="text-sm text-ink-muted">{pickupView.detail}</p>
            ) : null}
            {prepVisible && pickupMissing ? (
              <NoticeCallout title="Pickup details pending" tone="warn">
                {TRAVELER_PICKUP_PENDING_UI_NOTE}
              </NoticeCallout>
            ) : null}
            <dl className="tv-booking-detail__facts">
              {clock ? <Fact label="Departure">{`${dateLine} · ${clock}`}</Fact> : <Fact label="Date">{dateLine}</Fact>}
              {pickupView.kind !== 'meeting_point' && b.pickup_time && !hidesExactPickup ? (
                <Fact label="Confirmed pickup time">{pgTimeToHm(b.pickup_time)}</Fact>
              ) : null}
              {pickupView.kind !== 'meeting_point' && logistics?.pickupWindowMinutes ? (
                <Fact label="Pickup window">{`Up to ${logistics.pickupWindowMinutes} minutes before departure`}</Fact>
              ) : null}
              {prepVisible &&
              pickupView.kind !== 'meeting_point' &&
              logistics?.pickupTimeConfirmation === 'day_before' &&
              !b.pickup_time ? (
                <Fact label="Pickup time">The exact pickup time is confirmed the day before the activity.</Fact>
              ) : null}
              {prepVisible &&
              pickupView.kind !== 'meeting_point' &&
              logistics?.pickupTimeConfirmation === 'at_booking' &&
              !b.pickup_time ? (
                <Fact label="Pickup time">The exact pickup time is confirmed when the booking is confirmed.</Fact>
              ) : null}
              {pickupCopy.pickupInstructions ? (
                <Fact label="Operator instructions">{pickupCopy.pickupInstructions}</Fact>
              ) : null}
              {logistics?.dropoffMode === 'same' ? <Fact label="Drop-off">Same place as pickup</Fact> : null}
              {logistics?.dropoffMode === 'different' && logistics.dropoffPlace ? (
                <Fact label="Drop-off">{logistics.dropoffPlace}</Fact>
              ) : null}
            </dl>
            {mapsHref ? (
              <a href={mapsHref} target="_blank" rel="noreferrer" className="tv-btn-secondary mt-3 inline-flex">
                Open map and directions
              </a>
            ) : null}
            {isRental && typeof rentalSnap?.pickupLat === 'number' && typeof rentalSnap.pickupLng === 'number' ? (
              <div className="mt-3 max-w-md">
                <RentalCollectionMap lat={rentalSnap.pickupLat} lng={rentalSnap.pickupLng} label="Pickup location map" />
              </div>
            ) : null}
            {isRental && rentalReturn?.address ? (
              <p className="mt-2 text-sm text-ink-muted">
                Return: {rentalReturn.sameAsPickup ? `same place · ${rentalReturn.address}` : rentalReturn.address}
              </p>
            ) : null}
            {canUpdateStay ? (
              <div className="mt-4 max-w-lg">
                <label htmlFor="booking-place-of-stay" className="mb-1 block text-xs font-medium text-ink-muted">
                  Place of stay
                </label>
                <input
                  id="booking-place-of-stay"
                  type="text"
                  value={stayDraft}
                  onChange={(e) => setStayDraft(e.target.value)}
                  placeholder="Hotel name or address"
                  className="tv-input"
                />
                <p className="mt-1 text-xs text-ink-muted">
                  This stays a place of stay. It is not treated as a verified pickup address.
                </p>
                <button type="button" className="tv-btn-secondary mt-2" disabled={staySaving} onClick={() => void handleSaveStay()}>
                  {staySaving ? 'Saving…' : 'Save place of stay'}
                </button>
              </div>
            ) : null}
          </section>
        ) : null}

        {isStay ? (
          <section className="tv-booking-detail__card">
            <p className="tv-eyebrow">Stay details</p>
            <h2>Your stay</h2>
            <dl className="tv-booking-detail__facts">
              <Fact label="Stay dates">{dateLine}</Fact>
              {displayCheckInAddressFromPurchase(b.purchase_snapshot, b.payment_status) ? (
                <Fact label="Check-in address">
                  {displayCheckInAddressFromPurchase(b.purchase_snapshot, b.payment_status)}
                </Fact>
              ) : null}
              {displayStayCheckInTimeFromPurchase(b.purchase_snapshot, null) ||
              displayStayCheckOutTimeFromPurchase(b.purchase_snapshot, null) ? (
                <Fact label="House times">
                  {[
                    displayStayCheckInTimeFromPurchase(b.purchase_snapshot, null)
                      ? `Check-in from ${displayStayCheckInTimeFromPurchase(b.purchase_snapshot, null)}`
                      : null,
                    displayStayCheckOutTimeFromPurchase(b.purchase_snapshot, null)
                      ? `Check-out by ${displayStayCheckOutTimeFromPurchase(b.purchase_snapshot, null)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Fact>
              ) : null}
              {displayStayHouseRulesFromPurchase(b.purchase_snapshot) ? (
                <Fact label="House rules">{displayStayHouseRulesFromPurchase(b.purchase_snapshot)}</Fact>
              ) : null}
            </dl>
          </section>
        ) : null}

        <section className="tv-booking-detail__actions" aria-label="Booking actions">
          {voucherAvailable ? (
            <button
              type="button"
              className="tv-btn-primary tv-booking-detail__action-docked"
              onClick={openVoucher}
              aria-label="Open booking voucher"
            >
              <Printer className="h-4 w-4" aria-hidden />
              Open voucher
            </button>
          ) : null}
          <button
            type="button"
            className="tv-btn-secondary"
            onClick={() => document.getElementById('booking-messages')?.scrollIntoView({ behavior: 'smooth' })}
          >
            <MessageSquare className="h-4 w-4" aria-hidden />
            {isStay ? 'Message host' : 'Message operator'}
          </button>
          {showPickupSection ? (
            <button
              type="button"
              className="tv-btn-secondary tv-booking-detail__action-docked"
              onClick={() => document.getElementById('booking-pickup')?.scrollIntoView({ behavior: 'smooth' })}
            >
              <MapPin className="h-4 w-4" aria-hidden />
              {pickupView.kind === 'meeting_point' ? 'View meeting details' : 'View pickup details'}
            </button>
          ) : null}
          {calendarAvailable ? (
            <button type="button" className="tv-btn-secondary tv-booking-detail__action-calendar" onClick={addCalendar}>
              <CalendarPlus className="h-4 w-4" aria-hidden />
              Add to calendar
            </button>
          ) : null}
          <div className="tv-booking-detail__more">
            <button type="button" className="tv-btn-ghost" onClick={() => setMoreOpen((v) => !v)}>
              More
            </button>
            {moreOpen ? (
              <div className="tv-booking-detail__menu" role="menu">
                {calendarAvailable ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="tv-booking-detail__menu-mobile"
                    onClick={() => {
                      setMoreOpen(false);
                      addCalendar();
                    }}
                  >
                    Add to calendar
                  </button>
                ) : null}
                {canBrowse && onTourSelect ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      onTourSelect({
                        id: b.listing_id,
                        ...(isStay ? { listingExtras: { inventoryFamily: 'stay' as const } } : {}),
                      });
                    }}
                  >
                    Browse experience again
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onNavigate('contact');
                  }}
                >
                  Contact Traverion support
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onNavigate('contact');
                  }}
                >
                  Report a problem
                </button>
              </div>
            ) : null}
          </div>
        </section>

        {canReview ? (
          <section className="tv-booking-detail__card tv-trip-card__review-invite">
            {myReview && myReview.rating >= 1 ? (
              <>
                <div>
                  <p className="font-semibold text-ink">Your review</p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {myReview.rating}/5
                    {myReview.comment ? ` · ${myReview.comment}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-ink-faint">
                    {myReview.is_anonymous ? 'Posted anonymously' : `Posted as ${displayReviewGuestName(myReview)}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="tv-btn-secondary"
                  onClick={() =>
                    setReviewTarget({
                      bookingId: b.id,
                      listingId: b.listing_id,
                      listingTitle: title,
                      imageUrl: thumb,
                      mode: 'edit',
                    })
                  }
                >
                  Edit review
                </button>
              </>
            ) : (
              <>
                <div>
                  <p className="font-semibold text-ink">{isStay ? 'How was your stay?' : 'How was the experience?'}</p>
                  <p className="mt-1 text-sm text-ink-muted">Share feedback for other travelers.</p>
                </div>
                <button
                  type="button"
                  className="tv-btn-secondary"
                  onClick={() =>
                    setReviewTarget({
                      bookingId: b.id,
                      listingId: b.listing_id,
                      listingTitle: title,
                      imageUrl: thumb,
                      mode: 'write',
                    })
                  }
                >
                  <Star className="h-4 w-4" aria-hidden />
                  Write a review
                </button>
              </>
            )}
          </section>
        ) : null}

        <section className="tv-booking-detail__card">
          <p className="tv-eyebrow">Experience details</p>
          <h2>What you booked</h2>
          <dl className="tv-booking-detail__facts">
            {option ? <Fact label="Selected option">{option}</Fact> : null}
            <Fact label={isStay ? 'Guests' : isRental ? 'Quantity' : 'Participants'}>{participants}</Fact>
            {duration ? <Fact label="Duration">{duration}</Fact> : null}
            {logisticsLines
              .filter((line) => /^Transport:/i.test(line))
              .map((line) => (
                <Fact key={line} label="Transportation">
                  {line.replace(/^Transport:\s*/i, '')}
                </Fact>
              ))}
            {includes && includes.length > 0 ? (
              <Fact label="Included">
                <ul className="list-disc space-y-1 pl-4 font-medium">
                  {includes.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Fact>
            ) : null}
            {excludes && excludes.length > 0 ? (
              <Fact label="Not included">
                <ul className="list-disc space-y-1 pl-4 font-medium">
                  {excludes.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Fact>
            ) : null}
            {guestNotes ? <Fact label="Special requests">{guestNotes}</Fact> : null}
            {cancelPolicy ? <Fact label="Cancellation terms">{cancelPolicy}</Fact> : null}
          </dl>
        </section>

        <section id="booking-messages" className="tv-booking-detail__card">
          <p className="tv-eyebrow">Operator</p>
          <div className="tv-booking-detail__operator-row">
            {operatorLogo ? <img src={operatorLogo} alt="" className="tv-booking-detail__logo" /> : null}
            <div>
              <h2>{operatorName || (isStay ? 'Your host' : 'Your operator')}</h2>
              {contactPhone ? (
                <a href={`tel:${contactPhone}`} className="text-sm font-semibold text-finland">
                  {formatBookingContactForDisplay(contactPhone)}
                </a>
              ) : (
                <p className="text-sm text-ink-muted">Message the operator about this booking.</p>
              )}
            </div>
          </div>
          <div className="tv-booking-detail__thread">
            <BookingMessageThread
              bookingId={b.id}
              canCompose={messageBlock === 'none'}
              composeBlock={messageBlock === 'closed' ? 'closed' : 'unpaid'}
              viewerRole="traveler"
              listingTitle={title}
              listingId={b.listing_id}
              supplierId={ops?.supplier_id}
              customerEmail={b.guest_email}
              customerName={b.guest_name}
              bookingNumber={typeof b.booking_number === 'number' ? b.booking_number : undefined}
              bookingDate={b.booking_date}
            />
          </div>
        </section>

        <section className="tv-booking-detail__card">
          <p className="tv-eyebrow">Payment</p>
          <h2>Payment summary</h2>
          <dl className="tv-booking-detail__facts">
            <Fact label="Reservation status">{lifecycle}</Fact>
            <Fact label="Payment status">{customerPaymentStatusLabel(payLabel)}</Fact>
            {money?.showRefundBreakdown ? (
              <>
                <Fact label="Original amount paid">
                  {money.originalMajor != null ? formatMoney(money.originalMajor, b.currency) : '—'}
                </Fact>
                <Fact label="Refunded amount">{formatMoney(money.refundedMajor, b.currency)}</Fact>
                <Fact label="Remaining net amount">
                  {money.netMajor != null ? formatMoney(money.netMajor, b.currency) : '—'}
                </Fact>
              </>
            ) : (
              <Fact label="Total paid">
                {bookingPaymentWasCollected(b.payment_status) && (b.original_amount_paid ?? b.amount_paid) != null
                  ? formatMoney(Number(b.original_amount_paid ?? b.amount_paid), b.currency)
                  : 'Payment not collected'}
              </Fact>
            )}
            {b.currency ? <Fact label="Currency">{b.currency}</Fact> : null}
          </dl>
          {b.guest_breakdown && b.guest_breakdown.some((row) => typeof row.unitPrice === 'number') ? (
            <ul className="mt-3 space-y-1 text-sm text-ink">
              {b.guest_breakdown.map((row) => (
                <li key={`${row.label}-${row.quantity}`}>
                  {row.quantity} × {row.label}
                  {typeof row.unitPrice === 'number' ? ` · ${formatMoney(row.unitPrice, b.currency)}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          {isStay && readStayBookingPrice(b.purchase_snapshot) ? (
            <div className="mt-3">
              <SavedStayPrice
                snapshot={b.purchase_snapshot}
                currency={b.currency}
                amountPaid={
                  bookingPaymentWasCollected(b.payment_status) ? Number(b.original_amount_paid ?? b.amount_paid) : null
                }
              />
            </div>
          ) : null}
          {payLabel !== lifecycle ? (
            <p className="mt-3">
              <StatusChip tone={toneForPaymentLabel(payLabel)}>{customerPaymentStatusLabel(payLabel)}</StatusChip>
            </p>
          ) : null}
        </section>

        {tripView !== 'past' ? (
          <section className="tv-booking-detail__card">
            <p className="tv-eyebrow">Support</p>
            <h2>Need help with this booking?</h2>
            <BookingSupportCasePanel
              booking={b}
              cases={supportCases}
              hideContactOperator
              onContactOperator={() =>
                document.getElementById('booking-messages')?.scrollIntoView({ behavior: 'smooth' })
              }
              onContactSupport={() => onNavigate('contact')}
              onOpened={() => void load()}
            />
          </section>
        ) : null}

        <section className="tv-booking-detail__card">
          <p className="tv-eyebrow">Manage booking</p>
          <h2>Need to make a change?</h2>
          <div className="tv-booking-detail__manage">
            {canUpdateStay ? (
              <button
                type="button"
                className="tv-btn-secondary"
                onClick={() => document.getElementById('booking-pickup')?.scrollIntoView({ behavior: 'smooth' })}
              >
                Update place of stay
              </button>
            ) : null}
            {voucherAvailable ? (
              <button type="button" className="tv-btn-secondary" onClick={openVoucher}>
                Open or print voucher
              </button>
            ) : null}
            {calendarAvailable ? (
              <button type="button" className="tv-btn-secondary" onClick={addCalendar}>
                Add to calendar
              </button>
            ) : null}
            <button
              type="button"
              className="tv-btn-secondary"
              onClick={() => document.getElementById('booking-messages')?.scrollIntoView({ behavior: 'smooth' })}
            >
              {isStay ? 'Message host' : 'Message operator'}
            </button>
            <button type="button" className="tv-btn-ghost" onClick={() => onNavigate('contact')}>
              Contact Traverion support
            </button>
            <button type="button" className="tv-btn-ghost" onClick={() => onNavigate('contact')}>
              Report a problem
            </button>
            {canBrowse && onTourSelect && tripView !== 'upcoming' ? (
              <button
                type="button"
                className="tv-btn-ghost"
                onClick={() =>
                  onTourSelect({
                    id: b.listing_id,
                    ...(isStay ? { listingExtras: { inventoryFamily: 'stay' as const } } : {}),
                  })
                }
              >
                Browse experience again
              </button>
            ) : null}
          </div>
          {cancelPolicy ? <p className="mt-4 text-sm text-ink-muted">{cancelPolicy}</p> : null}
          {tripView === 'upcoming' && liveTrip && travelerBookingNeedsPayNow(b) ? (
            <div className="mt-4">
              {(payLabel === 'Checkout expired' || payLabel === 'Hold expired') && (
                <NoticeCallout title="Checkout expired" tone="warn">
                  {TRAVELER_HOLD_EXPIRED_PAY_NOW_NOTE}
                </NoticeCallout>
              )}
              <button type="button" className="tv-btn-primary mt-3" disabled={paying} onClick={() => void handlePayNow()}>
                {travelerPayNowCtaLabel(paying)}
              </button>
            </div>
          ) : null}
          {tripView === 'upcoming' &&
          liveTrip &&
          !openCancel &&
          (travelerBookingNeedsPayNow(b) || b.status === 'confirmed') ? (
            <div className="tv-booking-detail__danger">
              {selfCancelAvailable ? (
                <>
                  <p className="text-sm text-ink-muted">
                    {travelerSelfCancelIsUnpaidCheckout(b)
                      ? 'No payment taken — you can cancel this checkout hold.'
                      : 'Cancellation uses the terms saved with this booking.'}
                  </p>
                  <button
                    type="button"
                    className="tv-btn-ghost text-red-700"
                    disabled={cancelling}
                    onClick={() => setCancelConfirm(true)}
                  >
                    {travelerSelfCancelIsUnpaidCheckout(b) ? TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA : TRAVELER_SELF_CANCEL_CTA}
                  </button>
                </>
              ) : b.status === 'confirmed' && !travelerSelfCancelIsUnpaidCheckout(b) ? (
                <p className="text-sm text-ink-muted">
                  {(() => {
                    const deadline = travelerSelfCancelDeadlineMs({
                      bookingDate: b.booking_date,
                      startTimeHm: cancelStartHm,
                      departureTimezone: resolveDepartureTimezone(cancelTz),
                      freeCancelHours: cancelPolicySnap.freeCancelHours,
                    });
                    const when = deadline
                      ? new Intl.DateTimeFormat('en-GB', {
                          timeZone: resolveDepartureTimezone(cancelTz),
                          day: 'numeric',
                          month: 'long',
                          hour: '2-digit',
                          minute: '2-digit',
                          hourCycle: 'h23',
                        }).format(new Date(deadline))
                      : null;
                    if (cancelPolicySnap.freeCancelHours == null) {
                      return travelerSelfCancelUnavailableMessage({ freeCancelHours: null });
                    }
                    return when
                      ? `Self-cancellation closed at ${when} (local). Contact the operator or Traverion Support if you need help.`
                      : travelerSelfCancelUnavailableMessage({ freeCancelHours: cancelPolicySnap.freeCancelHours });
                  })()}
                </p>
              ) : null}
            </div>
          ) : null}
          {b.status === 'cancelled' && customerRefundPhase(b) === 'attention' ? (
            <button
              type="button"
              className="tv-btn-secondary mt-3"
              disabled={cancelling}
              onClick={async () => {
                setCancelling(true);
                const retry = await executeBookingRefund(b.id);
                setCancelling(false);
                if (retry.success) {
                  setActionSuccess({
                    title: 'Refund resubmitted',
                    body: 'Your refund is being processed by Traverion.',
                  });
                  void load();
                } else {
                  setActionError(userFacingError(retry.error, 'Could not resubmit this refund. Try again shortly.'));
                }
              }}
            >
              Retry refund
            </button>
          ) : null}
        </section>
      </div>

      {prepVisible && voucherAvailable ? (
        <div className="tv-booking-detail__dock">
          <button type="button" className="tv-btn-primary" onClick={openVoucher}>
            Open voucher
          </button>
          {showPickupSection ? (
            <button
              type="button"
              className="tv-btn-secondary"
              onClick={() => document.getElementById('booking-pickup')?.scrollIntoView({ behavior: 'smooth' })}
            >
              {pickupView.kind === 'meeting_point' ? 'Meeting' : 'Pickup'}
            </button>
          ) : null}
        </div>
      ) : null}

      {cancelConfirm ? (
        <div ref={cancelSheetRef} className="tv-sheet-overlay z-50">
          <button type="button" tabIndex={-1} className="absolute inset-0" aria-label="Close" onClick={closeCancelConfirm} />
          <div
            className="tv-sheet-panel relative max-w-lg motion-safe:animate-slide-up"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-trip-title"
          >
            <h3 id="cancel-trip-title" className="font-sans text-xl font-bold tracking-tight text-ink">
              {travelerSelfCancelIsUnpaidCheckout(b) ? 'Cancel checkout?' : 'Cancel your booking?'}
            </h3>
            <p className="mt-3 font-semibold text-ink">{title}</p>
            <p className="mt-1 text-sm text-ink-muted">
              {dateLine}
              {clock ? ` · ${clock}` : ''}
              {ref ? ` · ${ref}` : ''}
            </p>
            {travelerSelfCancelIsUnpaidCheckout(b) ? (
              <p className="mt-4 text-sm text-ink">{TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY}</p>
            ) : (
              <p className="mt-4 text-sm text-ink">{TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY}</p>
            )}
            <p className="mt-3 text-xs text-ink-muted">{TRAVELER_SELF_CANCEL_DELIVERY_NOTE}</p>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row">
              <button type="button" className="tv-btn-secondary" onClick={closeCancelConfirm}>
                {travelerSelfCancelIsUnpaidCheckout(b) ? 'Keep checkout' : 'Keep booking'}
              </button>
              <button
                type="button"
                className="tv-btn-primary bg-red-700 hover:bg-red-800"
                disabled={cancelling}
                onClick={() => void handleCancelBooking()}
              >
                {cancelling
                  ? 'Cancelling…'
                  : travelerSelfCancelIsUnpaidCheckout(b)
                    ? TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA
                    : 'Confirm cancellation'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {user ? (
        <TravelerReviewComposeDialog
          open={reviewTarget !== null}
          target={reviewTarget}
          userId={user.id}
          userMetadata={(user.user_metadata as Record<string, unknown> | null) ?? null}
          profileDisplayName={
            reviewProfileDisplayName ||
            (typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : null) ||
            (typeof user.user_metadata?.display_name === 'string' ? user.user_metadata.display_name : null)
          }
          onClose={() => setReviewTarget(null)}
          onSubmitted={() => void load()}
        />
      ) : null}
    </div>
  );
}
