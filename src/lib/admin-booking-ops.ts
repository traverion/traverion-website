import { isPurchaseSnapshot } from './purchase-snapshot';
import { isCollectedBooking, partnerPaymentLabel, type MoneyBookingRow } from './payment-states';

export type AdminTimelineEvent = {
  id: string;
  at: string | null;
  label: string;
  detail?: string;
};

type PaymentEvent = {
  id: string;
  event_id?: string | null;
  event_type?: string | null;
  created_at?: string | null;
};

type EmailEvent = {
  id: string;
  template_key?: string | null;
  channel?: string | null;
  status?: string | null;
  error_message?: string | null;
  created_at?: string | null;
};

type CancelEvent = {
  id: string;
  requested_by?: string | null;
  status?: string | null;
  created_at?: string | null;
  responded_at?: string | null;
};

type HoldEvent = {
  id?: string;
  reason_code?: string | null;
  active?: boolean;
  created_at?: string | null;
  released_at?: string | null;
};

type DisputeEvent = {
  id?: string;
  event_type?: string | null;
  status?: string | null;
  created_at?: string | null;
};

type RefundInstruction = {
  id?: string;
  kind?: string | null;
  status?: string | null;
  amount_minor?: number | null;
  currency?: string | null;
  created_at?: string | null;
};

function paymentEventLabel(eventType: string): string | null {
  const type = eventType.trim();
  if (!type || type.startsWith('notify_')) return null;
  if (type === 'checkout.session.completed' || type === 'payment_intent.succeeded' || type === 'charge.succeeded') {
    return 'Payment received';
  }
  if (type === 'payment_intent.payment_failed' || type === 'checkout.session.async_payment_failed' || type === 'charge.failed') {
    return 'Payment failed';
  }
  if (type === 'checkout.session.expired') return 'Checkout expired';
  if (type === 'charge.refunded' || type === 'refund.updated' || type === 'refund.created') return 'Refund recorded';
  if (type.startsWith('charge.dispute')) return 'Dispute opened';
  return 'Payment update';
}

function emailLabel(row: EmailEvent): string {
  const status = (row.status ?? '').trim().toLowerCase();
  const template = (row.template_key ?? '').trim().toLowerCase();
  const failed = status === 'failed';
  if (template.includes('confirm') || template.includes('booking_confirmed')) {
    return failed ? 'Confirmation could not be sent' : 'Confirmation sent';
  }
  if (template === 'new_booking') return failed ? 'Supplier could not be notified' : 'Supplier notified';
  if (template === 'guest_message') return failed ? 'Message notification could not be sent' : 'Customer messaged supplier';
  if (template === 'new_booking_message') return failed ? 'Message notification could not be sent' : 'Supplier messaged customer';
  if (template.includes('pickup')) return failed ? 'Pickup update could not be sent' : 'Pickup changed';
  if (template.includes('booking_detail')) return failed ? 'Booking update could not be sent' : 'Booking updated';
  if (status === 'sent') return 'Notification sent';
  if (failed) return 'Notification could not be sent';
  if (status === 'skipped') return 'Notification skipped';
  return 'Notification recorded';
}

function groupTimeline(events: AdminTimelineEvent[]): AdminTimelineEvent[] {
  const grouped: AdminTimelineEvent[] = [];
  for (const event of events) {
    const previous = grouped[grouped.length - 1];
    if (previous && previous.label === event.label) {
      previous.detail = previous.detail || event.detail;
      continue;
    }
    grouped.push({ ...event });
  }
  return grouped;
}

/** Chronological history from stored rows. Missing timestamps stay unset. */
export function buildAdminBookingTimeline(input: {
  createdAt?: string | null;
  cancelledAt?: string | null;
  status?: string | null;
  paymentEvents?: PaymentEvent[];
  emails?: EmailEvent[];
  cancellations?: CancelEvent[];
  holds?: HoldEvent[];
  disputes?: DisputeEvent[];
  refundInstructions?: RefundInstruction[];
  messages?: Array<{ id: string; sender_role?: string | null; created_at?: string | null }>;
  pickupChanges?: Array<{ id: string; created_at?: string | null; new_address?: string | null }>;
}): AdminTimelineEvent[] {
  const events: AdminTimelineEvent[] = [];
  if (input.createdAt) {
    events.push({ id: 'created', at: input.createdAt, label: 'Booking created' });
  }
  for (const row of input.paymentEvents ?? []) {
    const label = paymentEventLabel(row.event_type ?? '');
    if (!label) continue;
    events.push({
      id: `pay-${row.id}`,
      at: row.created_at ?? null,
      label,
    });
  }
  for (const row of input.emails ?? []) {
    events.push({
      id: `mail-${row.id}`,
      at: row.created_at ?? null,
      label: emailLabel(row),
    });
  }
  for (const row of input.messages ?? []) {
    const role = (row.sender_role ?? '').trim().toLowerCase();
    events.push({
      id: `msg-${row.id}`,
      at: row.created_at ?? null,
      label:
        role === 'traveler'
          ? 'Customer messaged supplier'
          : role === 'supplier'
            ? 'Supplier messaged customer'
            : 'Booking message sent',
    });
  }
  for (const row of input.pickupChanges ?? []) {
    events.push({
      id: `pickup-${row.id}`,
      at: row.created_at ?? null,
      label: 'Pickup changed',
      detail: row.new_address?.trim() || undefined,
    });
  }
  for (const row of input.cancellations ?? []) {
    events.push({
      id: `cancel-${row.id}`,
      at: row.created_at ?? null,
      label: row.requested_by === 'supplier' ? 'Supplier requested cancellation' : 'Cancellation requested',
    });
    if (row.responded_at) {
      events.push({
        id: `cancel-response-${row.id}`,
        at: row.responded_at,
        label: 'Cancellation updated',
      });
    }
  }
  if (input.cancelledAt) {
    events.push({ id: 'cancelled', at: input.cancelledAt, label: 'Booking cancelled' });
  }
  for (const row of input.refundInstructions ?? []) {
    events.push({
      id: `refund-${row.id ?? row.created_at ?? 'instruction'}`,
      at: row.created_at ?? null,
      label: 'Refund prepared',
    });
  }
  for (const row of input.disputes ?? []) {
    events.push({
      id: `dispute-${row.id ?? row.created_at ?? row.event_type}`,
      at: row.created_at ?? null,
      label: 'Dispute opened',
    });
  }
  for (const row of input.holds ?? []) {
    events.push({
      id: `hold-${row.id ?? row.created_at}`,
      at: row.created_at ?? null,
      label: 'Payout hold placed',
    });
    if (row.released_at) {
      events.push({
        id: `hold-release-${row.id ?? row.released_at}`,
        at: row.released_at,
        label: 'Payout hold released',
      });
    }
  }
  if ((input.status ?? '').trim().toLowerCase() === 'confirmed' && !events.some((event) => event.label === 'Payment received')) {
    events.push({
      id: 'confirmed-status',
      at: null,
      label: 'Booking confirmed',
    });
  }
  return groupTimeline(events.sort((a, b) => {
    if (!a.at && !b.at) return 0;
    if (!a.at) return 1;
    if (!b.at) return -1;
    return a.at.localeCompare(b.at);
  }));
}

export function adminBookingTotalMajor(booking: {
  amount_paid?: number | string | null;
  purchase_snapshot?: unknown;
}): number | null {
  if (isPurchaseSnapshot(booking.purchase_snapshot) && typeof booking.purchase_snapshot.totalAmount === 'number') {
    return booking.purchase_snapshot.totalAmount;
  }
  const paid = Number(booking.amount_paid ?? NaN);
  return Number.isFinite(paid) && paid > 0 ? paid : null;
}

/** Amount caption for the list. Collected money is the only case labeled Paid. */
export function adminBookingAmountCaption(booking: MoneyBookingRow): string {
  const label = partnerPaymentLabel(booking);
  if (label === 'Paid' && isCollectedBooking(booking)) return 'Paid';
  if (label === 'Refund due') return 'Collected · refund due';
  if (label === 'Refunded') return 'Refunded';
  if (label === 'No refund') return 'Collected · no refund';
  if (label === 'Payment failed') return 'Not collected';
  if (label === 'Hold expired' || label === 'Checkout expired') return 'Checkout expired';
  if (label === 'Checkout hold' || label === 'Payment pending') return 'Not collected';
  return label;
}

export function adminPaymentExplanation(booking: MoneyBookingRow): string {
  const label = partnerPaymentLabel(booking);
  if (label === 'Payment failed') {
    return 'Payment was not collected. This is not a confirmed booking and it is not supplier revenue.';
  }
  if (label === 'Hold expired' || label === 'Checkout expired') {
    return 'Checkout expired before payment. The booking was not reserved.';
  }
  if (label === 'Checkout hold' || label === 'Payment pending') {
    return 'Payment is not collected yet. The booking is reserved only after payment succeeds.';
  }
  if (label === 'Refund due') {
    return 'Payment was collected and a refund is still due.';
  }
  if (label === 'Refunded') return 'This payment has been refunded.';
  if (label === 'Paid') return 'The customer payment was collected. Supplier payout happens later.';
  return label;
}
