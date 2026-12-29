import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { supabase } from '../../lib/supabase';
import { formatMoney, appStripeIsTestMode, isStripeTestCheckoutSession } from '../../lib/money';
import { ADMIN_STRIPE_TEST_LABEL, showStripeTestAmountBadge } from '../../lib/traveler-env-presentation';
import { bookingLifecycleLabel } from '../../lib/status-language';
import { partnerPaymentLabel, isPaidPaymentStatus } from '../../lib/payment-states';
import { travelerPublicBookingReference } from '../../lib/public-booking-reference';
import { formatBookingParticipantsLabel } from '../../lib/participant-mix';
import {
  displayBookingContactPhoneFromPurchase,
  displayFulfillmentFromPurchase,
  displayListingTitleFromPurchase,
  displayMeetingPointFromPurchase,
  displayOptionLabelFromPurchase,
  displayPickupInstructionsFromPurchase,
  displayStartTimeFromPurchase,
  formatTravelerDepartureClock,
  displayDepartureTimezoneFromPurchase,
  isPurchaseSnapshot,
} from '../../lib/purchase-snapshot';
import { adminBookingDateLine } from '../../lib/admin-bookings-date-line';
import { customerRequestNotes, guestPhoneFromBookingNotes } from '../../lib/booking-notes';
import { formatBookingContactForDisplay } from '../../lib/listing-booking-contact-phone';
import {
  adminBookingTotalMajor,
  adminPaymentExplanation,
  buildAdminBookingTimeline,
} from '../../lib/admin-booking-ops';
import { fromMinorUnits, toMinorUnits } from '../../lib/commercial-money';
import { adminRoleCanUseOwnerControls, fetchAdminAccess, type AdminStaffRole } from '../../lib/admin-staff-role';
import type { AdminPermission } from '../../lib/admin-team';
import StatusChip, { toneForPaymentLabel } from '../StatusChip';
import NoticeCallout from '../NoticeCallout';
import type { AdminBookingRow } from './AdminBookingsPanel';

type DetailTab = 'overview' | 'payments' | 'activity' | 'actions';

type Detail = {
  booking: AdminBookingRow & {
    special_requests?: string | null;
    cancellation_reason?: string | null;
    cancelled_at?: string | null;
    start_time?: string | null;
    pickup_time?: string | null;
    dispute_status?: string | null;
    dispute_id?: string | null;
  };
  listing: { id: string; title: string | null; image: string | null; city: string | null; supplier_id: string | null } | null;
  supplier: {
    id: string;
    display_name: string | null;
    company_legal_name: string | null;
    contact_phone?: string | null;
    email?: string | null;
  } | null;
  paymentEvents: Array<{
    id: string;
    event_id: string | null;
    event_type: string;
    payment_intent_id: string | null;
    checkout_session_id: string | null;
    amount: number | null;
    currency: string | null;
    created_at: string;
  }>;
  emails: Array<{
    id: string;
    template_key: string;
    channel: string;
    status: string;
    error_message: string | null;
    created_at: string;
  }>;
  cancellations: Array<{
    id: string;
    requested_by: string;
    reason_code: string;
    status: string;
    created_at: string;
    responded_at: string | null;
  }>;
  messages?: Array<{ id: string; sender_role: string; created_at: string }>;
  pickupChanges?: Array<{ id: string; created_at: string; new_address: string | null }>;
  investigation: {
    ok?: boolean;
    snapshot?: {
      gross_minor?: number;
      commission_minor?: number;
      supplier_minor?: number;
      remaining_commission_minor?: number;
      remaining_supplier_minor?: number;
      remaining_gross_minor?: number;
      currency?: string;
      commission_bps?: number;
    } | null;
    refund_instructions?: Array<{
      id: string;
      kind: string;
      status: string;
      amount_minor: number;
      currency: string;
      created_at: string;
    }>;
    holds?: Array<{ id: string; reason_code: string; active: boolean; created_at: string; released_at: string | null }>;
    disputes?: Array<{ id: string; event_type: string; status: string; stripe_event_id?: string; created_at: string }>;
    payout_period?: { status?: string; period_key?: string } | null;
    earning_item?: { amount_minor?: number } | null;
    processing_fee?: { stripe_fee_minor?: number | null; refund_fee_returned_minor?: number | null } | null;
    processing_fee_unavailable?: boolean | null;
  };
};

function copyText(value: string) {
  void navigator.clipboard?.writeText(value);
}

function when(value: string | null | undefined): string {
  if (!value) return 'Time not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function moneyMinor(minor: number | null | undefined, currency: string | null | undefined): string {
  if (typeof minor !== 'number' || !Number.isInteger(minor)) return 'Not on file';
  return formatMoney(fromMinorUnits(minor), currency || 'EUR');
}

function displayPhone(raw: string | null | undefined): string | null {
  const phone = (raw ?? '').trim();
  return phone ? formatBookingContactForDisplay(phone) : null;
}

function payoutStatusLabel(status: string | null | undefined): string {
  const value = (status ?? '').trim().toLowerCase();
  if (!value) return 'Not assigned';
  if (value === 'paid') return 'Paid out';
  if (value === 'ready') return 'Ready for payout';
  if (value === 'held' || value === 'hold') return 'On hold';
  if (value === 'pending') return 'Pending';
  return status ?? 'Not assigned';
}

const TABS: Array<[DetailTab, string]> = [
  ['overview', 'Overview'],
  ['payments', 'Payments'],
  ['activity', 'Activity'],
  ['actions', 'Actions'],
];

export default function AdminBookingDrawer({
  bookingId,
  onClose,
}: {
  bookingId: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<DetailTab>('overview');
  const [role, setRole] = useState<AdminStaffRole | null>(null);
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundKind, setRefundKind] = useState<'full' | 'partial'>('full');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundKey, setRefundKey] = useState('');
  const [refundSaving, setRefundSaving] = useState(false);
  const [refundMessage, setRefundMessage] = useState<string | null>(null);
  const [refundError, setRefundError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await invokeAdminEdgeFunction<Detail>({ action: 'booking_ops_detail', opsBookingId: bookingId });
      if (supabase) {
        const [messages, pickups] = await Promise.all([
          supabase.from('booking_messages').select('id, sender_role, created_at').eq('booking_id', bookingId).order('created_at', { ascending: true }).limit(40),
          supabase.from('booking_pickup_changes').select('id, created_at, new_address').eq('booking_id', bookingId).order('created_at', { ascending: true }).limit(20),
        ]);
        data.messages = (messages.data ?? []) as Detail['messages'];
        data.pickupChanges = (pickups.data ?? []) as Detail['pickupChanges'];
      }
      if (data.supplier?.id && !data.supplier.contact_phone) {
        try {
          const supplierDetail = await invokeAdminEdgeFunction<{ profile?: { contact_phone?: string | null } }>({
            action: 'detail',
            supplierId: data.supplier.id,
          });
          data.supplier = {
            ...data.supplier,
            contact_phone: supplierDetail.profile?.contact_phone ?? data.supplier.contact_phone ?? null,
          };
        } catch {
          /* Production booking detail may not include supplier phone until the admin API is deployed. */
        }
      }
      setDetail(data);
    } catch (e) {
      setDetail(null);
      setError(e instanceof Error ? e.message : 'Could not load this booking');
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void fetchAdminAccess().then((access) => {
      setRole(access.role);
      setPermissions(access.permissions);
    });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const booking = detail?.booking;
  const snapshot = booking?.purchase_snapshot;
  const reference = travelerPublicBookingReference(booking?.public_reference) ?? 'Reference pending';
  const title = booking ? displayListingTitleFromPurchase(snapshot, detail?.listing?.title, 'Listing removed') : '';
  const option = displayOptionLabelFromPurchase(snapshot, null);
  const fulfillment = displayFulfillmentFromPurchase(snapshot);
  const meeting = displayMeetingPointFromPurchase(snapshot, null);
  const pickupInstructions = displayPickupInstructionsFromPurchase(snapshot, null);
  const pickupAddress = isPurchaseSnapshot(snapshot) ? (snapshot.travelerPickupAddress ?? '').trim() : '';
  const showPickup = fulfillment === 'pickup' || Boolean(pickupAddress || pickupInstructions);
  const clock = formatTravelerDepartureClock(
    displayStartTimeFromPurchase(snapshot, booking?.start_time),
    displayDepartureTimezoneFromPurchase(snapshot)
  );
  const customerPhone = booking ? displayPhone(guestPhoneFromBookingNotes(booking.special_requests)) : null;
  const supplierPhone = displayPhone(
    detail?.supplier?.contact_phone ||
      (booking ? displayBookingContactPhoneFromPurchase(snapshot, booking.payment_status) : null)
  );
  const total = booking ? adminBookingTotalMajor(booking) : null;
  const currency = booking?.currency || (isPurchaseSnapshot(snapshot) ? snapshot.currency : null) || 'EUR';
  const lifecycle = booking ? bookingLifecycleLabel(booking.status, booking.payment_status, booking) : '';
  const payLabel = booking ? partnerPaymentLabel(booking) : '';
  const paid = booking ? isPaidPaymentStatus(booking.payment_status) : false;
  const owner = adminRoleCanUseOwnerControls(role);
  const canPrepareRefund = owner || permissions.includes('refunds');
  const canInvestigate = owner || permissions.includes('investigations');
  const timeline = useMemo(() => {
    if (!booking || !detail) return [];
    return buildAdminBookingTimeline({
      createdAt: booking.created_at,
      cancelledAt: booking.cancelled_at,
      status: booking.status,
      paymentEvents: detail.paymentEvents,
      emails: (detail.pickupChanges?.length
        ? detail.emails.filter((row) => !(row.template_key ?? '').toLowerCase().includes('pickup'))
        : detail.emails),
      cancellations: detail.cancellations,
      holds: detail.investigation?.holds,
      disputes: detail.investigation?.disputes,
      refundInstructions: detail.investigation?.refund_instructions,
      messages: detail.messages,
      pickupChanges: detail.pickupChanges,
    });
  }, [booking, detail]);

  const snap = detail?.investigation?.snapshot;
  const paidAmount = booking
    ? booking.original_amount_paid != null
      ? Number(booking.original_amount_paid)
      : booking.amount_paid != null && paid
        ? Number(booking.amount_paid)
        : total
    : null;
  const refundedAmount = booking ? Number(booking.refunded_amount ?? 0) : 0;
  const stripeUrl = booking?.payment_intent_id
    ? `https://dashboard.stripe.com/${
        isStripeTestCheckoutSession(booking.checkout_session_id) || appStripeIsTestMode() ? 'test/' : ''
      }payments/${encodeURIComponent(booking.payment_intent_id)}`
    : null;
  const customerRequests = customerRequestNotes(booking?.special_requests);
  const pickupDeferred =
    !pickupAddress &&
    snapshot &&
    typeof snapshot === 'object' &&
    (snapshot as { travelerPickupDeferred?: unknown }).travelerPickupDeferred === true;
  const mapQuery = pickupDeferred ? '' : pickupAddress || meeting;
  const mapHref = pickupDeferred
    ? null
    : isPurchaseSnapshot(snapshot) && Number.isFinite(snapshot.travelerPickupLat) && Number.isFinite(snapshot.travelerPickupLng)
      ? `https://www.google.com/maps/search/?api=1&query=${snapshot.travelerPickupLat},${snapshot.travelerPickupLng}`
      : mapQuery
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`
        : null;

  const openRefund = (kind: 'full' | 'partial') => {
    setRefundKind(kind);
    setRefundAmount('');
    setRefundReason('');
    setRefundError(null);
    setRefundMessage(null);
    setRefundKey(`admin-refund:${bookingId}:${kind}:${crypto.randomUUID()}`);
    setRefundOpen(true);
  };

  const submitRefund = async () => {
    if (!booking || refundSaving) return;
    setRefundError(null);
    setRefundMessage(null);
    if (refundReason.trim().length < 3) {
      setRefundError('Enter a reason of at least 3 characters.');
      return;
    }
    let amountMinor: number | null = null;
    if (refundKind === 'partial') {
      try {
        amountMinor = toMinorUnits(refundAmount);
      } catch {
        setRefundError('Enter a partial amount with up to two decimal places.');
        return;
      }
      if (amountMinor <= 0) {
        setRefundError('Enter a partial amount greater than zero.');
        return;
      }
    }
    setRefundSaving(true);
    try {
      const result = await invokeAdminEdgeFunction<{ ok?: boolean; status?: string; already?: boolean }>({
        action: 'prepare_refund_instruction',
        investigateBookingId: booking.id,
        refundKind,
        refundAmountMinor: amountMinor,
        refundReason: refundReason.trim(),
        refundIdempotencyKey: refundKey,
      });
      setRefundMessage(
        result.already
          ? 'This refund was already prepared.'
          : 'Refund prepared. The customer has not been refunded yet.'
      );
      setRefundOpen(false);
      await load();
    } catch (e) {
      setRefundError(e instanceof Error ? e.message : 'Could not prepare the refund');
    } finally {
      setRefundSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/30" role="presentation" onMouseDown={onClose}>
      <aside
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-label="Booking details"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="sticky top-0 z-10 border-b border-[#e5e7eb] bg-white px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#073b83]">{reference}</p>
              <p className="mt-0.5 truncate text-[13px] text-[#52525b]">{title}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {lifecycle ? <StatusChip tone={toneForPaymentLabel(lifecycle)}>{lifecycle}</StatusChip> : null}
                {payLabel && payLabel !== lifecycle ? <StatusChip tone={toneForPaymentLabel(payLabel)}>{payLabel}</StatusChip> : null}
              </div>
            </div>
            <button type="button" className="tv-btn-ghost h-9 px-2" onClick={onClose} aria-label="Close booking details">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex gap-1 overflow-x-auto" role="tablist" aria-label="Booking sections">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`h-8 shrink-0 rounded-md px-2.5 text-[13px] font-medium ${tab === id ? 'bg-[#f0f4fa] text-[#073b83]' : 'text-[#52525b]'}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {loading ? <p className="text-sm text-[#71717a]">Loading booking…</p> : null}
          {error ? (
            <NoticeCallout title="Could not open this booking" tone="danger">
              {error}
            </NoticeCallout>
          ) : null}
          {booking && !loading ? (
            <div className="space-y-4 text-[13px] text-[#18181b]">
              {showStripeTestAmountBadge(booking.checkout_session_id) ? (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                  {ADMIN_STRIPE_TEST_LABEL}. This is not a live charge or a live payout.
                </p>
              ) : null}

              {tab === 'overview' ? (
                <>
                  <section className="rounded-lg border border-[#e5e7eb] p-3">
                    <h2 className="text-sm font-semibold">Booking</h2>
                    <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div><dt className="text-[12px] text-[#71717a]">Experience</dt><dd>{title}{option ? ` · ${option}` : ''}</dd></div>
                      <div><dt className="text-[12px] text-[#71717a]">Departure</dt><dd>{adminBookingDateLine(booking)}{clock ? ` · ${clock}` : ''}</dd></div>
                      <div><dt className="text-[12px] text-[#71717a]">Participants</dt><dd>{formatBookingParticipantsLabel(booking)}</dd></div>
                      <div><dt className="text-[12px] text-[#71717a]">Created</dt><dd>{when(booking.created_at)}</dd></div>
                    </dl>
                  </section>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <section className="rounded-lg border border-[#e5e7eb] p-3">
                      <h2 className="text-sm font-semibold">Customer</h2>
                      <dl className="mt-2 space-y-1.5">
                        <div><dt className="text-[12px] text-[#71717a]">Name</dt><dd>{booking.guest_name?.trim() || 'Not provided'}</dd></div>
                        <div>
                          <dt className="text-[12px] text-[#71717a]">Email</dt>
                          <dd className="break-all">{booking.guest_email || 'Not provided'}</dd>
                          {booking.guest_email ? <button type="button" className="font-medium text-[#073b83]" onClick={() => copyText(booking.guest_email || '')}>Copy</button> : null}
                        </div>
                        <div><dt className="text-[12px] text-[#71717a]">Phone</dt><dd>{customerPhone || 'Not on file'}</dd></div>
                      </dl>
                    </section>
                    <section className="rounded-lg border border-[#e5e7eb] p-3">
                      <h2 className="text-sm font-semibold">Supplier</h2>
                      <dl className="mt-2 space-y-1.5">
                        <div><dt className="text-[12px] text-[#71717a]">Name</dt><dd>{detail?.supplier?.display_name || detail?.supplier?.company_legal_name || 'Not on file'}</dd></div>
                        <div><dt className="text-[12px] text-[#71717a]">Email</dt><dd className="break-all">{detail?.supplier?.email || 'Not on file'}</dd></div>
                        <div><dt className="text-[12px] text-[#71717a]">Phone</dt><dd>{supplierPhone || 'Not on file'}</dd></div>
                      </dl>
                    </section>
                  </div>
                  {showPickup || meeting ? (
                    <section className="rounded-lg border border-[#e5e7eb] p-3">
                      <h2 className="text-sm font-semibold">{showPickup ? 'Pickup' : 'Meeting point'}</h2>
                      <div className="mt-2 space-y-1">
                        {showPickup && pickupAddress ? <p>{pickupAddress}</p> : null}
                        {showPickup && !pickupAddress ? <p>{pickupDeferred ? 'Pickup pending' : 'Pickup not provided yet'}</p> : null}
                        {!showPickup && meeting ? <p>{meeting}</p> : null}
                        {pickupInstructions ? <p className="text-[#52525b]">{pickupInstructions}</p> : null}
                        {booking.pickup_time ? <p>Pickup time {booking.pickup_time}</p> : null}
                        {mapHref ? <a className="font-medium text-[#073b83]" href={mapHref} target="_blank" rel="noreferrer">Open map</a> : null}
                      </div>
                    </section>
                  ) : null}
                  {customerRequests ? (
                    <section className="rounded-lg border border-[#e5e7eb] p-3">
                      <h2 className="text-sm font-semibold">Customer requests</h2>
                      <p className="mt-2 whitespace-pre-wrap">{customerRequests}</p>
                    </section>
                  ) : null}
                </>
              ) : null}

              {tab === 'payments' ? (
                <section className="rounded-lg border border-[#e5e7eb] p-3">
                  <h2 className="text-sm font-semibold">Payments</h2>
                  <p className="mt-1 text-[12px] text-[#52525b]">{adminPaymentExplanation(booking)}</p>
                  <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div><dt className="text-[12px] text-[#71717a]">Customer paid</dt><dd className="text-base font-semibold tabular-nums">{paidAmount != null ? formatMoney(paidAmount, currency) : 'Not collected'}</dd></div>
                    <div><dt className="text-[12px] text-[#71717a]">Refunded</dt><dd className="text-base font-semibold tabular-nums">{formatMoney(refundedAmount, currency)}</dd></div>
                    <div><dt className="text-[12px] text-[#71717a]">Commission</dt><dd className="text-base font-semibold tabular-nums">{moneyMinor(snap?.remaining_commission_minor ?? snap?.commission_minor, snap?.currency || currency)}</dd></div>
                    <div><dt className="text-[12px] text-[#71717a]">Supplier earnings</dt><dd className="text-base font-semibold tabular-nums">{moneyMinor(snap?.remaining_supplier_minor ?? snap?.supplier_minor ?? detail.investigation?.earning_item?.amount_minor, snap?.currency || currency)}</dd></div>
                    <div><dt className="text-[12px] text-[#71717a]">Payout status</dt><dd>{payoutStatusLabel(detail.investigation?.payout_period?.status)}</dd></div>
                    <div><dt className="text-[12px] text-[#71717a]">Stripe processing fee</dt><dd className="text-base font-semibold tabular-nums">{
                      detail.investigation?.processing_fee_unavailable ||
                      detail.investigation?.processing_fee?.stripe_fee_minor == null
                        ? 'Unavailable'
                        : moneyMinor(
                            Number(detail.investigation.processing_fee.stripe_fee_minor) -
                              Math.max(0, Number(detail.investigation.processing_fee.refund_fee_returned_minor) || 0),
                            snap?.currency || currency
                          )
                    }</dd></div>
                  </dl>
                  {canInvestigate ? (
                    <div className="mt-3">
                      <button type="button" className="text-[13px] font-medium text-[#073b83]" onClick={() => setBreakdownOpen((open) => !open)}>
                        {breakdownOpen ? 'Hide financial breakdown' : 'Show financial breakdown'}
                      </button>
                      {breakdownOpen ? (
                        <dl className="mt-2 grid gap-2 sm:grid-cols-2 text-[12px]">
                          <div><dt className="text-[#71717a]">Original booking total</dt><dd>{moneyMinor(snap?.gross_minor, snap?.currency || currency)}</dd></div>
                          <div><dt className="text-[#71717a]">Original commission</dt><dd>{moneyMinor(snap?.commission_minor, snap?.currency || currency)}</dd></div>
                          <div><dt className="text-[#71717a]">Original supplier earnings</dt><dd>{moneyMinor(snap?.supplier_minor, snap?.currency || currency)}</dd></div>
                          <div><dt className="text-[#71717a]">Remaining customer amount</dt><dd>{moneyMinor(snap?.remaining_gross_minor, snap?.currency || currency)}</dd></div>
                          <div><dt className="text-[#71717a]">Payout period</dt><dd>{detail.investigation?.payout_period?.period_key || 'Not assigned'}</dd></div>
                        </dl>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {tab === 'activity' ? (
                <section>
                  <h2 className="text-sm font-semibold">Activity</h2>
                  <ol className="mt-3 space-y-3">
                    {timeline.map((event) => (
                      <li key={event.id} className="border-l-2 border-[#e5e7eb] pl-3">
                        <p className="font-medium">{event.label}</p>
                        <p className="text-[12px] text-[#71717a]">{when(event.at)}{event.detail ? ` · ${event.detail}` : ''}</p>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}

              {tab === 'actions' ? (
                <section className="space-y-3">
                  <h2 className="text-sm font-semibold">Actions</h2>
                  <div className="flex flex-wrap gap-2">
                    {detail.listing?.id ? (
                      <a className="tv-btn-secondary inline-flex h-9 items-center px-3 text-[13px]" href={`/tour/${detail.listing.id}`} target="_blank" rel="noreferrer">View listing</a>
                    ) : null}
                    {owner && stripeUrl ? (
                      <a className="tv-btn-secondary inline-flex h-9 items-center px-3 text-[13px]" href={stripeUrl} target="_blank" rel="noreferrer">Open payment</a>
                    ) : null}
                    {canPrepareRefund ? (
                      <>
                        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={!paid} onClick={() => openRefund('full')}>Prepare full refund</button>
                        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={!paid} onClick={() => openRefund('partial')}>Prepare partial refund</button>
                      </>
                    ) : (
                      <p className="text-[12px] text-[#52525b]">Refund preparation is limited to finance and owner accounts.</p>
                    )}
                  </div>
                  <div className="rounded-lg border border-[#e5e7eb] bg-[#fafafa] p-3 text-[13px] text-[#52525b]">
                    <p className="font-medium text-[#18181b]">Not available in Admin</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      <li>Cancel this booking</li>
                      <li>Reschedule this booking</li>
                      <li>Message the customer or supplier from Admin</li>
                    </ul>
                    <p className="mt-2">Use the customer Trips page or the supplier booking desk for those changes.</p>
                  </div>
                  {refundMessage ? <p className="text-[12px]" role="status">{refundMessage}</p> : null}
                  {owner ? (
                    <details className="rounded-md border border-[#e5e7eb] px-3 py-2">
                      <summary className="cursor-pointer text-[13px] font-medium">Technical details</summary>
                      <dl className="mt-2 space-y-1 break-all text-[12px]">
                        <div><dt>Booking id</dt><dd>{booking.id}</dd></div>
                        <div><dt>Checkout session</dt><dd>{booking.checkout_session_id || 'None'}</dd></div>
                        <div><dt>Payment intent</dt><dd>{booking.payment_intent_id || 'None'}</dd></div>
                        <div><dt>Dispute</dt><dd>{booking.dispute_id || booking.dispute_status || 'None'}</dd></div>
                        {(detail.paymentEvents ?? []).map((event) => (
                          <div key={event.id}><dt>{event.event_type}</dt><dd>{event.event_id || event.id}</dd></div>
                        ))}
                      </dl>
                    </details>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
        {refundOpen && booking && canPrepareRefund ? (
          <div className="border-t border-[#e5e7eb] bg-[#fafafa] px-4 py-3">
            <p className="text-sm font-semibold">Prepare {refundKind} refund for {reference}</p>
            <p className="mt-1 text-[12px] text-[#52525b]">
              {refundKind === 'full'
                ? `Full collected amount ${formatMoney(Number(booking.amount_paid ?? 0), currency)}.`
                : 'Enter the partial amount.'}{' '}
              This prepares the refund for review. It does not send money yet.
            </p>
            {refundKind === 'partial' ? (
              <label className="mt-2 block text-[12px]">
                Amount
                <input className="tv-input mt-1" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} inputMode="decimal" />
              </label>
            ) : null}
            <label className="mt-2 block text-[12px]">
              Reason
              <textarea className="tv-input mt-1 min-h-16" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
            </label>
            {refundError ? <p className="mt-2 text-[12px] text-red-800" role="alert">{refundError}</p> : null}
            <div className="mt-2 flex gap-2">
              <button type="button" className="tv-btn-primary h-9 px-3 text-[13px]" disabled={refundSaving} onClick={() => void submitRefund()}>
                {refundSaving ? 'Preparing…' : 'Confirm'}
              </button>
              <button type="button" className="tv-btn-ghost h-9 px-3 text-[13px]" disabled={refundSaving} onClick={() => setRefundOpen(false)}>Back</button>
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
