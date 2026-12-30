/**
 * Booking proof is the paid booking row (My bookings / confirmation page).
 * Resend is blocked until a valid key exists — never claim an email was sent.
 */

import { bookingIsCancelledTrip, travelerBookingNeedsPayNow } from './trip-views';
import { unpaidCheckoutSessionIsLive } from './booking-hold';
import {
  isPaidPaymentStatus,
  normalizePaymentStatus,
  travelerPaymentLabel,
  customerPaymentStatusLabel,
  customerRefundExplanation,
  type MoneyBookingRow,
} from './payment-states';

export const BOOKING_CONFIRMATION_EMAIL_DISCLAIMER =
  'My bookings is your confirmation. If an email arrives, keep it for your records — Traverion does not treat email delivery as booking proof.';

/**
 * Shared honesty phrase for **payment-critical** surfaces until live money.
 * Do not use on homepage/marketing browse — see `traveler-env-presentation.ts` + Test mode banner.
 * Keep short, human, and unambiguous: the traveler must not think a test charge is real.
 */
export const STRIPE_TEST_UNTIL_LIVE = 'test-mode payment (no real charge)';

/** Empty reviews on tour/stay listing pages — guests review after a completed booking. */
export const LISTING_REVIEWS_EMPTY_COPY =
  'No reviews yet. Guests can write one after a completed booking.';

export type BookingConfirmationPhase =
  | 'cancelled'
  | 'confirmed'
  | 'confirming'
  | 'needs_pay'
  | 'received';

/** Post-checkout screen phase — cancelled must never read as Booking confirmed. */
export function bookingConfirmationPhase(
  b: MoneyBookingRow & { approval_status?: string | null },
  nowMs: number = Date.now()
): BookingConfirmationPhase {
  if (bookingIsCancelledTrip(b)) return 'cancelled';
  if (isPaidPaymentStatus(b.payment_status)) return 'confirmed';
  // Compensation refund keeps a confirmed reservation. Payment is refunded separately.
  if (
    normalizePaymentStatus(b.payment_status) === 'refunded' &&
    String(b.status ?? '').trim().toLowerCase() !== 'cancelled'
  ) {
    return 'confirmed';
  }

  const pay = normalizePaymentStatus(b.payment_status);
  // Request-to-Book: authorized is not confirmed. Host accepted → capture still settling.
  if (pay === 'authorized') {
    const approval = String(b.approval_status ?? '').trim().toLowerCase();
    if (approval === 'accepted') return 'confirming';
    return 'received';
  }

  // Phase 1335: expired Stripe sessions are Pay now, not “still confirming”.
  // Live unpaid Instant Book sessions stay confirming (success redirect; webhook may lag).
  // Instant Book pending does not reserve inventory — unpaidCheckoutSessionIsLive is session TTL only.
  if (travelerBookingNeedsPayNow(b)) {
    if (pay === 'pending' || pay === '') {
      const hasSessionMeta = Boolean(b.hold_expires_at || b.created_at);
      if (!hasSessionMeta || unpaidCheckoutSessionIsLive(b, nowMs)) {
        return 'confirming';
      }
    }
    return 'needs_pay';
  }

  if (pay === 'pending' || pay === '') return 'confirming';
  return 'received';
}

/** Infrastructure failure after a row is loaded — keep last booking truth (Trips keep-prior parity). */
export function confirmationLoadErrorShouldSurface(hasBookingRow: boolean): boolean {
  return !hasBookingRow;
}

export const BOOKING_CONFIRMATION_NEEDS_PAY_TITLE = 'Payment not completed';

export const BOOKING_CONFIRMATION_NEEDS_PAY_BODY =
  'Checkout expired or did not finish. You were not charged for a completed booking. Use Pay now to open checkout again, or manage the booking from My bookings.';

export function bookingConfirmationCancelledBody(b: MoneyBookingRow): string {
  const explanation = customerRefundExplanation(b);
  if (explanation) return `This booking is cancelled. ${explanation}`;
  const pay = travelerPaymentLabel(b);
  if (pay === 'No refund') {
    return 'This booking is cancelled. No refund applies for this cancellation.';
  }
  return 'This booking is cancelled. Open My bookings for the current status.';
}

/** Post-checkout “What happens next” for cancelled bookings — must match payment label, not always Refund due. */
export function bookingConfirmationCancelledNextStep(b: MoneyBookingRow): string {
  const pay = travelerPaymentLabel(b);
  if (pay === 'Refund due' || pay === 'Refund processing' || pay === 'Refund delayed' || pay === 'Refunded') {
    return `Manage this booking from My bookings. Refund status: ${customerPaymentStatusLabel(pay)}.`;
  }
  if (pay === 'No refund') {
    return 'Manage this booking from My bookings — no refund applies for this cancellation.';
  }
  return 'Manage this booking from My bookings — no payment was collected for a completed booking.';
}

/** Stay listing / checkout panel: My bookings is durable; email may arrive but is not proof (paid notify exists). */
export const STAY_LISTING_CONFIRMATION_NOTE =
  `After you pay, the stay appears in My bookings. ${BOOKING_CONFIRMATION_EMAIL_DISCLAIMER}`;

/**
 * Phase 1514: Check-in & check-out heading must not imply published times
 * when the host left them blank (browser Stay PDP showed only the My bookings note).
 */
export function stayCheckInOutMissingCopy(params: {
  checkInTime?: string | null;
  checkOutTime?: string | null;
}): string | null {
  const checkIn = (params.checkInTime ?? '').trim();
  const checkOut = (params.checkOutTime ?? '').trim();
  if (!checkIn && !checkOut) {
    return 'This host has not published check-in or check-out times yet.';
  }
  if (!checkIn) return 'Check-in time is not published yet.';
  if (!checkOut) return 'Check-out time is not published yet.';
  return null;
}

/** Tour listing booking panel: My bookings is durable; email may arrive but is not proof (paid notify exists). */
export const TOUR_LISTING_CONFIRMATION_NOTE =
  `After you pay, the tour appears in My bookings. ${BOOKING_CONFIRMATION_EMAIL_DISCLAIMER}`;

/** Checkout contact step: always honest about email, including when not signed in. */
export function bookingContactIntroCopy(signedInWithEmail: boolean): string {
  const details =
    'Your details are stored on the booking. You are not charged on this page — payment happens on the next step.';
  const account = signedInWithEmail
    ? ' Email is fixed to your account so this booking stays on your bookings.'
    : '';
  return `${details}${account} ${BOOKING_CONFIRMATION_EMAIL_DISCLAIMER}`;
}

export const BOOKING_CONTACT_EMAIL_FIELD_NOTE =
  'This email is for the booking record in My bookings — not a separate confirmation channel.';

/** Checkout pay step: confirmation is My bookings / Booking confirmed; email may arrive but is not proof. */
export function bookingPayConfirmAfterPayCopy(holdMinutes: number): string {
  return (
    `After Traverion confirms payment, your booking shows as confirmed with your reference. Manage it from My bookings. ` +
    `${BOOKING_CONFIRMATION_EMAIL_DISCLAIMER} ` +
    `Inventory is reserved only after payment succeeds. If you leave checkout without paying, the checkout window closes after ${holdMinutes} minutes and nothing is charged.`
  );
}

/** Returned from Stripe without paying — nothing was booked, so nothing was emailed. */
export const STRIPE_CHECKOUT_CANCELLED_NO_EMAIL =
  'No confirmation email is sent for an unfinished checkout.';

export const STRIPE_CHECKOUT_CANCELLED_TOUR_COPY =
  `Checkout was cancelled. You were not charged. ${STRIPE_CHECKOUT_CANCELLED_NO_EMAIL} If checkout is still open in My bookings, use Pay now to finish — you do not need to start over. Spots were not reserved.`;

export const STRIPE_CHECKOUT_CANCELLED_STAY_COPY =
  `Checkout was cancelled and no payment was taken. ${STRIPE_CHECKOUT_CANCELLED_NO_EMAIL} If checkout is still open in My bookings, use Pay now to finish — you do not need to choose dates again unless the checkout window already closed. Dates were not reserved.`;

export const STRIPE_CHECKOUT_CANCELLED_RENTAL_COPY =
  `Checkout was cancelled. You were not charged. ${STRIPE_CHECKOUT_CANCELLED_NO_EMAIL} If checkout is still open in My bookings, use Pay now to finish — you do not need to pick pickup and return again unless the checkout window already closed. Inventory was not reserved.`;

/** Auth/SMTP confirmation request — do not claim inbox delivery as proven. */
export const AUTH_CONFIRMATION_EMAIL_REQUESTED =
  'Confirmation link requested. Look for mail from Traverion if delivery succeeds. This message is not proof the email arrived.';

/** Partner settings verification resend — same honesty as traveler Auth. */
export const PARTNER_VERIFICATION_EMAIL_REQUESTED =
  'Verification link requested. Look for mail from Traverion if delivery succeeds. This message is not proof the email arrived.';

/** Password reset request — Auth SMTP may deliver; UI must not claim inbox proof. */
export const AUTH_PASSWORD_RESET_REQUESTED = (email: string) =>
  `If an account exists for ${email}, a password-reset link was requested. Look for mail from Traverion if delivery succeeds. This message is not proof the email arrived.`;

/** Partner Inbox / booking thread: Resend is blocked — do not claim the traveler was emailed. */
export const PARTNER_INBOX_MESSAGE_DELIVERY_NOTE =
  'Messages are saved on this booking in Traverion. We do not treat email delivery as proof the traveler saw them.';

/** Traveler My bookings thread: Resend is blocked — do not claim the host was emailed. */
export const TRAVELER_BOOKING_THREAD_DELIVERY_NOTE =
  'Messages are saved on this booking in Traverion. We do not treat email delivery as proof the host saw them.';

/** Partner business verification while Resend is blocked — status is this page, not mail. */
export const PARTNER_BUSINESS_REVIEW_STATUS_NOTE =
  'Traverion is reviewing your submission. Payout bank details are verified separately. Status updates appear on this page — Traverion does not treat email as the decision.';

/** Partner payout verification while Resend is blocked — status is this page, not mail. */
export const PARTNER_PAYOUT_REVIEW_STATUS_NOTE =
  'Traverion is reviewing your bank details. Status updates appear on this page — Traverion does not treat email as the decision.';

/** Partner Listings gate when business is under review — status in Settings, not mail. */
export const PARTNER_LISTINGS_BUSINESS_REVIEW_NOTE =
  'Your business details are under review. You can still add or update IBAN and BIC in Income settings. Publishing requires both business verification and payout verification. Status updates appear in Settings — Traverion does not treat email as the decision.';

/** Partner Listings gate when payout is under review — status in Settings, not mail. */
export const PARTNER_LISTINGS_PAYOUT_REVIEW_NOTE =
  'Your bank details are under review. After Traverion verifies your payout, you can publish (business must already be verified). Status updates appear in Settings — Traverion does not treat email as the decision.';

/** Partner Money page — payouts are manual; status here, not mail. */
export const PARTNER_MONEY_PAYOUT_STATUS_NOTE =
  'Payout status appears here and in Settings. Transfers run only after Traverion enables payouts.';

/** Partner onboarding — bank details are for future payouts, not an automatic post-booking transfer. */
export const PARTNER_ONBOARDING_PAYOUT_STEP_NOTE =
  'Bank details for when payouts are enabled.';

/** Partner onboarding intro — verification gates publish; filling steps alone is not “live”. */
export const PARTNER_ONBOARDING_INTRO_NOTE =
  'Complete business, payouts, and a first listing. Both verifications must pass before you can publish.';

/** Partner onboarding step 03 / Listings empty — draft anytime; publish needs verification. */
export const PARTNER_FIRST_LISTING_STEP_NOTE =
  'A tour or stay with photos and price. Draft anytime; publishing needs verification.';

/** Partner marketing landing — List step; same verification gate as onboarding. */
export const PARTNER_LANDING_LIST_NOTE =
  'Create a tour or a stay with photos, price, and the rules guests need. Draft anytime; publishing needs Traverion business and payout verification.';

/** Listing quality tip when still draft — do not say “publish when ready” alone. */
export const LISTING_QUALITY_PUBLISH_TIP =
  'Publishing needs Traverion business and payout verification, then travelers can book on the main site.';

/**
 * Supplier welcome email step 2 — keep in sync with notify-supplier-event supplier_welcome body.
 * Do not say “publish when you are ready” as if verification were optional.
 */
export const SUPPLIER_WELCOME_LISTING_STEP_NOTE =
  'Create your first listing (draft anytime). Publishing needs Traverion business and payout verification.';

/** Partner Settings — threshold gates preparation; never implies a bank transfer by itself. */
export const PARTNER_PAYOUT_THRESHOLD_HINT =
  'Minimum balance before a payout is prepared (preference only).';

/** Traveler My bookings / confirmation — unpaid checkout CTA while Stripe session opens. */
export const TRAVELER_OPENING_CHECKOUT_CTA = 'Opening checkout…';

/** Traveler My bookings / confirmation — pay CTA while Stripe is still in TEST mode. */
export const TRAVELER_PAY_NOW_TEST_CTA = 'Pay now · test mode';

/** Traveler My bookings — Pay now after the unpaid Stripe checkout window closed. */
export const TRAVELER_HOLD_EXPIRED_PAY_NOW_NOTE =
  'Checkout ended before payment. Inventory was never reserved. Pay now opens a new checkout if the selection is still available.';

/** Tour / stay sticky + booking card — continue into checkout (Stripe TEST disclosed beside CTA). */
export const TRAVELER_CONTINUE_TEST_CTA = 'Continue to checkout';

/** Traveler My bookings — self-cancel is immediate, not a host-approval “request”. */
export const TRAVELER_SELF_CANCEL_CTA = 'Cancel booking';

/** Traveler My bookings — after free-cancel deadline / non-refundable (paid). */
export const TRAVELER_SELF_CANCEL_DEADLINE_PASSED_TITLE = 'Cancellation deadline passed';

/** Traveler My bookings — nudge to existing booking Messages after deadline. */
export const TRAVELER_SELF_CANCEL_CONTACT_OPERATOR_NOTE =
  'Guest-initiated cancellation is no longer available for this booking. Contact the operator from Messages to discuss your situation.';

/** Traveler My bookings — success after self-cancel with refund due. */
export const TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE =
  'Your booking has been cancelled. A refund is due.';

/** Traveler My bookings — success after self-cancel with no refund (unpaid / legacy). */
export const TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND =
  'Booking cancelled. No refund applies for this cancellation. Open Cancelled to see it.';

/** Traveler My bookings — cancel an unpaid / failed Pay now hold (no money collected). */
export const TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA = 'Cancel checkout';

/** Traveler My bookings — success after cancelling unpaid checkout. */
export const TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS =
  'Checkout cancelled. No payment was collected. Open Cancelled if you need the record.';

/** Traveler My bookings — sheet body for unpaid checkout cancel. */
export const TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY =
  'No payment was collected for this checkout. Cancelling removes it from Upcoming and frees the hold.';

/** System thread after traveler cancels unpaid checkout — keep in sync with cancel_booking_as_traveler. */
export const TRAVELER_CANCEL_UNPAID_CHECKOUT_SYSTEM_MESSAGE =
  'Traveler cancelled an unpaid checkout. No payment was collected.';

/** Supplier notify fieldDiff after traveler cancels unpaid checkout. */
export const TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_DIFF =
  'Unpaid checkout cancelled — no payment was collected.';

/** Traveler cancel email footer when no Stripe money was collected — keep in sync with notify-customer-booking. */
export const TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_FOOTER =
  'This was an unpaid checkout. No payment was collected. My bookings keeps the cancelled record if you need it.';

/**
 * Phase 1726: traveler cancel email footer when refund_choice is no_refund.
 * Keep in sync with notify-customer-booking booking_cancelled footer.
 */
export const TRAVELER_CANCEL_NO_REFUND_EMAIL_FOOTER =
  'No refund applies for this cancellation. My bookings keeps the cancelled record if you need it.';

/** Partner notify-supplier-event for traveler cancel of unpaid checkout — keep in sync with notify-supplier-event. */
export const SUPPLIER_BOOKING_CANCELLED_UNPAID_NOTIFY_SUB =
  'The traveler cancelled an unpaid checkout. No payment was collected. The hold is released; nothing is Refund due. Check Bookings if you need the record.';

/** Traveler My bookings — success after accepting host cancel request. */
export const TRAVELER_ACCEPT_CANCEL_SUCCESS =
  'You accepted the cancellation. Your booking has been cancelled. A refund is due.';

/** Traveler My bookings — success after declining host cancel request. */
export const TRAVELER_DECLINE_CANCEL_SUCCESS =
  'You declined the cancellation. This booking stays active in My bookings.';

/** Partner listing editor final step — publish needs verification; draft anytime. */
export const PARTNER_LISTING_PUBLISH_STEP_NOTE =
  'Publish runs a final check. Going live needs Traverion business and payout verification. Save as draft stores progress without going live. Promotional discounts are under Offers in Account.';

/** Partner listing editor final step title when still draft. */
export const PARTNER_LISTING_PUBLISH_STEP_TITLE = 'Publish or keep a draft';

/** Partner cancellation: Resend is blocked — do not claim the traveler was emailed. */
export const PARTNER_CANCELLATION_REQUEST_DELIVERY_NOTE =
  'The cancellation appears on the traveler’s My bookings. Traverion does not treat email delivery as proof they saw it.';

/**
 * Partner cancel modal — traveler refund is due, not already paid out.
 * Stays queue immediately. Tours queue at or after the official start.
 * Before that, the traveler chooses and no Stripe refund is submitted.
 * Rentals are reviewed and are not submitted automatically.
 */
export const PARTNER_CANCEL_REQUEST_REFUND_POLICY =
  'Traveler refund: a full refund is due when you cancel. Stays are submitted to Stripe when a refund is due. Tours are submitted at or after the scheduled start; before the start the traveler chooses and the refund is not submitted yet. Rental refunds are reviewed by Traverion and are not submitted automatically. Status becomes Refunded only after Stripe confirms.';

/** Partner cancel modal title consequences. */
export const PARTNER_CANCEL_IMMEDIATE_TITLE = 'Cancel this booking';

/** Partner cancel modal — immediate cancel (no traveler approval). */
export const PARTNER_CANCEL_IMMEDIATE_SUBTITLE =
  'This cancels the booking immediately. The traveler does not need to accept. A full refund is due.';

/** Traveler cancellation response: Resend is blocked — do not claim the host was emailed. */
export const TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE =
  'Your response is saved on this booking. Traverion does not treat email delivery as proof the host saw it.';

/** Traveler self-cancel sheet: Resend is blocked — do not claim the host was emailed. */
export const TRAVELER_SELF_CANCEL_DELIVERY_NOTE =
  'If you cancel, the host sees it on their Bookings. Traverion does not treat email delivery as proof they saw it.';

/**
 * Traveler self-cancel when inside free-cancel window — refund is due, not already paid out.
 * Do not say “you should receive a full refund” as if Stripe already moved money.
 */
export const TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY =
  'A refund is due under the cancellation window. After you confirm, Traverion can start it. My bookings shows Refund pending only after it starts, and Refund completed only after Traverion confirms it.';

/** Email / notify fieldDiff after traveler self-cancel with a refund due. */
export const TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND =
  'Cancelled — a refund is due';

/** Email / notify fieldDiff after traveler self-cancel with no refund. */
export const TRAVELER_SELF_CANCEL_EMAIL_DIFF_NO_REFUND =
  'Cancelled — no refund for this traveler-initiated cancellation';

/**
 * Traveler accepting a host cancellation request — same Refund due honesty.
 * Do not promise an automatic payout as if money already moved.
 */
export const TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY =
  'If you accept, this booking is cancelled and a refund is due. Traverion starts the refund after you accept. Refund completed appears only after Traverion confirms it, and the booking does not cancel if you do nothing';

/** System thread after traveler accepts host cancel — Refund due honesty. */
export const TRAVELER_ACCEPT_CANCEL_SYSTEM_MESSAGE =
  'Traveler accepted the cancellation. This booking is cancelled. A full refund has been queued with Stripe. Status updates when Stripe confirms the refund.';

/** System thread after traveler self-cancel with refund due — keep in sync with cancel_booking_as_traveler. */
export const TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND =
  'Traveler cancelled this booking. A refund has been queued with Stripe. Status updates when Stripe confirms the refund.';

/** Traveler thread display. Stored cancellation messages stay unchanged. */
export function presentTravelerSystemMessage(body: string): string {
  return body
    .split('A full refund has been queued with Stripe. Status updates when Stripe confirms the refund.')
    .join('A refund is being processed by Traverion.')
    .split('A refund has been queued with Stripe. Status updates when Stripe confirms the refund.')
    .join('A refund is being processed by Traverion.');
}

/** System thread after traveler self-cancel with no refund — keep in sync with cancel_booking_as_traveler. */
export const TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_NO_REFUND =
  'Traveler cancelled this booking. No refund applies for this traveler-initiated cancellation.';

/**
 * Partner notify-supplier-event for traveler self-cancel (booking_cancelled).
 * Keep in sync with supabase/functions/notify-supplier-event HTML subcopy.
 * Fallback when refund_choice is unknown; prefer FULL_REFUND / NO_REFUND variants.
 */
export const SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB =
  'The traveler cancelled this booking. When a refund applies, tours and stays are submitted to Stripe automatically. Rental refunds are reviewed by Traverion and are not submitted automatically. Status becomes Refunded only after Stripe confirms. Inventory is released; check Bookings and Income.';

/**
 * Phase 1724: partner cancel notify when booking.refund_choice is full_refund.
 * Keep in sync with notify-supplier-event booking_cancelled HTML subcopy.
 * Never claim the refund has completed before Stripe confirms it.
 */
export const SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB =
  'The traveler cancelled this booking. A full refund is due. For tours and stays Traverion submits it to Stripe automatically. Rental refunds are reviewed by Traverion and are not submitted automatically. Status becomes Refunded only after Stripe confirms. Inventory is released; check Bookings and Income.';

/**
 * Phase 1724: partner cancel notify when booking.refund_choice is no_refund.
 * Keep in sync with notify-supplier-event booking_cancelled HTML subcopy.
 */
export const SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB =
  'The traveler cancelled this booking. No refund applies for this traveler-initiated cancellation. Inventory is released; check Bookings.';

/**
 * Partner notify after host saves schedule — do not claim the guest was emailed.
 * Keep in sync with supabase/functions/notify-supplier-event host_schedule_updated copy.
 */
export const SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB =
  'You just updated start or pickup times for this booking. Below is a record of what changed. The guest sees the update in My bookings; Traverion does not treat email delivery as proof they saw it.';

/**
 * Partner notify after guest updates notes — Bookings is durable; do not treat email as proof.
 * Keep in sync with notify-supplier-event guest_message when fieldDiffs are present.
 */
export const SUPPLIER_GUEST_DETAILS_UPDATED_NOTIFY_SUB =
  'A guest changed notes or meeting / place-of-stay information. Compare previous vs new values below. Bookings is the durable record; Traverion does not treat email delivery as proof you saw the update.';

/**
 * Partner notify for Inbox guest → host message — Inbox/Bookings durable.
 * Keep in sync with notify-supplier-event guest_message when fieldDiffs are absent.
 */
export const SUPPLIER_GUEST_INBOX_MESSAGE_NOTIFY_SUB =
  'A guest posted a message on this booking. Open Inbox or Bookings — Traverion does not treat email delivery as proof you saw it.';

/**
 * Partner notify when booking details change — Bookings is durable.
 * Keep in sync with notify-supplier-event booking_detail_changed subcopy.
 */
export const SUPPLIER_BOOKING_DETAIL_CHANGED_NOTIFY_SUB =
  'Details changed for a booking — review in Bookings. Traverion does not treat email delivery as proof you saw the update.';

/**
 * Partner notify for a new review — Reviews is durable.
 * Keep in sync with notify-supplier-event new_review subcopy.
 */
export const SUPPLIER_NEW_REVIEW_NOTIFY_SUB =
  'A traveler published a review on Traverion. Open Reviews in the partner portal to read it and reply — Traverion does not treat email delivery as proof you saw it.';

/**
 * Partner notify for a new paid booking — Bookings is durable.
 * Keep in sync with notify-supplier-event new_booking (paid) subcopy.
 */
export const SUPPLIER_NEW_BOOKING_PAID_NOTIFY_SUB =
  'A traveler completed payment online. The booking is confirmed — review details in Bookings. Traverion does not treat email delivery as proof you saw this booking.';

/**
 * Partner notify for a new unpaid/pending booking — do not imply the partner collects Stripe.
 * Keep in sync with notify-supplier-event new_booking (non-paid) subcopy.
 */
export const SUPPLIER_NEW_BOOKING_PENDING_NOTIFY_SUB =
  'A traveler has a booking on your listing. Open Bookings to review details. If payment is still pending, the traveler completes checkout on Traverion — Traverion does not treat email delivery as proof you saw this booking.';

/**
 * Partner notify when traveler declines cancel — Bookings is durable.
 * Keep in sync with notify-supplier-event cancellation_declined subcopy.
 */
export const SUPPLIER_CANCELLATION_DECLINED_NOTIFY_SUB =
  'The traveler declined your cancellation request. The booking stays active. Open Bookings — Traverion does not treat email delivery as proof you saw this update.';

/**
 * Phase 1733: partner notify after Stripe full refund (charge.refunded).
 * Keep in sync with notify-supplier-event refund_completed HTML subcopy.
 */
export const SUPPLIER_REFUND_COMPLETED_NOTIFY_SUB =
  'Stripe recorded a full refund for this booking. Payment status is Refunded. Collected earnings for this booking were reversed. Check Bookings and Income — Traverion does not treat email delivery as proof you saw this.';

/**
 * Partner notify after Traverion submits a Stripe refund and before Stripe confirms it.
 * Keep in sync with notify-supplier-event refund_initiated HTML subcopy.
 */
export const SUPPLIER_REFUND_INITIATED_NOTIFY_SUB =
  'A refund was submitted to Stripe for this booking. Bookings will show Refunded when Stripe confirms the refund. Earnings were already reversed on cancel.';

/** Paid confirmation UI — My bookings is durable; do not imply host follow-up arrives by email. */
export const BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE =
  'Watch My bookings for schedule, meeting, or arrival updates from the host.';

/**
 * Paid confirmation email footer — My bookings is durable; do not imply host follow-up is by email.
 * Keep in sync with notify-customer-booking booking_confirmed_paid footerNote.
 */
export const BOOKING_CONFIRMED_PAID_FOLLOWUP_NOTE =
  'Watch My bookings for schedule or meeting updates from the host. Traverion does not treat email delivery as proof you received a notice.';

/**
 * Paid confirmation receipt line — My bookings is durable; email may not arrive.
 * Keep in sync with notify-customer-booking booking_confirmed_paid receipt cell.
 */
export const BOOKING_CONFIRMED_PAID_RECEIPT_LINE =
  'Charged for this tour. My bookings is the durable receipt — keep this email if it arrives.';

/** Keep in sync with notify-customer-booking receipt cell. */
export function paidConfirmationReceiptLine(listingKind?: string | null): string {
  const stay = String(listingKind ?? '').trim().toLowerCase() === 'stay';
  return stay
    ? 'Charged for this stay. My bookings is the durable receipt — keep this email if it arrives.'
    : BOOKING_CONFIRMED_PAID_RECEIPT_LINE;
}

/**
 * Phase 1579: paid stay × nightly caption only when nights × nightly (+ cleaning)
 * reconciles to amount_paid. Do not use 1564 occupancy nights for money copy when
 * range was healed longer than the Stripe charge.
 */
export function stayConfirmationPaidNightlyBreakdown(params: {
  /** MoneyBookingRow may store amount_paid as string from PostgREST. */
  amountPaid: number | string | null | undefined;
  nightlyAmount: number | string | null | undefined;
  cleaningFee?: number | string | null;
  /** Prefer column/snapshot nights that reconcile; occupancy nights are last resort. */
  candidateNights: Array<number | null | undefined>;
}): { nights: number } | null {
  const paid = Number(params.amountPaid);
  const nightly = Number(params.nightlyAmount);
  if (!Number.isFinite(paid) || paid < 0 || !Number.isFinite(nightly) || nightly <= 0) return null;
  const cleaning = Number(params.cleaningFee ?? 0);
  const cleaningOk = Number.isFinite(cleaning) && cleaning >= 0 ? cleaning : 0;
  for (const raw of params.candidateNights) {
    const nights = Math.floor(Number(raw ?? NaN));
    if (!Number.isFinite(nights) || nights < 1) continue;
    const expected = Math.round((nightly * nights + cleaningOk) * 100) / 100;
    if (Math.abs(expected - paid) <= 0.02) return { nights };
  }
  return null;
}

/**
 * Phase 1580: confirmation Stay-dates night subtitle — align with 1579 paid
 * breakdown when present; omit occupancy nights when paid+nightly cannot
 * reconcile to amount_paid (do not contradict the money block).
 */
export function confirmationStayNightCount(params: {
  paidNightlyBreakdown: { nights: number } | null;
  stayNights: number | null | undefined;
  /** paidActive && amount_paid != null && nightly_amount != null */
  paidWithNightlyPricing: boolean;
}): number | null {
  if (params.paidNightlyBreakdown) return params.paidNightlyBreakdown.nights;
  if (params.paidWithNightlyPricing) return null;
  const n = Math.floor(Number(params.stayNights ?? NaN));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

/**
 * Phase 1588: single entry for money-adjacent stay night counts (confirmation,
 * My bookings, partner Bookings meta) — 1579 reconcile + 1580 omit-on-mismatch.
 */
export function stayPaidAdjacentNightCount(params: {
  /** MoneyBookingRow may store amount_paid as string from PostgREST. */
  amountPaid: number | string | null | undefined;
  nightlyAmount: number | string | null | undefined;
  cleaningFee?: number | string | null;
  /** True when payment was collected (paid / complete / succeeded). */
  paymentCollected: boolean;
  columnNights?: number | null;
  snapshotNights?: number | null;
  occupancyNights: number | null | undefined;
}): number | null {
  const paidWithNightly =
    params.paymentCollected &&
    params.amountPaid != null &&
    Number(params.amountPaid) > 0 &&
    params.nightlyAmount != null;
  const paidBreakdown = paidWithNightly
    ? stayConfirmationPaidNightlyBreakdown({
        amountPaid: params.amountPaid,
        nightlyAmount: params.nightlyAmount,
        cleaningFee: params.cleaningFee,
        candidateNights: [params.columnNights, params.snapshotNights, params.occupancyNights],
      })
    : null;
  return confirmationStayNightCount({
    paidNightlyBreakdown: paidBreakdown,
    stayNights: params.occupancyNights,
    paidWithNightlyPricing: Boolean(paidWithNightly),
  });
}

/** Keep in sync with notify-customer-booking detail row label. */
export function confirmationEmailListingLabel(listingKind?: string | null): string {
  return String(listingKind ?? '').trim().toLowerCase() === 'stay' ? 'Stay' : 'Tour';
}

/** Paid confirmation may send only after the booking row is paid. */
export function paidConfirmationEmailMaySend(paymentStatus: string | null | undefined): boolean {
  return String(paymentStatus ?? '').trim().toLowerCase() === 'paid';
}

/**
 * Money page collected total caption — not a Stripe payout.
 */
export const PARTNER_MONEY_COLLECTED_TO_DATE_NOTE =
  'Guest checkout totals — not a bank payout. Payouts run when Traverion prepares and releases them.';

/**
 * Money page paid-out ledger caption — do not label ledger “paid” as guest Collected.
 */
export const PARTNER_MONEY_PAID_OUT_TO_DATE_NOTE =
  'Traverion payouts recorded on this ledger — not guest checkout totals. Payouts stay manual until enabled.';

/** Money empty state — no activity yet; do not title this “No payouts yet”. */
export const PARTNER_MONEY_EMPTY_TITLE = 'Nothing collected yet';

export const PARTNER_MONEY_EMPTY_BODY =
  'When a traveler completes checkout, the collected amount appears here. Payouts stay manual — Traverion does not invent a transfer.';

/** Money load failure — page is Money (collected + ledger), not “payouts only”. */
export const PARTNER_MONEY_LOAD_ERROR_TITLE = 'Money unavailable';

export const PARTNER_MONEY_LOAD_ERROR_BODY =
  'We could not load Money. Check your connection and try again.';

/** Money status filter empty — do not claim payout history exists. */
export const PARTNER_MONEY_FILTER_EMPTY_BODY =
  'Nothing matches this status. Switch to All to see every period on Money.';

/** Money hero when balance ≥ 0 — collected not yet paid out; do not say “Pending payout”. */
export const PARTNER_MONEY_AVAILABLE_BALANCE_LABEL = 'Collected balance';

/** Money hero when balance < 0. */
export const PARTNER_MONEY_NEGATIVE_BALANCE_LABEL = 'Balance';

/** Money hero when balance < 0 — offsets future collected; do not imply a queued next payout. */
export const PARTNER_MONEY_NEGATIVE_BALANCE_NOTE =
  'This account has a negative balance. Future collected earnings offset it. Payouts stay manual until Traverion enables them — there is no queued next payout.';

/** Money period row status when not yet paid out — not a queued Stripe transfer. */
export const PARTNER_MONEY_PERIOD_NOT_PAID_OUT_LABEL = 'Not paid out';

/**
 * Money hero — saved threshold is a preference only.
 * Do not show a progress % toward threshold (reads as a queued transfer).
 */
export const PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE =
  'Saved as a preference once payouts are enabled — not a queued transfer or progress toward one.';

/** @deprecated Use PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE — progress % was misleading. */
export const PARTNER_MONEY_THRESHOLD_PROGRESS_SUFFIX = PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE;

/** Partner Settings — payout frequency preference; not an active schedule. */
export const PARTNER_PAYOUT_FREQUENCY_HINT =
  'Choose when you prefer Traverion to pay out once payouts are enabled — not an active schedule today.';

export const PARTNER_PAYOUT_FREQUENCY_MONTHLY_LABEL = 'Monthly';
export const PARTNER_PAYOUT_FREQUENCY_MONTHLY_DETAIL =
  'Paid on the 1st of each month once Traverion enables payouts. Standard commission (15%).';

export const PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_LABEL = 'Twice a month';
/** FAST plan: +3pp commission vs standard (18% total). Stored as payment_cycle=biweekly. */
export const PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_DETAIL =
  'Paid on the 1st and the 15th once Traverion enables payouts. Adds 3% commission (18% total vs 15% standard).';

/** Partner onboarding — checklist fields filled; publish still needs verification. */
export const PARTNER_ONBOARDING_CHECKLIST_DONE_NOTE =
  'Setup details are on file. Publishing waits until business and payout are verified.';

/** Partner onboarding — verified and can publish. */
export const PARTNER_ONBOARDING_PUBLISH_READY_NOTE =
  'Business and payout are verified. You can publish when your listing is ready.';

/** Booking thread empty body — post, not email send (maps RPC “before sending”). */
export const BOOKING_MESSAGE_EMPTY_BODY_ERROR = 'Write a message before posting.';

/** Partner business draft complete — save/submit for review, not email send. */
export const PARTNER_BUSINESS_READY_TO_SUBMIT_NOTE =
  'Required fields look complete. Save company details to submit them to Traverion for review.';

/** Traveler My bookings — pickup pending until host confirms on the booking. */
export const TRAVELER_PICKUP_PENDING_UI_NOTE =
  'Your host still needs to confirm meeting or pickup details. They appear here when the host updates them on this booking.';

/**
 * Legacy booking_request email footer — do not promise a later confirmation email.
 * Keep in sync with notify-customer-booking booking_request footerNote.
 */
export const BOOKING_REQUEST_EMAIL_FOLLOWUP_NOTE =
  'Watch My bookings for payment and confirmation status. Traverion does not treat email delivery as proof of a later confirmation.';

/**
 * Host → traveler new_booking_message mail uses the shared booking-message template
 * with no extra footer. This note stays for older copy checks.
 */
export const TRAVELER_NEW_BOOKING_MESSAGE_EMAIL_NOTE =
  'Open My bookings for the durable message thread. Traverion does not treat email delivery as proof you saw the message.';

/**
 * Host schedule update email footer — My bookings is durable for meeting times.
 * Keep in sync with notify-customer-booking host_updated_schedule footerNote.
 */
export const TRAVELER_HOST_SCHEDULE_UPDATED_EMAIL_NOTE =
  'Updated times appear in My bookings. Traverion does not treat email delivery as proof you received this update. Reply to the host in My bookings if you need help.';

/**
 * Traveler details-saved email footer — My bookings is durable for booking notes.
 * Keep in sync with notify-customer-booking your_details_updated footerNote.
 */
export const TRAVELER_DETAILS_UPDATED_EMAIL_NOTE =
  'Your updates are saved on this booking in My bookings. Traverion does not treat email delivery as proof of the change. If you did not make this change, contact the host or Traverion support immediately.';

/**
 * Traveler declined host cancel — My bookings is durable for the active booking.
 * Keep in sync with notify-customer-booking cancellation_declined footerNote.
 */
export const TRAVELER_CANCELLATION_DECLINED_EMAIL_NOTE =
  'Your booking stays active in My bookings. Traverion does not treat email delivery as proof of this update.';

/**
 * Pickup still needed — My bookings is durable when host fills meeting details.
 * Keep in sync with notify-customer-booking pickup_action_required footerNote.
 */
export const TRAVELER_PICKUP_ACTION_EMAIL_NOTE =
  'Pickup and meeting details appear in My bookings when the host confirms them. Traverion does not treat email delivery as proof you received an update.';

/** Contact form success heading — saved, not email-sent proof. */
export const CONTACT_FORM_SUCCESS_HEADING = 'Message received';

/** Contact form success: inquiry saved and ops notify completed (or idempotent skip). */
export const CONTACT_FORM_THANK_YOU =
  'Thank you. Your message is saved with Traverion and our team has been notified. We do not treat that as proof of a reply yet.';

/** Contact form save/notify failure — submit/save, not a false “email sent”. */
export const CONTACT_FORM_SUBMIT_ERROR =
  'Could not submit your message. Try again, or email us directly at info@traverion.com.';

/** Affiliate / creator success heading — received, not sent. */
export const PARTNERSHIP_FORM_SUCCESS_HEADING = 'Application received';

/** Affiliate / creator success: saved + ops notify completed. */
export const PARTNERSHIP_FORM_THANK_YOU =
  'Thank you. Your application is saved with Traverion and our team has been notified. We do not treat that as proof of a reply yet.';

/** Affiliate / creator save failure — submit/save, not email send. */
export const PARTNERSHIP_FORM_SUBMIT_ERROR =
  'Could not submit your application. Try again in a moment.';

/** Partner cancel failure — Bookings save, not email send. */
export const PARTNER_CANCEL_REQUEST_SUBMIT_ERROR =
  'Could not submit this cancellation.';

/** Partner cancel modal callout — submit, not email send. */
export const PARTNER_CANCEL_REQUEST_CONSEQUENCES_TITLE = 'Consequences before you submit';

/** Partner cancel modal — fee timing on immediate supplier cancel. */
export const PARTNER_CANCEL_REQUEST_FEE_TIMING_NOTE =
  'Fee is recorded when you submit this cancellation, not when Stripe refunds the traveler.';

/** Partner marketing landing — Get paid / Money plainly; payouts stay manual. */
export const PARTNER_LANDING_GET_PAID_NOTE =
  'Travelers pay on Traverion. Money shows pending and paid as they actually are — never a fake payout date. Automatic payouts run after verification.';

/** Partner marketing how-it-works step 3 — publish needs verification. */
export const PARTNER_LANDING_HOW_PUBLISH_NOTE =
  'Create a tour or stay (draft anytime). Publishing needs Traverion business and payout verification — then travelers book on traverion.com.';

/** Booking thread post failure — thread save, not email send. */
export const BOOKING_MESSAGE_SUBMIT_ERROR = 'Could not post that message. Try again.';

/** Booking thread error callout title — not “Message not sent”. */
export const BOOKING_MESSAGE_SUBMIT_ERROR_TITLE = 'Message not posted';

/** Traveler Terms — material changes: website notice, not email-as-sole-proof. */
export const TERMS_MATERIAL_CHANGES_NOTE =
  'TRAVERION reserves the right to modify these terms at any time. Material changes are posted on this website. Traverion does not treat email delivery as the only notice of a change.';

/** Traveler Terms — last-minute supplier contact: My bookings is durable, not email delivery. */
export const TERMS_LAST_MINUTE_CHANGES_NOTE =
  'Suppliers may attempt to reach you about last-minute changes using the contact details on your booking, but My bookings is the durable record. Traverion does not treat email delivery as proof you received a notice.';

/** Partner marketing terms — material changes: portal first, not email-as-sole-proof. */
export const PARTNER_TERMS_MATERIAL_CHANGES_NOTE =
  'Features, fees, and payout schedules may evolve; material changes are shown in the partner portal. Traverion does not treat email delivery as the only notice of a change.';

/** Traveler Privacy — notices may be attempted by email; Trips/site are the durable record. */
export const PRIVACY_COMMUNICATIONS_NOTE =
  'Account and booking notices may be attempted by email, but My bookings and this website are the durable record. Traverion does not treat email delivery as proof you received a notice.';

/** Partner Privacy — account notices may be attempted by email; the portal is the durable record. */
export const PARTNER_PRIVACY_COMMUNICATIONS_NOTE =
  'We may attempt to contact you about your partner account by email, but the partner portal is the durable record. Traverion does not treat email delivery as proof you received a notice.';

/** Cookies / marketing preferences — changes are on-site; email is not proof. */
export const COOKIES_PREFERENCES_NOTE =
  'Marketing preference changes are saved on this website. Traverion does not treat email delivery as proof of a preference update.';

export function readStripeCheckoutReturnBanner(search: string): 'success' | 'cancelled' | null {
  const raw = search.startsWith('?') ? search.slice(1) : search;
  const payment = (new URLSearchParams(raw).get('payment') ?? '').trim().toLowerCase();
  if (payment === 'success' || payment === 'cancelled') return payment;
  return null;
}

export function bookingConfirmationPromisesEmailSent(copy: string): boolean {
  const t = copy.trim().toLowerCase();
  return (
    t.includes('we sent') ||
    t.includes('we have sent') ||
    t.includes("we've sent") ||
    t.includes('check your email') ||
    t.includes('check your inbox') ||
    t.includes('confirmation email has been sent') ||
    t.includes('email has been sent') ||
    t.includes('we will email') ||
    t.includes('will email you') ||
    t.includes('you will receive another email') ||
    t.includes('reply by email') ||
    t.includes('get back to you by email') ||
    t.includes('via email') ||
    t.includes('by email where appropriate')
  );
}
