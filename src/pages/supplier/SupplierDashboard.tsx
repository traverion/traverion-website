import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import { SUPPLIER_PAGE_CLASS, SupplierEmptyState } from '../../components/supplier/supplierUi';
import ErrorState from '../../components/ErrorState';
import NoticeCallout from '../../components/NoticeCallout';
import { USER_ERROR } from '../../lib/userFacingError';
import { AlertCircle, Calendar, ChevronRight } from 'lucide-react';
import { supplierVerificationState } from '../../lib/supplier-verification-state';
import { partnerOnboardingPresence, supplierSetupResumeHref } from '../../lib/supplier-onboarding-progress';
import { partnerHomeRequirements } from '../../lib/partner-home-requirements';
import SupplierVerificationCard from '../../components/supplier/SupplierVerificationCard';
import { supabase } from '../../lib/supabase';
import { useSupplierAuth } from '../../contexts/SupplierAuthContext';
import { fetchMyListings } from '../../data/supabase-listings';
import { fetchAvailabilityForListings } from '../../data/supabase-availability';
import { fetchBookingsForSupplier, type BookingRow } from '../../data/supabase-bookings';
import { fetchSupplierCommercialSnapshots } from '../../data/supabase-earnings';
import { fromMinorUnits } from '../../lib/commercial-money';
import { fetchSupplierProfile } from '../../data/supabase-supplier-profile';
import {
  fetchCancellationRequestsForBookings,
  fetchLatestBookingMessages,
} from '../../data/supabase-booking-ops';
import { countUnrepliedWrittenReviewsForSupplier, fetchSupplierUnreadReviewCount } from '../../data/supabase-reviews';
import {
  bookingNeedsPickupCopy,
  bookingIsRental,
  bookingIsStayNight,
  bookingProductNoun,
  partnerBookingDeskFamily,
  resolvePartnerPickupCopy,
} from '../../lib/pickup-completeness';
import { parseRentalPurchaseSnapshot } from '../../lib/rental-booking-domain';
import { formatRentalQuantityLabel } from '../../lib/rental-presentation';
import { computePartnerHomeSales30d } from '../../lib/partner-home-sales';
import {
  partnerHomeBookingCountsAsReceived,
  partnerHomeBookingReceivedOnDay,
} from '../../lib/partner-home-received';
import { partnerHomeDepartureCapacity } from '../../lib/partner-home-capacity';
import {
  groupPartnerHomeScheduleEvents,
  partnerHomeBookingCountLabel,
  partnerHomeParticipantBreakdown,
  partnerHomeParticipantLabel,
} from '../../lib/partner-home-schedule-groups';
import PartnerHomeScheduleGroupRow from '../../components/supplier/PartnerHomeScheduleGroupRow';
import { rentalBookingSimpleStatusLabel } from '../../lib/rental-booking-status';
import { bookingPaymentWasCollected, isCollectedBooking, isRefundDueBooking } from '../../lib/payment-states';
import type { TourPackage } from '../../types/tour';
import SupplierPortalNoticePanel from '../../components/supplier/SupplierPortalNoticePanel';
import { navigateSupplierUrl, openSupplierCalendar, openSupplierInbox, openSupplierPickup, openSupplierReviews } from '../../lib/supplierPortalNavigation';
import { partnerBookingDeskPath } from '../../lib/partner-booking-desk-path';
import { PARTNER_APP_BASE, PARTNER_CREATE_PATH } from '../../lib/partnerPortalPaths';
import { formatIncomeMoney } from '../../lib/money';
import {
  partnerBookingIsOperatingTrip,
  partnerBookingIsTodaySchedule,
  partnerBookingIsActiveUnpaidCheckout,
  partnerTourMatchesExperienceDayOffset,
  pickupMissingIsUrgentSoon,
  scheduleTodayIsoForBooking,
} from '../../lib/trip-views';
import {
  partnerHomeScheduleEventKindLabel,
  partnerHomeScheduleEventsForNext7Days,
  partnerHomeScheduleEventsForToday,
  partnerHomeScheduleEventsForTomorrow,
} from '../../lib/partner-home-schedule';
import { partnerTodayEmptyScheduleCopy } from '../../lib/partner-today-copy';
import { formatBookingParticipantsLabel } from '../../lib/participant-mix';
import { pgTimeToHm } from '../../data/supabase-listings';
import { stayRangeFromBooking } from '../../lib/stayOccupancy';
import { formatStayNightHuman } from '../../lib/stay-calendar';
import { experienceTodayIsoForListing } from '../../lib/booking-quote';
import { addCalendarDaysYmd } from '../../lib/booking-lifecycle-calendar';
import { wallHourInTimeZone } from '../../lib/tour-departure-cutoff';
import { formatBookingDateDisplay } from '../../lib/booking-flow';
import { PARTNER_INBOX_MESSAGE_FETCH_CAP } from '../../lib/partner-inbox-cap';
import { partnerInboxLastMessageIsUnread } from '../../lib/partner-inbox-unread';
import { parseListingExtras, materializedBookingOptions } from '../../types/listingExtras';
import {
  tourCompletionIsOutstanding,
  tourCompletionOverdue,
  tourDepartureStartedAt,
  tourExpectedCompletionIso,
} from '../../lib/tour-completion-ops';
import {
  displayFulfillmentFromPurchase,
  displayListingTitleFromPurchase,
  displayOptionLabelFromPurchase,
  partnerOpsDepartureDisplay,
  isPurchaseSnapshot,
} from '../../lib/purchase-snapshot';
import {
  purchasePickupIsDeferred,
  travelerPickupAddressFromRecord,
} from '../../lib/pickup-area';

type AttentionTone = 'danger' | 'warn' | 'info';

const ATTENTION_DOT: Record<AttentionTone, string> = {
  danger: 'bg-rose-500',
  warn: 'bg-amber-500',
  info: 'bg-finland',
};

const ATTENTION_ROW: Record<AttentionTone, string> = {
  danger: 'partner-attention-row--danger',
  warn: 'partner-attention-row--warn',
  info: '',
};

function AttentionItem({
  tone,
  title,
  detail,
  onClick,
}: {
  tone: AttentionTone;
  title: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={`partner-home__attention-row lux-flat group flex w-full items-start gap-3 px-3.5 py-2.5 text-left ${ATTENTION_ROW[tone]}`}
      >
        <span
          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ring-2 ring-white ${ATTENTION_DOT[tone]}`}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold leading-snug tracking-tight text-[color:var(--partner-ink,#0c1118)]">
            {title}
          </span>
          {detail ? (
            <span className="mt-0.5 block text-[12.5px] leading-snug text-[color:var(--partner-ink-muted,#5a6472)]">
              {detail}
            </span>
          ) : null}
        </span>
        <ChevronRight
          className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-finland motion-reduce:transition-none"
          aria-hidden
        />
      </button>
    </li>
  );
}

function SectionHead({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="partner-home-section__head">
      <div className="partner-home__section-head">
        <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
          <h2 className="partner-home__section-title">{title}</h2>
          {meta ? <span className="partner-home__section-meta">{meta}</span> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

function TextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="partner-nav-item lux-flat text-[12.5px] font-semibold text-finland hover:text-finland-dark"
    >
      {children}
    </button>
  );
}

function recentBookingStatus(b: BookingRow): { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' } {
  const st = (b.status ?? '').trim().toLowerCase();
  if (st === 'cancelled') return { label: 'Cancelled', tone: 'bad' };
  if (isRefundDueBooking(b)) return { label: 'Refund due', tone: 'bad' };
  if (partnerBookingIsActiveUnpaidCheckout(b)) return { label: 'Payment pending', tone: 'warn' };
  if (bookingIsRental(b)) {
    const label = rentalBookingSimpleStatusLabel(b);
    if (label === 'Completed') return { label, tone: 'neutral' };
    if (label === 'Confirmed') return { label, tone: 'ok' };
    return { label, tone: 'neutral' };
  }
  if (isCollectedBooking(b)) return { label: 'Confirmed', tone: 'ok' };
  if (st) return { label: st.charAt(0).toUpperCase() + st.slice(1), tone: 'neutral' };
  return { label: 'Booked', tone: 'neutral' };
}

function bookingLabel(b: BookingRow | undefined, titles: Record<string, string>): string {
  if (!b) return '';
  return displayListingTitleFromPurchase(
    b.purchase_snapshot,
    titles[b.listing_id],
    bookingProductNoun(b)
  );
}

export default function SupplierDashboard() {
  const { user, isSupabase } = useSupplierAuth();
  /** Published / live on Traverion only — drafts excluded (see My listings for all rows). */
  const [publishedListingsCount, setPublishedListingsCount] = useState<number | null>(null);
  const [draftListingsCount, setDraftListingsCount] = useState<number | null>(null);
  const [listingTitlesById, setListingTitlesById] = useState<Record<string, string>>({});
  const [listingsById, setListingsById] = useState<Record<string, TourPackage>>({});
  const [dayCapacityByListingDate, setDayCapacityByListingDate] = useState<Record<string, number>>({});
  const [expandedScheduleGroup, setExpandedScheduleGroup] = useState<string | null>(null);
  const [openCancels, setOpenCancels] = useState<
    Awaited<ReturnType<typeof fetchCancellationRequestsForBookings>>
  >([]);
  const [supplierBookings, setSupplierBookings] = useState<BookingRow[]>([]);
  const [profile, setProfile] = useState<Awaited<ReturnType<typeof fetchSupplierProfile>> | null>(null);
  const [unreadMessageCount, setUnreadMessageCount] = useState<number | null>(0);
  const [firstUnreadBookingId, setFirstUnreadBookingId] = useState<string | null>(null);
  const [unrepliedReviewCount, setUnrepliedReviewCount] = useState<number | null>(0);
  const [unreadReviewCount, setUnreadReviewCount] = useState<number | null>(0);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [cancelRequestsError, setCancelRequestsError] = useState<string | null>(null);
  const [scheduleTab, setScheduleTab] = useState<'today' | 'tomorrow' | 'week'>('today');
  const supplierBookingsRef = useRef(supplierBookings);
  supplierBookingsRef.current = supplierBookings;
  const listingsByIdRef = useRef(listingsById);
  listingsByIdRef.current = listingsById;
  const dashboardHubUserIdRef = useRef<string | null>(null);
  const dashboardLoadGenRef = useRef(0);
  const profileUpdatedAtRef = useRef('');

  const reloadDashboard = useCallback(async () => {
    const uid = user?.id;
    if (!isSupabase || !uid) {
      setPublishedListingsCount(0);
      setDraftListingsCount(0);
      setListingTitlesById({});
      setListingsById({});
      setDayCapacityByListingDate({});
      setSupplierBookings([]);
      setOpenCancels([]);
      profileUpdatedAtRef.current = '';
      setProfile(null);
      setUnreadMessageCount(0);
      setFirstUnreadBookingId(null);
      setUnrepliedReviewCount(0);
      setUnreadReviewCount(0);
      setDashboardError(null);
      setCancelRequestsError(null);
      setDashboardLoading(false);
      return;
    }
    const gen = ++dashboardLoadGenRef.current;
    setDashboardLoading(true);
    setDashboardError(null);
    setCancelRequestsError(null);
    try {
    const today = experienceTodayIsoForListing(undefined);
    const windowFrom = addCalendarDaysYmd(today, -1) ?? today;
    const windowTo = addCalendarDaysYmd(today, 14) ?? today;
    const salesSince = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const settled = await Promise.allSettled([
      fetchMyListings(uid),
      Promise.all([
        fetchBookingsForSupplier(uid, { fromDate: windowFrom, toDate: windowTo, limit: 300 }),
        fetchBookingsForSupplier(uid, {
          createdSince: salesSince,
          fromDate: windowFrom,
          toDate: windowTo,
          excludeServiceWindow: true,
          limit: 400,
        }),
      ]).then(([windowRows, recentRows]) => {
        const byId = new Map<string, BookingRow>();
        for (const row of [...windowRows, ...recentRows]) byId.set(row.id, row);
        return [...byId.values()];
      }),
      fetchSupplierProfile(uid),
      countUnrepliedWrittenReviewsForSupplier(uid),
      fetchSupplierUnreadReviewCount(uid),
    ]);
    if (gen !== dashboardLoadGenRef.current) return;
    const failures: string[] = [];
    const noteFailure = (key: string) => {
      failures.push(key);
    };
    if (settled[0].status === 'fulfilled') {
      const listings = settled[0].value;
      setPublishedListingsCount(listings.filter((t) => t.status === 'published').length);
      setDraftListingsCount(listings.filter((t) => t.status === 'draft').length);
      setListingTitlesById(Object.fromEntries(listings.map((t) => [t.id, t.title])));
      setListingsById(Object.fromEntries(listings.map((t) => [t.id, t])));
      try {
        const grouped = await fetchAvailabilityForListings(
          listings.map((t) => t.id),
          { fromDate: windowFrom, toDate: windowTo }
        );
        if (gen !== dashboardLoadGenRef.current) return;
        const nextCaps: Record<string, number> = {};
        for (const [listingId, rows] of grouped) {
          for (const row of rows) {
            nextCaps[`${listingId}|${String(row.available_date).slice(0, 10)}`] = Number(row.capacity);
          }
        }
        setDayCapacityByListingDate(nextCaps);
      } catch {
        // Keep prior day caps — a failed availability read must not invent remaining seats.
      }
    } else {
      // Phase 1306: keep prior listing maps — failure ≠ zero live listings.
      noteFailure('listings');
    }
    let bookingsForUnread: BookingRow[] = [];
    if (settled[1].status === 'fulfilled') {
      setSupplierBookings(settled[1].value);
      bookingsForUnread = settled[1].value;
      const ids = settled[1].value.map((b) => b.id);
      try {
        const reqs = await fetchCancellationRequestsForBookings(ids);
        if (gen !== dashboardLoadGenRef.current) return;
        const bookingById = Object.fromEntries(settled[1].value.map((b) => [b.id, b]));
        setOpenCancels(
          reqs.filter((r) => {
            if (r.status !== 'requested') return false;
            const booking = bookingById[r.booking_id];
            if (!booking) return true;
            return (booking.status ?? '').trim().toLowerCase() !== 'cancelled';
          })
        );
      } catch {
        // Keep prior openCancels — failure must not look like zero open cancels.
        setCancelRequestsError(USER_ERROR.bookings);
      }
    } else {
      // Phase 1306: keep prior bookings — failure ≠ empty Today schedule.
      noteFailure('bookings');
      bookingsForUnread = supplierBookingsRef.current;
    }
    if (settled[2].status === 'fulfilled' && settled[2].value) {
      const incoming = settled[2].value;
      if (!profileUpdatedAtRef.current || !incoming.updated_at || incoming.updated_at >= profileUpdatedAtRef.current) {
        profileUpdatedAtRef.current = incoming.updated_at ?? profileUpdatedAtRef.current;
        setProfile(incoming);
      }
    } else if (settled[2].status === 'fulfilled') {
      noteFailure('profile');
    } else {
      noteFailure('profile');
    }
    if (settled[3].status === 'fulfilled') {
      setUnrepliedReviewCount(settled[3].value);
    } else {
      noteFailure('review_replies');
      setUnrepliedReviewCount(null);
    }
    if (settled[4].status === 'fulfilled') {
      setUnreadReviewCount(settled[4].value);
    } else {
      noteFailure('review_unread');
      setUnreadReviewCount(null);
    }

    // Schedule and bookings are ready. Unread counts must not hold the first paint.
    if (gen === dashboardLoadGenRef.current) setDashboardLoading(false);

    // Unread traveler messages on paid bookings (same depth Inbox uses).
    const paidForMsgs = bookingsForUnread
      .filter((b) => bookingPaymentWasCollected(b.payment_status))
      .slice(0, PARTNER_INBOX_MESSAGE_FETCH_CAP);
    let messagesLoadFailed = false;
    let latestByBooking: Awaited<ReturnType<typeof fetchLatestBookingMessages>> = new Map();
    try {
      latestByBooking = await fetchLatestBookingMessages(paidForMsgs.map((b) => b.id));
    } catch {
      // Phase 1099: message load failure ≠ “no unread”.
      messagesLoadFailed = true;
    }
    if (gen !== dashboardLoadGenRef.current) return;
    const unreadFlags = paidForMsgs.map((b) => {
      const last = latestByBooking.get(b.id);
      return partnerInboxLastMessageIsUnread(last);
    });
    if (messagesLoadFailed) {
      noteFailure('messages');
      setUnreadMessageCount(null);
      setFirstUnreadBookingId(null);
    } else {
      const unread = unreadFlags.filter(Boolean).length;
      const firstUnread = paidForMsgs.find((_, i) => unreadFlags[i])?.id ?? null;
      setUnreadMessageCount(unread);
      setFirstUnreadBookingId(firstUnread);
    }

    if (failures.length > 0) {
      const critical = failures.includes('bookings');
      setDashboardError(critical ? USER_ERROR.bookings : USER_ERROR.today);
    }
    } finally {
      if (gen === dashboardLoadGenRef.current) setDashboardLoading(false);
    }
  }, [isSupabase, user?.id]);

  useLayoutEffect(() => {
    const clearDashboardPartnerWorkspace = () => {
      setPublishedListingsCount(null);
      setDraftListingsCount(null);
      setListingTitlesById({});
      setListingsById({});
      setDayCapacityByListingDate({});
      setSupplierBookings([]);
      setOpenCancels([]);
      profileUpdatedAtRef.current = '';
      setProfile(null);
      setUnreadMessageCount(0);
      setFirstUnreadBookingId(null);
      setUnrepliedReviewCount(0);
      setUnreadReviewCount(0);
      setDashboardError(null);
      setCancelRequestsError(null);
    };
    if (!user?.id) {
      dashboardHubUserIdRef.current = null;
      dashboardLoadGenRef.current += 1;
      clearDashboardPartnerWorkspace();
      setDashboardLoading(false);
      return;
    }
    // Phase 1383: clear prior partner bookings/listings before loading the next account (Account hub 1378 parity).
    if (dashboardHubUserIdRef.current !== user.id) {
      dashboardHubUserIdRef.current = user.id;
      dashboardLoadGenRef.current += 1;
      clearDashboardPartnerWorkspace();
    }
  }, [user?.id]);

  useEffect(() => {
    void reloadDashboard();
  }, [reloadDashboard]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') void reloadDashboard();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [reloadDashboard]);

  useEffect(() => {
    if ((profile?.verification_status ?? '').trim().toLowerCase() !== 'pending') return;
    const timer = window.setInterval(() => void reloadDashboard(), 15000);
    return () => window.clearInterval(timer);
  }, [profile?.verification_status, reloadDashboard]);

  const todayDepartures = useMemo(() => {
    const nowMs = Date.now();
    return supplierBookings
      .filter((b) => partnerBookingIsTodaySchedule(b, scheduleTodayIsoForBooking(b, nowMs), nowMs))
      .sort((a, b) => {
        const ta = (a.start_time ?? a.pickup_time ?? '').toString();
        const tb = (b.start_time ?? b.pickup_time ?? '').toString();
        return ta.localeCompare(tb) || (a.created_at ?? '').localeCompare(b.created_at ?? '');
      });
  }, [supplierBookings]);

  const todayScheduleRows = useMemo(() => {
    const byListing = new Map<string, { bookings: number; guests: number }>();
    for (const b of todayDepartures) {
      const cur = byListing.get(b.listing_id) ?? { bookings: 0, guests: 0 };
      cur.bookings += 1;
      cur.guests += b.guests ?? 0;
      byListing.set(b.listing_id, cur);
    }
    return [...byListing.entries()].map(([listingId, v]) => ({
      listingId,
      title: listingTitlesById[listingId] ?? 'Tour',
      bookings: v.bookings,
      guests: v.guests,
    }));
  }, [todayDepartures, listingTitlesById]);

  /** When today’s work is on one listing, Calendar opens that listing ready to edit. */
  const calendarFocusListingId = useMemo(() => {
    if (todayScheduleRows.length === 1) return todayScheduleRows[0].listingId;
    return undefined;
  }, [todayScheduleRows]);

  const pendingBookings = useMemo(
    () => supplierBookings.filter((b) => partnerBookingIsActiveUnpaidCheckout(b)),
    [supplierBookings]
  );

  const verification = useMemo(
    () => (profile ? supplierVerificationState(profile) : null),
    [profile]
  );
  const homeRequirements = useMemo(() => partnerHomeRequirements(profile), [profile]);
  useEffect(() => {
    if (!user?.id || !supabase) return;
    const client = supabase;
    const channel = client
      .channel(`supplier-dashboard-${user.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'supplier_profiles', filter: `id=eq.${user.id}` },
        () => {
          const gen = dashboardLoadGenRef.current;
          void fetchSupplierProfile(user.id).then((row) => {
            if (gen !== dashboardLoadGenRef.current || !row) return;
            if (profileUpdatedAtRef.current && row.updated_at && row.updated_at < profileUpdatedAtRef.current) return;
            profileUpdatedAtRef.current = row.updated_at ?? profileUpdatedAtRef.current;
            setProfile(row);
          });
        }
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [user?.id]);

  const pickupGaps = useMemo(() => {
    const nowMs = Date.now();
    return supplierBookings.filter((b) => {
      if (!partnerBookingIsOperatingTrip(b)) return false;
      // Rentals use collection/return — never tour pickup attention.
      if (bookingIsRental(b)) return false;
      if (bookingIsStayNight(b)) return false;
      const listing = listingsById[b.listing_id];
      const opts = isPurchaseSnapshot(b.purchase_snapshot)
        ? null
        : materializedBookingOptions(
            parseListingExtras(listing?.listingExtras as unknown).bookingOptions
          );
      const copy = resolvePartnerPickupCopy({
        purchaseSnapshot: b.purchase_snapshot,
        bookingOptionId: b.booking_option_id,
        specialRequests: b.special_requests,
        listingMeetingPoint: listing?.meetingPoint,
        listingPickupInstructions: listing?.pickupInstructions,
        bookingOptions: opts,
      });
      const missing = bookingNeedsPickupCopy(b, copy.meetingPoint, copy.pickupInstructions);
      // Today attention + Pickup deep link use day=today|tomorrow — not all future departures.
      return pickupMissingIsUrgentSoon(b, missing, nowMs);
    });
  }, [supplierBookings, listingsById]);

  const openCancelCount = openCancels.length;
  const overdueCancelCount = openCancels.filter(
    (r) => r.expires_at && new Date(r.expires_at).getTime() < Date.now()
  ).length;

  const refundDueCount = useMemo(
    () => supplierBookings.filter(isRefundDueBooking).length,
    [supplierBookings]
  );

  const overdueCompletions = useMemo(() => {
    const nowMs = Date.now();
    return supplierBookings.filter((booking) => {
      if (bookingIsRental(booking) || bookingIsStayNight(booking)) return false;
      const snapshot =
        booking.purchase_snapshot && typeof booking.purchase_snapshot === 'object'
          ? (booking.purchase_snapshot as { duration?: unknown; departureTimezone?: unknown })
          : null;
      const startHm = pgTimeToHm(booking.start_time) || pgTimeToHm(booking.pickup_time) || null;
      const expectedCompletionAt = tourExpectedCompletionIso({
        bookingDate: booking.booking_date,
        startTimeHm: startHm,
        duration: typeof snapshot?.duration === 'string' ? snapshot.duration : null,
        timeZone: typeof snapshot?.departureTimezone === 'string' ? snapshot.departureTimezone : null,
      });
      if (expectedCompletionAt) {
        return tourCompletionOverdue({
          paymentStatus: booking.payment_status,
          bookingStatus: booking.status,
          fulfillmentStatus: booking.service_fulfillment_status,
          expectedCompletionAt,
        });
      }
      return (
        tourCompletionIsOutstanding({
          paymentStatus: booking.payment_status,
          bookingStatus: booking.status,
          fulfillmentStatus: booking.service_fulfillment_status,
          departureStarted: tourDepartureStartedAt({
            bookingDate: booking.booking_date,
            startTimeHm: startHm,
            timeZone: typeof snapshot?.departureTimezone === 'string' ? snapshot.departureTimezone : null,
            nowMs,
          }),
        }) &&
        Boolean(booking.booking_date && booking.booking_date < new Date(nowMs).toISOString().slice(0, 10))
      );
    });
  }, [supplierBookings]);

  const overdueCompletionCount = overdueCompletions.length;
  const firstOverdueCompletion = overdueCompletions[0] ?? null;

  const attentionCount =
    pendingBookings.length +
    (draftListingsCount ?? 0) +
    pickupGaps.length +
    openCancelCount +
    refundDueCount +
    overdueCompletionCount +
    (unreadMessageCount ?? 0) +
    (unrepliedReviewCount ?? 0) +
    (unreadReviewCount ?? 0);

  const todayEmptyCopy = partnerTodayEmptyScheduleCopy(attentionCount);

  const recentBookings = useMemo(
    () =>
      [...supplierBookings]
        .filter((b) => partnerBookingIsOperatingTrip(b))
        .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
        .slice(0, 5),
    [supplierBookings]
  );

  const businessName =
    (profile?.display_name || profile?.company_legal_name || '').trim() || null;
  // Phase 1314: date strip uses platform experience today (Helsinki default), not browser-local
  // calendar — aligns with default tour “Today” when partners travel across zones.
  const partnerOpsTodayIso = experienceTodayIsoForListing(undefined);
  const dateLabel = new Date(`${partnerOpsTodayIso}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

  /** Mission 03.1: schedule rows are events (rental Collection ≠ Return), not unique bookings. */
  const todayScheduleEvents = useMemo(
    () => partnerHomeScheduleEventsForToday(supplierBookings),
    [supplierBookings]
  );
  const tomorrowScheduleEvents = useMemo(
    () => partnerHomeScheduleEventsForTomorrow(supplierBookings),
    [supplierBookings]
  );
  const weekScheduleEvents = useMemo(
    () => partnerHomeScheduleEventsForNext7Days(supplierBookings, Date.now(), 12),
    [supplierBookings]
  );

  const receivedToday = useMemo(() => {
    const nowMs = Date.now();
    return supplierBookings.filter((b) => {
      if (!partnerHomeBookingCountsAsReceived(b)) return false;
      return partnerHomeBookingReceivedOnDay(b, scheduleTodayIsoForBooking(b, nowMs));
    });
  }, [supplierBookings]);

  // Phase 1321/1322: greeting hour matches platform experience TZ (date strip parity).
  const hour = wallHourInTimeZone();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  /** Bookings batch failed — empty schedule metrics must not look like a quiet day (Trips 659 parity). */
  const bookingsLoadFailed = dashboardError === USER_ERROR.bookings;

  const [grossByBookingId, setGrossByBookingId] = useState<Record<string, number>>({});
  const [netByBookingId, setNetByBookingId] = useState<Record<string, number>>({});
  useEffect(() => {
    const uid = user?.id;
    if (!isSupabase || !uid) {
      setGrossByBookingId({});
      setNetByBookingId({});
      return;
    }
    let cancelled = false;
    void fetchSupplierCommercialSnapshots(uid)
      .then((rows) => {
        if (cancelled) return;
        // Mission 03 Sales KPI: remaining_gross is customer sales; remaining_supplier_minor is net earnings.
        setGrossByBookingId(
          Object.fromEntries(
            rows.map((row) => [row.booking_id, fromMinorUnits(Number(row.remaining_gross_minor) || 0)])
          )
        );
        setNetByBookingId(
          Object.fromEntries(
            rows.map((row) => [row.booking_id, fromMinorUnits(Number(row.remaining_supplier_minor) || 0)])
          )
        );
      })
      .catch(() => {
        if (!cancelled) {
          setGrossByBookingId({});
          setNetByBookingId({});
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isSupabase, user?.id]);

  const sales30d = useMemo(
    () =>
      computePartnerHomeSales30d({
        bookings: supplierBookings,
        remainingGrossByBookingId: grossByBookingId,
        remainingNetByBookingId: netByBookingId,
      }),
    [supplierBookings, grossByBookingId, netByBookingId]
  );

  const bookingsById = useMemo(
    () => Object.fromEntries(supplierBookings.map((b) => [b.id, b])),
    [supplierBookings]
  );

  const firstCancelBooking = openCancels[0] ? bookingsById[openCancels[0].booking_id] : undefined;
  const firstUnreadBooking = firstUnreadBookingId ? bookingsById[firstUnreadBookingId] : undefined;
  const firstPickup = pickupGaps[0];
  const firstRefund = supplierBookings.find(isRefundDueBooking);
  const firstPending = pendingBookings[0];

  const metricsLoading = dashboardLoading && publishedListingsCount === null;
  const salesLabel = sales30d.label;
  const netLabel = sales30d.netLabel;
  const greetingSub = bookingsLoadFailed
    ? 'Bookings could not load — retry when your connection is back.'
    : dateLabel;
  const verificationNeedsAction =
    verification?.status === 'not_verified' || verification?.status === 'action_required';
  const showVerificationActionCard = Boolean(
    profile &&
      verification &&
      (profile.verification_submitted_at ?? '').trim() &&
      verificationNeedsAction
  );

  const scheduleEvents =
    scheduleTab === 'today'
      ? todayScheduleEvents
      : scheduleTab === 'tomorrow'
        ? tomorrowScheduleEvents
        : weekScheduleEvents;
  const scheduleGroups = useMemo(
    () => groupPartnerHomeScheduleEvents(scheduleEvents),
    [scheduleEvents]
  );

  return (
    <div className={`${SUPPLIER_PAGE_CLASS} partner-home motion-safe:animate-fade-in`}>
      <header className="partner-home__header">
        <div className="min-w-0">
          <div className="partner-home__title-row">
            <h1 className="partner-home__greeting">
              {businessName ? `${hello}, ${businessName}` : hello}
            </h1>
            {verification?.status === 'verified' ? (
              <span className="partner-home__verified">Verified</span>
            ) : verification?.status === 'pending' ? (
              <span className="partner-home__pending">Pending</span>
            ) : null}
          </div>
          <p className="partner-home__sub">{greetingSub}</p>
        </div>
        <div className="partner-home__header-actions">
          <button
            type="button"
            onClick={() => openSupplierCalendar(calendarFocusListingId)}
            className="tv-btn-secondary lux-flat"
          >
            Calendar
          </button>
          <button
            type="button"
            onClick={() => navigateSupplierUrl(PARTNER_CREATE_PATH)}
            className="tv-btn-primary lux-flat"
          >
            New listing
          </button>
        </div>
      </header>

      {isSupabase && user && <SupplierPortalNoticePanel userId={user.id} />}

      {dashboardError && (
        <ErrorState
          className="py-4"
          title="Today unavailable"
          body={dashboardError}
          retry={{ onClick: () => void reloadDashboard() }}
          extra={
            <a href="/contact" className="tv-btn-ghost inline-flex">
              Contact support
            </a>
          }
        />
      )}
      {!dashboardError && cancelRequestsError ? (
        <div className="max-w-lg">
          <NoticeCallout title="Cancellation status unavailable" tone="warn">
            <p>{cancelRequestsError}</p>
            <button type="button" onClick={() => void reloadDashboard()} className="tv-btn-ghost mt-3 -ml-2">
              Retry
            </button>
          </NoticeCallout>
        </div>
      ) : null}

      <section className="partner-home__metrics" aria-label="Business metrics">
        <button
          type="button"
          className="partner-home__metric lux-flat"
          onClick={() => setScheduleTab('today')}
        >
          <span className="partner-home__metric-label">Departures today</span>
          <p className="partner-home__metric-value">
            {metricsLoading || bookingsLoadFailed ? '—' : todayScheduleEvents.length}
          </p>
          <p className="partner-home__metric-hint">
            {bookingsLoadFailed ? 'Unavailable' : 'Tours, stays and rentals'}
          </p>
        </button>
        <button
          type="button"
          className="partner-home__metric lux-flat"
          onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/bookings`)}
        >
          <span className="partner-home__metric-label">Bookings received today</span>
          <p className="partner-home__metric-value">
            {metricsLoading || bookingsLoadFailed ? '—' : receivedToday.length}
          </p>
          <p className="partner-home__metric-hint">
            {bookingsLoadFailed ? 'Unavailable' : 'New bookings today'}
          </p>
        </button>
        <button
          type="button"
          className="partner-home__metric lux-flat"
          onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/money`)}
        >
          <span className="partner-home__metric-label">Gross sales</span>
          <p className="partner-home__metric-value">{salesLabel}</p>
          <p className="partner-home__metric-hint">{sales30d.subtitle}</p>
        </button>
        <button
          type="button"
          className="partner-home__metric lux-flat"
          onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/money`)}
        >
          <span className="partner-home__metric-label">Net earnings</span>
          <p className="partner-home__metric-value">{netLabel}</p>
          <p className="partner-home__metric-hint">After commission · past 30 days</p>
        </button>
        <button
          type="button"
          className="partner-home__metric lux-flat"
          onClick={() =>
            openSupplierInbox(firstUnreadBookingId ?? undefined, {
              unreadOnly: (unreadMessageCount ?? 0) > 0,
            })
          }
        >
          <span className="partner-home__metric-label">Unread messages</span>
          <p
            className={`partner-home__metric-value${
              (unreadMessageCount ?? 0) > 0 ? ' partner-home__metric-value--accent' : ''
            }`}
          >
            {unreadMessageCount === null ? '—' : unreadMessageCount}
          </p>
          <p className="partner-home__metric-hint">
            {unreadMessageCount === null ? 'Inbox unavailable' : 'Open Inbox'}
          </p>
        </button>
      </section>

      {showVerificationActionCard && profile && verification ? (
        <SupplierVerificationCard
          view={verification}
          variant="home"
          continueHref={supplierSetupResumeHref(profile) ?? `${PARTNER_APP_BASE}/verification`}
        />
      ) : null}

      {homeRequirements.length > 0 ? (
        <section className="partner-home-section" data-onboarding-gaps="1" aria-label="Account requirements">
          <div className="partner-home__panel space-y-3 px-4 py-4 sm:px-5">
            {homeRequirements.map((requirement) => (
              <div key={requirement.id} className="rounded-xl border border-slate-200/80 bg-white px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
                  {requirement.kind === 'blocking'
                    ? 'Needed for payouts'
                    : requirement.kind === 'in_progress'
                      ? 'Verification in progress'
                      : requirement.kind === 'optional'
                        ? 'Optional'
                        : 'Needed'}
                </p>
                <h2 className="mt-1 text-[0.95rem] font-semibold text-ink">{requirement.title}</h2>
                <p className="mt-1 text-[13px] leading-snug text-ink-muted">{requirement.description}</p>
                <p className="mt-1 text-[13px] leading-snug text-ink-muted">{requirement.why}</p>
                <p className="mt-1 text-[13px] leading-snug text-ink">{requirement.instructions}</p>
                {requirement.actionLabel && requirement.href ? (
                  <button
                    type="button"
                    className="tv-btn-primary mt-3 inline-flex min-h-10 items-center px-3 text-[13px]"
                    onClick={() => navigateSupplierUrl(requirement.href!)}
                  >
                    {requirement.actionLabel}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {profile && !(profile.verification_submitted_at ?? '').trim() && partnerOnboardingPresence(profile).kind === 'setup' ? (
        <section className="partner-home-section" aria-labelledby="complete-business-setup" data-setup-card="continue">
          <div className="partner-home__panel px-4 py-4 sm:px-5">
            <h2 id="complete-business-setup" className="text-[1.05rem] font-semibold text-ink">
              Complete your business setup
            </h2>
            {(() => {
              const presence = partnerOnboardingPresence(profile);
              if (presence.kind !== 'setup') return null;
              return (
                <p className="mt-1 text-[13px] font-medium text-ink-muted">
                  Step {presence.progress.index} of {presence.progress.total} · {presence.progress.title}
                </p>
              );
            })()}
            <button
              type="button"
              className="tv-btn-primary mt-4 min-h-11 px-4"
              onClick={() => {
                const presence = partnerOnboardingPresence(profile);
                if (presence.kind === 'setup') navigateSupplierUrl(presence.href);
              }}
            >
              Continue setup
            </button>
          </div>
        </section>
      ) : null}

      <section className="partner-home-section" aria-label="Upcoming schedule">
        <SectionHead
          title="Upcoming schedule"
          meta={
            !metricsLoading && !bookingsLoadFailed && scheduleGroups.length > 0
              ? `${scheduleGroups.length} departure${scheduleGroups.length === 1 ? '' : 's'}`
              : undefined
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="partner-home__tabs" role="tablist" aria-label="Schedule range">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scheduleTab === 'today'}
                  className="partner-home__tab lux-flat"
                  onClick={() => {
                    setScheduleTab('today');
                    setExpandedScheduleGroup(null);
                  }}
                >
                  Today
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scheduleTab === 'tomorrow'}
                  className="partner-home__tab lux-flat"
                  onClick={() => {
                    setScheduleTab('tomorrow');
                    setExpandedScheduleGroup(null);
                  }}
                >
                  Tomorrow
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scheduleTab === 'week'}
                  className="partner-home__tab lux-flat"
                  onClick={() => {
                    setScheduleTab('week');
                    setExpandedScheduleGroup(null);
                  }}
                >
                  Next 7 days
                </button>
              </div>
              <TextLink onClick={() => openSupplierCalendar(calendarFocusListingId)}>Calendar →</TextLink>
            </div>
          }
        />
        <div className="partner-home-section__body">
        {metricsLoading ? (
          <div className="flex flex-col gap-2 p-3" aria-hidden>
            <div className="partner-home__skeleton" style={{ minHeight: '3.25rem' }} />
            <div className="partner-home__skeleton" style={{ minHeight: '3.25rem' }} />
            <div className="partner-home__skeleton" style={{ minHeight: '3.25rem' }} />
          </div>
        ) : bookingsLoadFailed ? (
          // Phase 1617: do not look like an empty schedule when bookings failed to load.
          // Unified Upcoming schedule covers both Today and Next 7 days tabs.
          <SupplierEmptyState
            icon={AlertCircle}
            title="Bookings couldn’t load"
            body="Today’s schedule and the week-ahead view need bookings to load successfully."
            action={
              <button type="button" onClick={() => void reloadDashboard()} className="tv-btn-secondary">
                Retry
              </button>
            }
          />
        ) : scheduleEvents.length === 0 ? (
          <SupplierEmptyState
            icon={Calendar}
            title={
              scheduleTab === 'today'
                ? todayEmptyCopy.title
                : scheduleTab === 'tomorrow'
                  ? 'Nothing tomorrow'
                  : 'Nothing in the next 7 days'
            }
            body={
              scheduleTab === 'today'
                ? todayEmptyCopy.body
                : scheduleTab === 'tomorrow'
                  ? 'No confirmed tour departures, stay check-ins, or rental collections/returns tomorrow.'
                  : 'No confirmed tour departures, stay check-ins, or rental collections/returns in the coming week.'
            }
            action={
              attentionCount === 0 ? (
                <button
                  type="button"
                  onClick={() => openSupplierCalendar(calendarFocusListingId)}
                  className="tv-btn-secondary"
                >
                  Open calendar
                </button>
              ) : undefined
            }
          />
        ) : (
          <ul className="partner-home__panel">
            {scheduleGroups.map((group) => {
              const b = group.bookings[0];
              if (!b) return null;
              const deskFamily = partnerBookingDeskFamily(b);
              const isRental = deskFamily === 'rental';
              const isStay = deskFamily === 'stay';
              const stay = isStay ? stayRangeFromBooking(b) : null;
              const rentalSnap = isRental ? parseRentalPurchaseSnapshot(b.purchase_snapshot) : null;
              const opsHm = pgTimeToHm(b.start_time) || pgTimeToHm(b.pickup_time) || null;
              const dep = partnerOpsDepartureDisplay(b.purchase_snapshot, opsHm);
              const eventHm =
                isRental
                  ? group.timeHm
                  : deskFamily === 'tour'
                    ? dep.displayHm || group.timeHm
                    : null;
              const pickupMissing =
                deskFamily === 'tour' && group.bookings.some((row) => pickupGaps.some((g) => g.id === row.id));
              const kindLabel = partnerHomeScheduleEventKindLabel(group.kind);
              const timeLabel = isRental
                ? eventHm || kindLabel
                : isStay
                  ? kindLabel
                  : eventHm || '—';
              const listing = listingsById[b.listing_id];
              const dayCapacity = dayCapacityByListingDate[`${b.listing_id}|${group.ymd}`];
              const capacity = partnerHomeDepartureCapacity({
                booking: b,
                listing,
                bookings: supplierBookings,
                dayCapacity: Number.isFinite(dayCapacity) ? dayCapacity : null,
              });
              const fallbackTitle = bookingProductNoun(b);
              const liveOpt =
                deskFamily === 'tour'
                  ? (() => {
                      const opts = materializedBookingOptions(
                        parseListingExtras(listing?.listingExtras as unknown).bookingOptions
                      );
                      return b.booking_option_id
                        ? opts.find((o) => o.id === b.booking_option_id) ?? null
                        : opts[0] ?? null;
                    })()
                  : null;
              const title = displayListingTitleFromPurchase(
                b.purchase_snapshot,
                listingTitlesById[b.listing_id],
                fallbackTitle
              );
              const optionLabel = isRental
                ? rentalSnap?.variantName?.trim() || ''
                : isStay && stay
                  ? `${formatStayNightHuman(stay.checkIn)} → ${formatStayNightHuman(stay.checkOut)}`
                  : displayOptionLabelFromPurchase(
                      b.purchase_snapshot,
                      liveOpt?.name?.trim() || ''
                    );
              const extras = parseListingExtras(listing?.listingExtras as unknown);
              // Phase 1742: Today Meet line honors Pickup planner overrides (Bookings parity).
              const pickupCopy =
                deskFamily === 'tour'
                  ? resolvePartnerPickupCopy({
                      purchaseSnapshot: b.purchase_snapshot,
                      bookingOptionId: b.booking_option_id,
                      specialRequests: b.special_requests,
                      listingMeetingPoint: listing?.meetingPoint,
                      listingPickupInstructions: listing?.pickupInstructions,
                      bookingOptions: isPurchaseSnapshot(b.purchase_snapshot)
                        ? null
                        : materializedBookingOptions(
                            parseListingExtras(listing?.listingExtras as unknown).bookingOptions
                          ),
                    })
                  : null;
              const travelerPickup =
                deskFamily === 'tour'
                  ? travelerPickupAddressFromRecord({
                      snapshot: b.purchase_snapshot,
                      specialRequests: b.special_requests,
                    }).trim()
                  : '';
              const meetingPoint =
                deskFamily === 'tour'
                  ? travelerPickup ||
                    (purchasePickupIsDeferred(b.purchase_snapshot) &&
                    displayFulfillmentFromPurchase(b.purchase_snapshot) === 'pickup'
                      ? 'Pickup pending'
                      : pickupCopy?.meetingPoint || '')
                  : isRental
                    ? (rentalSnap?.pickupAddress ?? '').trim()
                    : '';
              const participantLabel = isRental
                ? formatRentalQuantityLabel(
                    group.bookings.reduce(
                      (sum, row) =>
                        sum + (parseRentalPurchaseSnapshot(row.purchase_snapshot)?.quantity ?? row.guests ?? 1),
                      0
                    ),
                    extras.rental?.category
                  )
                : partnerHomeParticipantLabel(partnerHomeParticipantBreakdown(group.bookings));
              const openBooking = (bookingId: string) =>
                navigateSupplierUrl(
                  partnerBookingDeskPath({
                    bookingId,
                    family: partnerBookingDeskFamily(
                      group.bookings.find((row) => row.id === bookingId) ?? b
                    ),
                  })
                );
              const snap = isPurchaseSnapshot(b.purchase_snapshot) ? b.purchase_snapshot : null;
              const optionId = String(snap?.optionId || b.booking_option_id || '').trim();
              const scheduleId = String(snap?.scheduleId || '').trim();
              return (
                <PartnerHomeScheduleGroupRow
                  key={group.key}
                  timeLabel={timeLabel}
                  dateLabel={
                    scheduleTab === 'week'
                      ? new Date(`${group.ymd}T12:00:00Z`).toLocaleDateString('en-GB', {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          timeZone: 'UTC',
                        })
                      : null
                  }
                  kindLabel={kindLabel}
                  title={title}
                  optionLabel={optionLabel || null}
                  meetLabel={
                    scheduleTab === 'today' && meetingPoint && deskFamily === 'tour'
                      ? meetingPoint
                      : null
                  }
                  bookingCountLabel={partnerHomeBookingCountLabel(group.bookings.length)}
                  participantLabel={participantLabel}
                  capacity={capacity}
                  pickupMissing={pickupMissing}
                  expanded={deskFamily !== 'tour' && expandedScheduleGroup === group.key}
                  guests={
                    deskFamily === 'tour'
                      ? undefined
                      : group.bookings.map((row) => ({
                          id: row.id,
                          name: row.guest_name?.trim() || 'Guest',
                          detail: isRental
                            ? formatRentalQuantityLabel(
                                parseRentalPurchaseSnapshot(row.purchase_snapshot)?.quantity ??
                                  row.guests ??
                                  1,
                                extras.rental?.category
                              )
                            : formatBookingParticipantsLabel(row),
                        }))
                  }
                  onOpen={() => {
                    if (deskFamily === 'tour') {
                      openSupplierCalendar(b.listing_id, {
                        day: group.ymd,
                        category: 'tour',
                        option: optionId || optionLabel || undefined,
                        schedule: scheduleId || undefined,
                        time: eventHm || group.timeHm || undefined,
                      });
                      return;
                    }
                    if (group.bookings.length === 1) {
                      openBooking(b.id);
                      return;
                    }
                    setExpandedScheduleGroup((current) => (current === group.key ? null : group.key));
                  }}
                  onOpenGuest={openBooking}
                />
              );
            })}
          </ul>
        )}
        </div>
      </section>

      {recentBookings.length > 0 && (
        <section className="partner-home-section" aria-label="Recent bookings">
          <SectionHead
            title="Recent bookings"
            action={
              <TextLink onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/bookings`)}>
                View all bookings →
              </TextLink>
            }
          />
          <div className="partner-home-section__body">
            <div className="partner-home__recent-cols" aria-hidden>
              <span>Guest</span>
              <span>Listing</span>
              <span>Date</span>
              <span>Details</span>
              <span>Status</span>
              <span>Paid</span>
            </div>
            <ul className="partner-home__panel">
              {recentBookings.map((b) => {
                // Phase 1792 / Mission 03: show customer paid (sales), not supplier net.
                const deskFamily = partnerBookingDeskFamily(b);
                const rentalSnap =
                  deskFamily === 'rental' ? parseRentalPurchaseSnapshot(b.purchase_snapshot) : null;
                const hasGross = Object.prototype.hasOwnProperty.call(grossByBookingId, b.id);
                const legacyPaid =
                  b.amount_paid != null && Number.isFinite(Number(b.amount_paid))
                    ? Number(b.amount_paid)
                    : null;
                const paid = isCollectedBooking(b)
                  ? hasGross
                    ? grossByBookingId[b.id]
                    : legacyPaid
                  : null;
                const money = paid == null ? null : formatIncomeMoney(paid, b.currency);
                const status = recentBookingStatus(b);
                const statusClass =
                  status.tone === 'ok'
                    ? 'partner-home__status partner-home__status--ok'
                    : status.tone === 'warn'
                      ? 'partner-home__status partner-home__status--warn'
                      : status.tone === 'bad'
                        ? 'partner-home__status partner-home__status--bad'
                        : 'partner-home__status';
                const travelDate = b.booking_date
                  ? formatBookingDateDisplay(b.booking_date)
                  : '—';
                const listingExtras = parseListingExtras(
                  listingsById[b.listing_id]?.listingExtras as unknown
                );
                const detailLabel =
                  deskFamily === 'rental'
                    ? formatRentalQuantityLabel(
                        rentalSnap?.quantity ?? b.guests ?? 1,
                        listingExtras.rental?.category
                      )
                    : deskFamily === 'stay'
                      ? formatBookingParticipantsLabel(b)
                      : formatBookingParticipantsLabel(b);
                const listingTitle = displayListingTitleFromPurchase(
                  b.purchase_snapshot,
                  listingTitlesById[b.listing_id],
                  bookingProductNoun(b)
                );
                return (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() =>
                        navigateSupplierUrl(
                          partnerBookingDeskPath({
                            bookingId: b.id,
                            family: deskFamily,
                          })
                        )
                      }
                      className="partner-home__recent-row lux-flat"
                    >
                      <span className="partner-home__recent-guest">
                        {b.guest_name?.trim() || 'Guest'}
                      </span>
                      <span className="partner-home__recent-product" title={listingTitle}>
                        <span className="partner-home__recent-family">
                          {deskFamily === 'rental' ? 'Rental' : deskFamily === 'stay' ? 'Stay' : 'Tour'}
                        </span>
                        <span className="partner-home__recent-product-title">{listingTitle}</span>
                      </span>
                      <span className="partner-home__recent-meta">{travelDate}</span>
                      <span className="partner-home__recent-meta">{detailLabel}</span>
                      <span className={statusClass}>{status.label}</span>
                      <span className="partner-home__recent-money">{money ?? '—'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      {attentionCount > 0 && (
        <section className="partner-home-section" id="partner-home-attention">
          <SectionHead title="Needs attention" meta={`${attentionCount}`} />
          <div className="partner-home-section__body">
          <ul className="partner-home__panel divide-y divide-slate-100">
            {openCancelCount > 0 && (
              <AttentionItem
                tone="danger"
                title={
                  openCancelCount === 1
                    ? 'Cancellation request'
                    : `${openCancelCount} cancellation requests`
                }
                detail={
                  openCancelCount === 1 && firstCancelBooking
                    ? `${bookingLabel(firstCancelBooking, listingTitlesById)}${
                        firstCancelBooking.guest_name?.trim()
                          ? ` · ${firstCancelBooking.guest_name.trim()}`
                          : ''
                      } · Waiting for traveler response${
                        overdueCancelCount > 0
                          ? ' · Past review window (Traverion does not auto-cancel)'
                          : ''
                      }`
                    : `Waiting for traveler response${
                        overdueCancelCount > 0
                          ? ` · ${overdueCancelCount} past the review window`
                          : ''
                      }`
                }
                onClick={() =>
                  navigateSupplierUrl(
                    partnerBookingDeskPath({
                      family: firstCancelBooking
                        ? partnerBookingDeskFamily(firstCancelBooking)
                        : 'tour',
                      extraSearch: { ops: 'cancel' },
                    })
                  )
                }
              />
            )}
            {overdueCompletionCount > 0 && (
              <AttentionItem
                tone="warn"
                title={
                  overdueCompletionCount === 1
                    ? 'Tour completion overdue'
                    : `${overdueCompletionCount} tour completions overdue`
                }
                detail={
                  firstOverdueCompletion
                    ? `${bookingLabel(firstOverdueCompletion, listingTitlesById)} · Mark the tour completed so earnings can start the 48-hour hold`
                    : 'Scheduled duration alone does not release earnings'
                }
                onClick={() =>
                  navigateSupplierUrl(
                    partnerBookingDeskPath({
                      family: 'tour',
                      bookingId: firstOverdueCompletion?.id,
                    })
                  )
                }
              />
            )}
            {refundDueCount > 0 && (
              <AttentionItem
                tone="danger"
                title={refundDueCount === 1 ? 'Refund due' : `${refundDueCount} refunds due`}
                detail={
                  firstRefund
                    ? `${bookingLabel(firstRefund, listingTitlesById)} · Refund needs Traverion action`
                    : 'Refund needs Traverion action'
                }
                onClick={() =>
                  navigateSupplierUrl(
                    partnerBookingDeskPath({
                      family: firstRefund ? partnerBookingDeskFamily(firstRefund) : 'tour',
                      extraSearch: { ops: 'refund_due' },
                    })
                  )
                }
              />
            )}
            {pickupGaps.length > 0 && (
              <AttentionItem
                tone="warn"
                title={
                  pickupGaps.length === 1
                    ? 'Pickup details missing'
                    : `${pickupGaps.length} bookings missing pickup details`
                }
                detail={
                  firstPickup
                    ? `${bookingLabel(firstPickup, listingTitlesById)}${
                        firstPickup.guest_name?.trim() ? ` · ${firstPickup.guest_name.trim()}` : ''
                      }`
                    : 'Paid bookings need meeting point or pickup copy'
                }
                onClick={() => {
                  const target = pickupGaps[0];
                  const nowMs = Date.now();
                  const day =
                    target && partnerTourMatchesExperienceDayOffset(target, 0, nowMs)
                      ? 'today'
                      : target && partnerTourMatchesExperienceDayOffset(target, 1, nowMs)
                        ? 'tomorrow'
                        : undefined;
                  openSupplierPickup(target?.id, { day, needsOnly: true });
                }}
              />
            )}
            {(unreadMessageCount ?? 0) > 0 && (
              <AttentionItem
                tone="info"
                title={
                  unreadMessageCount === 1
                    ? 'Unread traveler message'
                    : `${unreadMessageCount} unread traveler messages`
                }
                detail={
                  firstUnreadBooking
                    ? `${bookingLabel(firstUnreadBooking, listingTitlesById)}${
                        firstUnreadBooking.guest_name?.trim()
                          ? ` · ${firstUnreadBooking.guest_name.trim()}`
                          : ''
                      }`
                    : 'Open Inbox to reply'
                }
                onClick={() =>
                  openSupplierInbox(firstUnreadBookingId ?? undefined, { unreadOnly: true })
                }
              />
            )}
            {(unreadReviewCount ?? 0) > 0 && (
              <AttentionItem
                tone="info"
                title={
                  unreadReviewCount === 1
                    ? 'New review received'
                    : `${unreadReviewCount} new reviews received`
                }
                detail="Open Reviews to read the latest guest feedback"
                onClick={() => openSupplierReviews()}
              />
            )}
            {(unrepliedReviewCount ?? 0) > 0 && (
              <AttentionItem
                tone="info"
                title={
                  unrepliedReviewCount === 1
                    ? 'Review needs a reply'
                    : `${unrepliedReviewCount} reviews need a reply`
                }
                detail="Respond to written guest feedback"
                onClick={() => openSupplierReviews({ reply: 'unreplied' })}
              />
            )}
            {pendingBookings.length > 0 && (
              <AttentionItem
                tone="warn"
                title={
                  pendingBookings.length === 1
                    ? 'Checkout hold still active'
                    : `${pendingBookings.length} checkout holds still active`
                }
                detail={
                  firstPending
                    ? `${bookingLabel(firstPending, listingTitlesById)} · Holding inventory spots`
                    : 'Holding inventory spots'
                }
                onClick={() =>
                  navigateSupplierUrl(
                    partnerBookingDeskPath({
                      family: firstPending ? partnerBookingDeskFamily(firstPending) : 'tour',
                      extraSearch: { ops: 'unpaid' },
                    })
                  )
                }
              />
            )}
            {draftListingsCount != null && draftListingsCount > 0 && (
              <AttentionItem
                tone="info"
                title={
                  draftListingsCount === 1
                    ? 'Draft listing'
                    : `${draftListingsCount} draft listings`
                }
                detail="Finish and publish when ready"
                onClick={() => navigateSupplierUrl(`${PARTNER_APP_BASE}/listings?filter=draft`)}
              />
            )}
          </ul>
          </div>
        </section>
      )}

    </div>
  );
}
