import { describe, expect, it } from 'vitest';
import {
  BOOKING_CONFIRMATION_EMAIL_DISCLAIMER,
  BOOKING_CONTACT_EMAIL_FIELD_NOTE,
  STAY_LISTING_CONFIRMATION_NOTE,
  stayCheckInOutMissingCopy,
  TOUR_LISTING_CONFIRMATION_NOTE,
  STRIPE_CHECKOUT_CANCELLED_STAY_COPY,
  STRIPE_CHECKOUT_CANCELLED_TOUR_COPY,
  AUTH_CONFIRMATION_EMAIL_REQUESTED,
  PARTNER_VERIFICATION_EMAIL_REQUESTED,
  AUTH_PASSWORD_RESET_REQUESTED,
  PARTNER_INBOX_MESSAGE_DELIVERY_NOTE,
  PARTNER_BUSINESS_REVIEW_STATUS_NOTE,
  PARTNER_CANCELLATION_REQUEST_DELIVERY_NOTE,
  PARTNER_CANCEL_REQUEST_REFUND_POLICY,
  TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE,
  TRAVELER_SELF_CANCEL_DELIVERY_NOTE,
  TRAVELER_SELF_CANCEL_CTA,
  TRAVELER_OPENING_CHECKOUT_CTA,
  TRAVELER_PAY_NOW_TEST_CTA,
  TRAVELER_CONTINUE_TEST_CTA,
  TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE,
  TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_SYSTEM_MESSAGE,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_DIFF,
  TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_FOOTER,
  TRAVELER_CANCEL_NO_REFUND_EMAIL_FOOTER,
  SUPPLIER_BOOKING_CANCELLED_UNPAID_NOTIFY_SUB,
  TRAVELER_ACCEPT_CANCEL_SUCCESS,
  TRAVELER_DECLINE_CANCEL_SUCCESS,
  TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY,
  TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY,
  TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND,
  TRAVELER_SELF_CANCEL_EMAIL_DIFF_NO_REFUND,
  TRAVELER_ACCEPT_CANCEL_SYSTEM_MESSAGE,
  TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND,
  presentTravelerSystemMessage,
  TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_NO_REFUND,
  SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB,
  SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB,
  SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB,
  SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB,
  SUPPLIER_GUEST_DETAILS_UPDATED_NOTIFY_SUB,
  SUPPLIER_GUEST_INBOX_MESSAGE_NOTIFY_SUB,
  SUPPLIER_BOOKING_DETAIL_CHANGED_NOTIFY_SUB,
  SUPPLIER_NEW_REVIEW_NOTIFY_SUB,
  SUPPLIER_NEW_BOOKING_PAID_NOTIFY_SUB,
  SUPPLIER_NEW_BOOKING_PENDING_NOTIFY_SUB,
  SUPPLIER_CANCELLATION_DECLINED_NOTIFY_SUB,
  BOOKING_CONFIRMED_PAID_FOLLOWUP_NOTE,
  BOOKING_CONFIRMED_PAID_RECEIPT_LINE,
  paidConfirmationReceiptLine,
  confirmationEmailListingLabel,
  paidConfirmationEmailMaySend,
  stayConfirmationPaidNightlyBreakdown,
  confirmationStayNightCount,
  stayPaidAdjacentNightCount,
  BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE,
  PARTNER_MONEY_COLLECTED_TO_DATE_NOTE,
  PARTNER_MONEY_PAID_OUT_TO_DATE_NOTE,
  PARTNER_MONEY_EMPTY_TITLE,
  PARTNER_MONEY_EMPTY_BODY,
  PARTNER_MONEY_LOAD_ERROR_TITLE,
  PARTNER_MONEY_LOAD_ERROR_BODY,
  PARTNER_MONEY_FILTER_EMPTY_BODY,
  PARTNER_MONEY_AVAILABLE_BALANCE_LABEL,
  PARTNER_MONEY_NEGATIVE_BALANCE_LABEL,
  PARTNER_MONEY_NEGATIVE_BALANCE_NOTE,
  PARTNER_MONEY_PERIOD_NOT_PAID_OUT_LABEL,
  PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE,
  PARTNER_MONEY_THRESHOLD_PROGRESS_SUFFIX,
  PARTNER_PAYOUT_FREQUENCY_HINT,
  PARTNER_PAYOUT_FREQUENCY_MONTHLY_LABEL,
  PARTNER_PAYOUT_FREQUENCY_MONTHLY_DETAIL,
  PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_LABEL,
  PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_DETAIL,
  PARTNER_ONBOARDING_CHECKLIST_DONE_NOTE,
  PARTNER_ONBOARDING_PUBLISH_READY_NOTE,
  PARTNER_BUSINESS_READY_TO_SUBMIT_NOTE,
  BOOKING_MESSAGE_EMPTY_BODY_ERROR,
  TRAVELER_PICKUP_PENDING_UI_NOTE,
  PARTNER_ONBOARDING_INTRO_NOTE,
  PARTNER_ONBOARDING_PAYOUT_STEP_NOTE,
  PARTNER_FIRST_LISTING_STEP_NOTE,
  PARTNER_LANDING_LIST_NOTE,
  PARTNER_LISTING_PUBLISH_STEP_NOTE,
  PARTNER_LISTING_PUBLISH_STEP_TITLE,
  LISTING_QUALITY_PUBLISH_TIP,
  PARTNER_PAYOUT_THRESHOLD_HINT,
  SUPPLIER_WELCOME_LISTING_STEP_NOTE,
  BOOKING_REQUEST_EMAIL_FOLLOWUP_NOTE,
  TRAVELER_NEW_BOOKING_MESSAGE_EMAIL_NOTE,
  TRAVELER_HOST_SCHEDULE_UPDATED_EMAIL_NOTE,
  TRAVELER_DETAILS_UPDATED_EMAIL_NOTE,
  TRAVELER_CANCELLATION_DECLINED_EMAIL_NOTE,
  TRAVELER_PICKUP_ACTION_EMAIL_NOTE,
  CONTACT_FORM_SUCCESS_HEADING,
  CONTACT_FORM_THANK_YOU,
  CONTACT_FORM_SUBMIT_ERROR,
  PARTNERSHIP_FORM_SUCCESS_HEADING,
  PARTNERSHIP_FORM_THANK_YOU,
  PARTNERSHIP_FORM_SUBMIT_ERROR,
  PARTNER_CANCEL_REQUEST_SUBMIT_ERROR,
  PARTNER_CANCEL_REQUEST_CONSEQUENCES_TITLE,
  PARTNER_CANCEL_REQUEST_FEE_TIMING_NOTE,
  PARTNER_LANDING_GET_PAID_NOTE,
  PARTNER_LANDING_HOW_PUBLISH_NOTE,
  BOOKING_MESSAGE_SUBMIT_ERROR,
  BOOKING_MESSAGE_SUBMIT_ERROR_TITLE,
  TERMS_MATERIAL_CHANGES_NOTE,
  TERMS_LAST_MINUTE_CHANGES_NOTE,
  PARTNER_TERMS_MATERIAL_CHANGES_NOTE,
  PRIVACY_COMMUNICATIONS_NOTE,
  PARTNER_PRIVACY_COMMUNICATIONS_NOTE,
  COOKIES_PREFERENCES_NOTE,
  PARTNER_LISTINGS_BUSINESS_REVIEW_NOTE,
  PARTNER_LISTINGS_PAYOUT_REVIEW_NOTE,
  PARTNER_MONEY_PAYOUT_STATUS_NOTE,
  PARTNER_PAYOUT_REVIEW_STATUS_NOTE,
  TRAVELER_BOOKING_THREAD_DELIVERY_NOTE,
  bookingConfirmationPromisesEmailSent,
  bookingConfirmationPhase,
  confirmationLoadErrorShouldSurface,
  bookingConfirmationCancelledBody,
  bookingConfirmationCancelledNextStep,
  bookingContactIntroCopy,
  bookingPayConfirmAfterPayCopy,
  readStripeCheckoutReturnBanner,
} from './booking-confirmation-copy';

describe('booking confirmation copy', () => {
  it('does not promise that a confirmation email was sent', () => {
    expect(bookingConfirmationPromisesEmailSent(BOOKING_CONFIRMATION_EMAIL_DISCLAIMER)).toBe(false);
    expect(BOOKING_CONFIRMATION_EMAIL_DISCLAIMER.toLowerCase()).toContain('does not treat email delivery as booking proof');
    expect(bookingConfirmationPromisesEmailSent('We sent a confirmation email. Check your inbox.')).toBe(true);
  });

  it('stay listing copy keeps Trips durable without claiming no email is sent (Phase 1585)', () => {
    expect(bookingConfirmationPromisesEmailSent(STAY_LISTING_CONFIRMATION_NOTE)).toBe(false);
    expect(STAY_LISTING_CONFIRMATION_NOTE.toLowerCase()).toContain('my bookings');
    expect(STAY_LISTING_CONFIRMATION_NOTE.toLowerCase()).toContain('does not treat email delivery as booking proof');
    expect(STAY_LISTING_CONFIRMATION_NOTE.toLowerCase()).not.toContain('do not send a confirmation email');
  });

  it('Phase 1514: Stay Check-in section admits missing published times', () => {
    expect(stayCheckInOutMissingCopy({})).toMatch(/not published/i);
    expect(stayCheckInOutMissingCopy({ checkInTime: '16:00' })).toMatch(/check-out/i);
    expect(stayCheckInOutMissingCopy({ checkOutTime: '11:00' })).toMatch(/check-in/i);
    expect(stayCheckInOutMissingCopy({ checkInTime: '16:00', checkOutTime: '11:00' })).toBeNull();
  });

  it('tour listing copy keeps Trips durable without claiming no email is sent (Phase 1585)', () => {
    expect(bookingConfirmationPromisesEmailSent(TOUR_LISTING_CONFIRMATION_NOTE)).toBe(false);
    expect(TOUR_LISTING_CONFIRMATION_NOTE.toLowerCase()).toContain('my bookings');
    expect(TOUR_LISTING_CONFIRMATION_NOTE.toLowerCase()).toContain('does not treat email delivery as booking proof');
    expect(TOUR_LISTING_CONFIRMATION_NOTE.toLowerCase()).not.toContain('do not send a confirmation email');
  });

  it('checkout contact copy includes the email-not-proof disclaimer when not signed in', () => {
    const signedOut = bookingContactIntroCopy(false);
    const signedIn = bookingContactIntroCopy(true);
    expect(bookingConfirmationPromisesEmailSent(signedOut)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(signedIn)).toBe(false);
    expect(signedOut.toLowerCase()).toContain('does not treat email delivery as booking proof');
    expect(signedIn.toLowerCase()).toContain('does not treat email delivery as booking proof');
    expect(signedOut.toLowerCase()).not.toContain('email is fixed to your account');
    expect(signedIn.toLowerCase()).toContain('email is fixed to your account');
    expect(bookingConfirmationPromisesEmailSent(BOOKING_CONTACT_EMAIL_FIELD_NOTE)).toBe(false);
    expect(BOOKING_CONTACT_EMAIL_FIELD_NOTE.toLowerCase()).toContain('booking record');
    expect(BOOKING_CONTACT_EMAIL_FIELD_NOTE.toLowerCase()).not.toContain('do not send a confirmation email');
    // Phase 1589: field hint stays short — intro already carries Trips email-not-proof disclaimer.
    expect(BOOKING_CONTACT_EMAIL_FIELD_NOTE.toLowerCase()).not.toContain(
      'does not treat email delivery as booking proof'
    );
  });

  it('pay-to-confirm copy does not promise a confirmation email was sent (Phase 1585)', () => {
    const copy = bookingPayConfirmAfterPayCopy(15);
    expect(bookingConfirmationPromisesEmailSent(copy)).toBe(false);
    expect(copy.toLowerCase()).not.toContain('do not send a confirmation email');
    expect(copy.toLowerCase()).toContain('my bookings');
    expect(copy.toLowerCase()).toContain('does not treat email delivery as booking proof');
    expect(copy).toContain('15 minutes');
  });

  it('Stripe cancel return copy does not promise a confirmation email', () => {
    expect(bookingConfirmationPromisesEmailSent(STRIPE_CHECKOUT_CANCELLED_TOUR_COPY)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(STRIPE_CHECKOUT_CANCELLED_STAY_COPY)).toBe(false);
    expect(STRIPE_CHECKOUT_CANCELLED_TOUR_COPY.toLowerCase()).toContain('no confirmation email is sent');
    expect(STRIPE_CHECKOUT_CANCELLED_STAY_COPY.toLowerCase()).toContain('no confirmation email is sent');
    expect(STRIPE_CHECKOUT_CANCELLED_TOUR_COPY.toLowerCase()).toContain('you were not charged');
    expect(STRIPE_CHECKOUT_CANCELLED_STAY_COPY.toLowerCase()).toContain('no payment was taken');
    expect(STRIPE_CHECKOUT_CANCELLED_TOUR_COPY.toLowerCase()).toContain('pay now');
    expect(STRIPE_CHECKOUT_CANCELLED_STAY_COPY.toLowerCase()).toContain('pay now');
    expect(STRIPE_CHECKOUT_CANCELLED_TOUR_COPY.toLowerCase()).toContain('my bookings');
    expect(STRIPE_CHECKOUT_CANCELLED_STAY_COPY.toLowerCase()).toContain('my bookings');
    expect(STRIPE_CHECKOUT_CANCELLED_TOUR_COPY.toLowerCase()).not.toContain('open the tour again');
    expect(readStripeCheckoutReturnBanner('?payment=cancelled')).toBe('cancelled');
    expect(readStripeCheckoutReturnBanner('?payment=success')).toBe('success');
    expect(readStripeCheckoutReturnBanner('')).toBe(null);
  });

  it('Auth and partner verification copy does not claim inbox delivery', () => {
    expect(bookingConfirmationPromisesEmailSent(AUTH_CONFIRMATION_EMAIL_REQUESTED)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNER_VERIFICATION_EMAIL_REQUESTED)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(AUTH_PASSWORD_RESET_REQUESTED('a@b.com'))).toBe(false);
    expect(AUTH_CONFIRMATION_EMAIL_REQUESTED.toLowerCase()).toContain('not proof');
    expect(PARTNER_VERIFICATION_EMAIL_REQUESTED.toLowerCase()).toContain('not proof');
    expect(AUTH_PASSWORD_RESET_REQUESTED('a@b.com').toLowerCase()).toContain('not proof');
    expect(AUTH_CONFIRMATION_EMAIL_REQUESTED.toLowerCase()).not.toContain('email sent');
    expect(PARTNER_VERIFICATION_EMAIL_REQUESTED.toLowerCase()).not.toContain('email sent');
  });

  it('partner Inbox copy does not promise the traveler was emailed', () => {
    expect(bookingConfirmationPromisesEmailSent(PARTNER_INBOX_MESSAGE_DELIVERY_NOTE)).toBe(false);
    expect(PARTNER_INBOX_MESSAGE_DELIVERY_NOTE.toLowerCase()).toContain('do not treat email delivery as proof');
    expect(PARTNER_INBOX_MESSAGE_DELIVERY_NOTE.toLowerCase()).toContain('traveler');
  });

  it('traveler booking-thread copy does not promise the host was emailed', () => {
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_BOOKING_THREAD_DELIVERY_NOTE)).toBe(false);
    expect(TRAVELER_BOOKING_THREAD_DELIVERY_NOTE.toLowerCase()).toContain('do not treat email delivery as proof');
    expect(TRAVELER_BOOKING_THREAD_DELIVERY_NOTE.toLowerCase()).toContain('host');
  });

  it('partner review and payout copy does not promise Traverion will email', () => {
    expect(bookingConfirmationPromisesEmailSent(PARTNER_BUSINESS_REVIEW_STATUS_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNER_PAYOUT_REVIEW_STATUS_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent('We will email you when there is an update.')).toBe(true);
    expect(bookingConfirmationPromisesEmailSent('You will receive another email when confirmed.')).toBe(true);
    expect(PARTNER_BUSINESS_REVIEW_STATUS_NOTE.toLowerCase()).toContain('status updates appear on this page');
    expect(PARTNER_PAYOUT_REVIEW_STATUS_NOTE.toLowerCase()).toContain('status updates appear on this page');
    expect(PARTNER_BUSINESS_REVIEW_STATUS_NOTE.toLowerCase()).toContain('does not treat email as the decision');
    expect(PARTNER_PAYOUT_REVIEW_STATUS_NOTE.toLowerCase()).toContain('does not treat email as the decision');
  });

  it('partner Listings and Money copy does not promise Traverion will email updates', () => {
    expect(bookingConfirmationPromisesEmailSent(PARTNER_LISTINGS_BUSINESS_REVIEW_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNER_LISTINGS_PAYOUT_REVIEW_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNER_MONEY_PAYOUT_STATUS_NOTE)).toBe(false);
    expect(PARTNER_LISTINGS_BUSINESS_REVIEW_NOTE.toLowerCase()).toContain('status updates appear in settings');
    expect(PARTNER_LISTINGS_PAYOUT_REVIEW_NOTE.toLowerCase()).toContain('status updates appear in settings');
    expect(PARTNER_MONEY_PAYOUT_STATUS_NOTE.toLowerCase()).toContain('payout status appears here');
    expect(PARTNER_MONEY_PAYOUT_STATUS_NOTE.toLowerCase()).toContain('settings');
    expect(PARTNER_MONEY_PAYOUT_STATUS_NOTE.toLowerCase()).toContain('enables payouts');
  });

  it('partner onboarding and payout-threshold copy does not imply automatic payouts or instant live', () => {
    expect(PARTNER_ONBOARDING_PAYOUT_STEP_NOTE.toLowerCase()).toContain('payouts are enabled');
    expect(PARTNER_ONBOARDING_PAYOUT_STEP_NOTE.toLowerCase()).not.toContain('sends money after a booking');
    expect(PARTNER_ONBOARDING_INTRO_NOTE.toLowerCase()).toContain('verifications must pass');
    expect(PARTNER_ONBOARDING_INTRO_NOTE.toLowerCase()).not.toContain('then you are live');
    expect(PARTNER_FIRST_LISTING_STEP_NOTE.toLowerCase()).toContain('publishing needs verification');
    expect(PARTNER_FIRST_LISTING_STEP_NOTE.toLowerCase()).not.toContain('publish when you are ready');
    expect(PARTNER_LANDING_LIST_NOTE.toLowerCase()).toContain('business and payout verification');
    expect(PARTNER_LANDING_LIST_NOTE.toLowerCase()).not.toContain('publish when it is ready');
    expect(PARTNER_LISTING_PUBLISH_STEP_TITLE.toLowerCase()).not.toContain('go live');
    expect(PARTNER_LISTING_PUBLISH_STEP_NOTE.toLowerCase()).toContain('business and payout verification');
    expect(PARTNER_LISTING_PUBLISH_STEP_NOTE.toLowerCase()).toContain('save as draft');
    expect(LISTING_QUALITY_PUBLISH_TIP.toLowerCase()).toContain('business and payout verification');
    expect(LISTING_QUALITY_PUBLISH_TIP.toLowerCase()).not.toContain('publish when ready');
    expect(SUPPLIER_WELCOME_LISTING_STEP_NOTE.toLowerCase()).toContain('business and payout verification');
    expect(SUPPLIER_WELCOME_LISTING_STEP_NOTE.toLowerCase()).not.toContain('publish when you are ready');
    expect(PARTNER_PAYOUT_THRESHOLD_HINT.toLowerCase()).toContain('preference');
    expect(PARTNER_PAYOUT_THRESHOLD_HINT.toLowerCase()).toContain('minimum balance');
    expect(PARTNER_PAYOUT_THRESHOLD_HINT.toLowerCase()).not.toContain('before a payout is sent');
    expect(PARTNER_PAYOUT_THRESHOLD_HINT.toLowerCase()).not.toContain('rpc');
  });

  it('partner cancellation request copy does not promise the traveler was emailed', () => {
    expect(bookingConfirmationPromisesEmailSent(PARTNER_CANCELLATION_REQUEST_DELIVERY_NOTE)).toBe(false);
    expect(PARTNER_CANCELLATION_REQUEST_DELIVERY_NOTE.toLowerCase()).toContain('my bookings');
    expect(PARTNER_CANCELLATION_REQUEST_DELIVERY_NOTE.toLowerCase()).toContain('does not treat email delivery as proof');
  });

  it('partner cancel-request refund copy does not say a full refund is expected', () => {
    expect(PARTNER_CANCEL_REQUEST_REFUND_POLICY.toLowerCase()).toContain('full refund is due');
    expect(PARTNER_CANCEL_REQUEST_REFUND_POLICY.toLowerCase()).toContain('stays are submitted');
    expect(PARTNER_CANCEL_REQUEST_REFUND_POLICY.toLowerCase()).toContain('rental refunds are reviewed');
    expect(PARTNER_CANCEL_REQUEST_REFUND_POLICY.toLowerCase()).toContain('only after stripe confirms');
    expect(PARTNER_CANCEL_REQUEST_REFUND_POLICY.toLowerCase()).not.toContain('full refund is expected');
    expect(bookingConfirmationPromisesEmailSent(PARTNER_CANCEL_REQUEST_REFUND_POLICY)).toBe(false);
  });

  it('traveler cancellation response copy does not promise the host was emailed', () => {
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE)).toBe(false);
    expect(TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE.toLowerCase()).toContain('host');
    expect(TRAVELER_CANCELLATION_RESPONSE_DELIVERY_NOTE.toLowerCase()).toContain('does not treat email delivery as proof');
  });

  it('traveler self-cancel sheet copy does not promise the host was emailed', () => {
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_SELF_CANCEL_DELIVERY_NOTE)).toBe(false);
    expect(TRAVELER_SELF_CANCEL_DELIVERY_NOTE.toLowerCase()).toContain('bookings');
    expect(TRAVELER_SELF_CANCEL_DELIVERY_NOTE.toLowerCase()).toContain('does not treat email delivery as proof');
    expect(TRAVELER_SELF_CANCEL_CTA.toLowerCase()).toBe('cancel booking');
    expect(TRAVELER_SELF_CANCEL_CTA.toLowerCase()).not.toContain('request');
    expect(TRAVELER_OPENING_CHECKOUT_CTA).toBe('Opening checkout…');
    expect(TRAVELER_PAY_NOW_TEST_CTA).toBe('Pay now · test mode');
    expect(TRAVELER_CONTINUE_TEST_CTA).toBe('Continue to checkout');
    expect(TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE.toLowerCase()).toContain('refund is due');
    expect(TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE.toLowerCase()).not.toContain('stripe');
    expect(TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE.toLowerCase()).not.toContain('being processed');
    expect(TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE.toLowerCase()).toContain('cancelled');
    expect(TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE.toLowerCase()).not.toContain('you should receive');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_SELF_CANCEL_SUCCESS_REFUND_DUE)).toBe(false);
    expect(TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND.toLowerCase()).toContain('no refund applies');
    expect(TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND.toLowerCase()).toContain('cancelled');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_SELF_CANCEL_SUCCESS_NO_REFUND)).toBe(false);
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_CTA.toLowerCase()).toBe('cancel checkout');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY.toLowerCase()).toContain('no payment was collected');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_POLICY.toLowerCase()).not.toContain('refund due');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS.toLowerCase()).toContain('no payment was collected');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS.toLowerCase()).not.toContain('refund due');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_CANCEL_UNPAID_CHECKOUT_SUCCESS)).toBe(false);
    expect(TRAVELER_ACCEPT_CANCEL_SUCCESS.toLowerCase()).toContain('a refund is due');
    expect(TRAVELER_ACCEPT_CANCEL_SUCCESS.toLowerCase()).not.toContain('stripe');
    expect(TRAVELER_ACCEPT_CANCEL_SUCCESS.toLowerCase()).not.toContain('being processed');
    expect(TRAVELER_ACCEPT_CANCEL_SUCCESS.toLowerCase()).not.toContain('you should receive');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_ACCEPT_CANCEL_SUCCESS)).toBe(false);
    expect(TRAVELER_DECLINE_CANCEL_SUCCESS.toLowerCase()).toContain('stays active');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_DECLINE_CANCEL_SUCCESS)).toBe(false);
  });

  it('traveler cancel refund copy does not promise money already moved', () => {
    expect(TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY.toLowerCase()).toContain('refund is due');
    expect(TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY.toLowerCase()).toContain('refund pending');
    expect(TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY.toLowerCase()).toContain('refund completed');
    expect(TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY.toLowerCase()).not.toContain('stripe');
    expect(TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY.toLowerCase()).not.toContain('you should receive');
    expect(TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY.toLowerCase()).toContain('a refund is due');
    expect(TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY.toLowerCase()).toContain('refund completed');
    expect(TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY.toLowerCase()).not.toContain('stripe');
    expect(TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY.toLowerCase()).not.toContain('full refund is expected');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_SELF_CANCEL_FULL_REFUND_POLICY)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_ACCEPT_HOST_CANCEL_REFUND_POLICY)).toBe(false);
    expect(TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND.toLowerCase()).toContain('a refund is due');
    expect(TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND.toLowerCase()).not.toContain('stripe');
    expect(TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND.toLowerCase()).not.toContain('per policy where applicable');
    expect(TRAVELER_SELF_CANCEL_EMAIL_DIFF_NO_REFUND.toLowerCase()).toContain('no refund');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_SELF_CANCEL_EMAIL_DIFF_FULL_REFUND)).toBe(false);
    expect(TRAVELER_ACCEPT_CANCEL_SYSTEM_MESSAGE.toLowerCase()).toContain('queued with stripe');
    expect(TRAVELER_ACCEPT_CANCEL_SYSTEM_MESSAGE.toLowerCase()).toContain('stripe confirms');
    expect(TRAVELER_ACCEPT_CANCEL_SYSTEM_MESSAGE).toContain('Traveler accepted the cancellation');
    expect(TRAVELER_ACCEPT_CANCEL_SYSTEM_MESSAGE.length).toBeGreaterThan(
      'Traveler accepted the cancellation. This booking is cancelled.'.length
    );
    expect(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND.toLowerCase()).toContain('queued with stripe');
    expect(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND.toLowerCase()).toContain('stripe confirms');
    expect(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND).toContain('Traveler cancelled this booking');
    expect(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_NO_REFUND.toLowerCase()).toContain('no refund');
    expect(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_NO_REFUND.toLowerCase()).not.toContain('refund due');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_SYSTEM_MESSAGE.toLowerCase()).toContain('unpaid checkout');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_SYSTEM_MESSAGE.toLowerCase()).toContain('no payment was collected');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_SYSTEM_MESSAGE.toLowerCase()).not.toContain('refund due');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_DIFF.toLowerCase()).toContain('no payment was collected');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_FOOTER.toLowerCase()).toContain('no payment was collected');
    expect(TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_FOOTER.toLowerCase()).not.toContain('refund due');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_CANCEL_UNPAID_CHECKOUT_EMAIL_FOOTER)).toBe(false);
    expect(TRAVELER_CANCEL_NO_REFUND_EMAIL_FOOTER.toLowerCase()).toContain('no refund applies');
    expect(TRAVELER_CANCEL_NO_REFUND_EMAIL_FOOTER.toLowerCase()).not.toContain('refund due');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_CANCEL_NO_REFUND_EMAIL_FOOTER)).toBe(false);
    expect(SUPPLIER_BOOKING_CANCELLED_UNPAID_NOTIFY_SUB.toLowerCase()).toContain('unpaid checkout');
    expect(SUPPLIER_BOOKING_CANCELLED_UNPAID_NOTIFY_SUB.toLowerCase()).toContain('no payment was collected');
    expect(SUPPLIER_BOOKING_CANCELLED_UNPAID_NOTIFY_SUB.toLowerCase()).toContain('nothing is refund due');
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_BOOKING_CANCELLED_UNPAID_NOTIFY_SUB)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND)).toBe(false);
    // Keep SQL cancel_booking_as_traveler bodies in sync with these constants.
    expect(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND).toContain(
      'A refund has been queued with Stripe'
    );
    expect(presentTravelerSystemMessage(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND).toLowerCase()).toContain(
      'being processed by traverion'
    );
    expect(presentTravelerSystemMessage(TRAVELER_SELF_CANCEL_SYSTEM_MESSAGE_FULL_REFUND).toLowerCase()).not.toContain(
      'stripe'
    );
    expect(SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB.toLowerCase()).toContain('traveler cancelled');
    expect(SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB.toLowerCase()).toContain('refund');
    expect(SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB.toLowerCase()).not.toBe('a booking was cancelled.');
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_BOOKING_CANCELLED_NOTIFY_SUB)).toBe(false);
    // Phase 1724: paid cancel partner copy distinguishes full_refund vs no_refund.
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('full refund is due');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('stripe');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('tours and stays');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('rental refunds are reviewed');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).toContain('only after stripe confirms');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).not.toContain('when a refund applies');
    expect(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB.toLowerCase()).not.toContain(
      'does not send refunds automatically'
    );
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_BOOKING_CANCELLED_FULL_REFUND_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB.toLowerCase()).toContain('no refund applies');
    expect(SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB.toLowerCase()).not.toContain('refund due');
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_BOOKING_CANCELLED_NO_REFUND_NOTIFY_SUB)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB.toLowerCase()).toContain('my bookings');
    expect(SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB.toLowerCase()).not.toContain('receives the same summary by email');
    expect(SUPPLIER_HOST_SCHEDULE_UPDATED_NOTIFY_SUB.toLowerCase()).not.toContain('was sent the same');
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_GUEST_DETAILS_UPDATED_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_GUEST_DETAILS_UPDATED_NOTIFY_SUB.toLowerCase()).toContain('bookings is the durable record');
    expect(SUPPLIER_GUEST_DETAILS_UPDATED_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_GUEST_INBOX_MESSAGE_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_GUEST_INBOX_MESSAGE_NOTIFY_SUB.toLowerCase()).toContain('inbox');
    expect(SUPPLIER_GUEST_INBOX_MESSAGE_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(SUPPLIER_GUEST_INBOX_MESSAGE_NOTIFY_SUB.toLowerCase()).not.toContain('place-of-stay');
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_BOOKING_DETAIL_CHANGED_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_BOOKING_DETAIL_CHANGED_NOTIFY_SUB.toLowerCase()).toContain('bookings');
    expect(SUPPLIER_BOOKING_DETAIL_CHANGED_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_NEW_REVIEW_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_NEW_REVIEW_NOTIFY_SUB.toLowerCase()).toContain('reviews');
    expect(SUPPLIER_NEW_REVIEW_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_NEW_BOOKING_PAID_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_NEW_BOOKING_PAID_NOTIFY_SUB.toLowerCase()).toContain('bookings');
    expect(SUPPLIER_NEW_BOOKING_PAID_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_NEW_BOOKING_PENDING_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_NEW_BOOKING_PENDING_NOTIFY_SUB.toLowerCase()).toContain('traveler completes checkout');
    expect(SUPPLIER_NEW_BOOKING_PENDING_NOTIFY_SUB.toLowerCase()).not.toContain('collect payment');
    expect(SUPPLIER_NEW_BOOKING_PENDING_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(SUPPLIER_CANCELLATION_DECLINED_NOTIFY_SUB)).toBe(false);
    expect(SUPPLIER_CANCELLATION_DECLINED_NOTIFY_SUB.toLowerCase()).toContain('bookings');
    expect(SUPPLIER_CANCELLATION_DECLINED_NOTIFY_SUB.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(BOOKING_CONFIRMED_PAID_FOLLOWUP_NOTE)).toBe(false);
    expect(BOOKING_CONFIRMED_PAID_FOLLOWUP_NOTE.toLowerCase()).toContain('my bookings');
    expect(BOOKING_CONFIRMED_PAID_FOLLOWUP_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(BOOKING_CONFIRMED_PAID_FOLLOWUP_NOTE.toLowerCase()).not.toContain('follow up by email');
    expect(bookingConfirmationPromisesEmailSent(BOOKING_CONFIRMED_PAID_RECEIPT_LINE)).toBe(false);
    expect(BOOKING_CONFIRMED_PAID_RECEIPT_LINE.toLowerCase()).toContain('my bookings is the durable receipt');
    expect(BOOKING_CONFIRMED_PAID_RECEIPT_LINE.toLowerCase()).not.toContain('keep this email for your records');
    expect(paidConfirmationReceiptLine('stay').toLowerCase()).toContain('charged for this stay');
    expect(paidConfirmationReceiptLine('tour')).toBe(BOOKING_CONFIRMED_PAID_RECEIPT_LINE);
    expect(confirmationEmailListingLabel('stay')).toBe('Stay');
    expect(confirmationEmailListingLabel('tour')).toBe('Tour');
    expect(paidConfirmationEmailMaySend('paid')).toBe(true);
    expect(paidConfirmationEmailMaySend('pending')).toBe(false);
    expect(paidConfirmationEmailMaySend('failed')).toBe(false);
    expect(PARTNER_MONEY_COLLECTED_TO_DATE_NOTE.toLowerCase()).toContain('not a bank payout');
    expect(PARTNER_MONEY_COLLECTED_TO_DATE_NOTE.toLowerCase()).toContain('payouts run when');
    expect(PARTNER_MONEY_PAID_OUT_TO_DATE_NOTE.toLowerCase()).toContain('payouts recorded on this ledger');
    expect(PARTNER_MONEY_PAID_OUT_TO_DATE_NOTE.toLowerCase()).not.toContain('guest checkout totals — not a stripe');
    expect(PARTNER_MONEY_PAID_OUT_TO_DATE_NOTE.toLowerCase()).toContain('not guest checkout');
    expect(PARTNER_MONEY_EMPTY_TITLE.toLowerCase()).toContain('nothing collected');
    expect(PARTNER_MONEY_EMPTY_TITLE.toLowerCase()).not.toContain('payout');
    expect(PARTNER_MONEY_EMPTY_BODY.toLowerCase()).toContain('collected amount');
    expect(PARTNER_MONEY_EMPTY_BODY.toLowerCase()).toContain('payouts stay manual');
    expect(PARTNER_MONEY_LOAD_ERROR_TITLE.toLowerCase()).toBe('money unavailable');
    expect(PARTNER_MONEY_LOAD_ERROR_TITLE.toLowerCase()).not.toContain('payout');
    expect(PARTNER_MONEY_LOAD_ERROR_BODY.toLowerCase()).toContain('load money');
    expect(PARTNER_MONEY_LOAD_ERROR_BODY.toLowerCase()).not.toContain('load payouts');
    expect(PARTNER_MONEY_FILTER_EMPTY_BODY.toLowerCase()).not.toContain('payout history exists');
    expect(PARTNER_MONEY_AVAILABLE_BALANCE_LABEL.toLowerCase()).toBe('collected balance');
    expect(PARTNER_MONEY_AVAILABLE_BALANCE_LABEL.toLowerCase()).not.toContain('pending payout');
    expect(PARTNER_MONEY_NEGATIVE_BALANCE_LABEL).toBe('Balance');
    expect(PARTNER_MONEY_NEGATIVE_BALANCE_NOTE.toLowerCase()).toContain('payouts stay manual');
    expect(PARTNER_MONEY_NEGATIVE_BALANCE_NOTE.toLowerCase()).toContain('no queued next payout');
    expect(PARTNER_MONEY_NEGATIVE_BALANCE_NOTE.toLowerCase()).not.toContain('before the next payout');
    expect(PARTNER_MONEY_PERIOD_NOT_PAID_OUT_LABEL.toLowerCase()).toBe('not paid out');
    expect(PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE.toLowerCase()).toContain('once payouts are enabled');
    expect(PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE.toLowerCase()).toContain('not a queued transfer');
    expect(PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE.toLowerCase()).toContain('preference');
    expect(PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE.toLowerCase()).not.toMatch(/\d+\s*%/);
    expect(PARTNER_MONEY_THRESHOLD_PROGRESS_SUFFIX).toBe(PARTNER_MONEY_THRESHOLD_PREFERENCE_NOTE);
    expect(PARTNER_PAYOUT_FREQUENCY_HINT.toLowerCase()).toContain('not an active schedule');
    expect(PARTNER_PAYOUT_FREQUENCY_MONTHLY_LABEL.toLowerCase()).toBe('monthly');
    expect(PARTNER_PAYOUT_FREQUENCY_MONTHLY_DETAIL.toLowerCase()).toContain('1st');
    expect(PARTNER_PAYOUT_FREQUENCY_MONTHLY_DETAIL.toLowerCase()).toContain('15%');
    expect(PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_LABEL.toLowerCase()).toBe('twice a month');
    expect(PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_DETAIL.toLowerCase()).toContain('1st');
    expect(PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_DETAIL.toLowerCase()).toContain('15th');
    expect(PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_DETAIL.toLowerCase()).toContain('3%');
    expect(PARTNER_PAYOUT_FREQUENCY_TWICE_MONTHLY_DETAIL.toLowerCase()).toContain('18%');
    expect(PARTNER_ONBOARDING_CHECKLIST_DONE_NOTE.toLowerCase()).toContain('publishing waits');
    expect(PARTNER_ONBOARDING_CHECKLIST_DONE_NOTE.toLowerCase()).not.toContain('ready to run');
    expect(PARTNER_ONBOARDING_PUBLISH_READY_NOTE.toLowerCase()).toContain('verified');
    expect(PARTNER_ONBOARDING_PUBLISH_READY_NOTE.toLowerCase()).toContain('publish');
    expect(BOOKING_MESSAGE_EMPTY_BODY_ERROR.toLowerCase()).toContain('before posting');
    expect(BOOKING_MESSAGE_EMPTY_BODY_ERROR.toLowerCase()).not.toContain('before sending');
    expect(PARTNER_BUSINESS_READY_TO_SUBMIT_NOTE.toLowerCase()).toContain('submit them to traverion');
    expect(PARTNER_BUSINESS_READY_TO_SUBMIT_NOTE.toLowerCase()).not.toContain('send them to traverion');
    expect(TRAVELER_PICKUP_PENDING_UI_NOTE.toLowerCase()).toContain('when the host updates them');
    expect(TRAVELER_PICKUP_PENDING_UI_NOTE.toLowerCase()).not.toContain('when ready');
    expect(bookingConfirmationPromisesEmailSent(BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE)).toBe(false);
    expect(BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE.toLowerCase()).toContain('my bookings');
    expect(BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE.toLowerCase()).not.toContain('may follow up');
    expect(BOOKING_CONFIRMED_UI_FOLLOWUP_NOTE.toLowerCase()).not.toContain('may send arrival');
    expect(bookingConfirmationPromisesEmailSent(BOOKING_REQUEST_EMAIL_FOLLOWUP_NOTE)).toBe(false);
    expect(BOOKING_REQUEST_EMAIL_FOLLOWUP_NOTE.toLowerCase()).toContain('my bookings');
    expect(BOOKING_REQUEST_EMAIL_FOLLOWUP_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(BOOKING_REQUEST_EMAIL_FOLLOWUP_NOTE.toLowerCase()).not.toContain('you will receive another email');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_NEW_BOOKING_MESSAGE_EMAIL_NOTE)).toBe(false);
    expect(TRAVELER_NEW_BOOKING_MESSAGE_EMAIL_NOTE.toLowerCase()).toContain('my bookings');
    expect(TRAVELER_NEW_BOOKING_MESSAGE_EMAIL_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_HOST_SCHEDULE_UPDATED_EMAIL_NOTE)).toBe(false);
    expect(TRAVELER_HOST_SCHEDULE_UPDATED_EMAIL_NOTE.toLowerCase()).toContain('my bookings');
    expect(TRAVELER_HOST_SCHEDULE_UPDATED_EMAIL_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(TRAVELER_HOST_SCHEDULE_UPDATED_EMAIL_NOTE.toLowerCase()).not.toContain(
      'reply to the provider if you need help'
    );
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_DETAILS_UPDATED_EMAIL_NOTE)).toBe(false);
    expect(TRAVELER_DETAILS_UPDATED_EMAIL_NOTE.toLowerCase()).toContain('my bookings');
    expect(TRAVELER_DETAILS_UPDATED_EMAIL_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(TRAVELER_DETAILS_UPDATED_EMAIL_NOTE.toLowerCase()).toContain('if you did not make this change');
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_CANCELLATION_DECLINED_EMAIL_NOTE)).toBe(false);
    expect(TRAVELER_CANCELLATION_DECLINED_EMAIL_NOTE.toLowerCase()).toContain('my bookings');
    expect(TRAVELER_CANCELLATION_DECLINED_EMAIL_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(bookingConfirmationPromisesEmailSent(TRAVELER_PICKUP_ACTION_EMAIL_NOTE)).toBe(false);
    expect(TRAVELER_PICKUP_ACTION_EMAIL_NOTE.toLowerCase()).toContain('my bookings');
    expect(TRAVELER_PICKUP_ACTION_EMAIL_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
  });

  it('marketing contact thank-you copy does not promise a reply email', () => {
    expect(CONTACT_FORM_SUCCESS_HEADING.toLowerCase()).toBe('message received');
    expect(CONTACT_FORM_SUCCESS_HEADING.toLowerCase()).not.toContain('sent');
    expect(PARTNERSHIP_FORM_SUCCESS_HEADING.toLowerCase()).toBe('application received');
    expect(PARTNERSHIP_FORM_SUCCESS_HEADING.toLowerCase()).not.toContain('sent');
    expect(CONTACT_FORM_SUBMIT_ERROR.toLowerCase()).toContain('submit');
    expect(CONTACT_FORM_SUBMIT_ERROR.toLowerCase()).not.toContain('send');
    expect(PARTNERSHIP_FORM_SUBMIT_ERROR.toLowerCase()).toContain('submit');
    expect(PARTNERSHIP_FORM_SUBMIT_ERROR.toLowerCase()).not.toContain('send');
    expect(PARTNER_CANCEL_REQUEST_SUBMIT_ERROR.toLowerCase()).toContain('submit');
    expect(PARTNER_CANCEL_REQUEST_SUBMIT_ERROR.toLowerCase()).not.toContain('send');
    expect(PARTNER_CANCEL_REQUEST_CONSEQUENCES_TITLE.toLowerCase()).toContain('submit');
    expect(PARTNER_CANCEL_REQUEST_CONSEQUENCES_TITLE.toLowerCase()).not.toContain('send');
    expect(PARTNER_CANCEL_REQUEST_FEE_TIMING_NOTE.toLowerCase()).toContain('submit');
    expect(PARTNER_CANCEL_REQUEST_FEE_TIMING_NOTE.toLowerCase()).not.toContain('send');
    expect(PARTNER_LANDING_GET_PAID_NOTE.toLowerCase()).toContain('automatic payouts');
    expect(PARTNER_LANDING_HOW_PUBLISH_NOTE.toLowerCase()).toContain('business and payout verification');
    expect(PARTNER_LANDING_HOW_PUBLISH_NOTE.toLowerCase()).not.toContain('publish a tour or stay. travelers book');
    expect(BOOKING_MESSAGE_SUBMIT_ERROR.toLowerCase()).toContain('post');
    expect(BOOKING_MESSAGE_SUBMIT_ERROR.toLowerCase()).not.toContain('send');
    expect(BOOKING_MESSAGE_SUBMIT_ERROR_TITLE.toLowerCase()).toBe('message not posted');
    expect(BOOKING_MESSAGE_SUBMIT_ERROR_TITLE.toLowerCase()).not.toContain('sent');
    expect(bookingConfirmationPromisesEmailSent(CONTACT_FORM_THANK_YOU)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNERSHIP_FORM_THANK_YOU)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent('Thank you. We will review your details and reply by email.')).toBe(true);
    expect(bookingConfirmationPromisesEmailSent('Thank you. We will get back to you by email.')).toBe(true);
    expect(CONTACT_FORM_THANK_YOU.toLowerCase()).toContain('message is saved');
    expect(PARTNERSHIP_FORM_THANK_YOU.toLowerCase()).toContain('application is saved');
    expect(CONTACT_FORM_THANK_YOU.toLowerCase()).toContain('team has been notified');
    expect(PARTNERSHIP_FORM_THANK_YOU.toLowerCase()).toContain('team has been notified');
    expect(CONTACT_FORM_THANK_YOU.toLowerCase()).toContain('do not treat that as proof of a reply');
    expect(PARTNERSHIP_FORM_THANK_YOU.toLowerCase()).toContain('do not treat that as proof of a reply');
  });

  it('Terms and partner marketing copy do not promise email as the only notice of changes', () => {
    expect(bookingConfirmationPromisesEmailSent(TERMS_MATERIAL_CHANGES_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(TERMS_LAST_MINUTE_CHANGES_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNER_TERMS_MATERIAL_CHANGES_NOTE)).toBe(false);
    expect(
      bookingConfirmationPromisesEmailSent(
        'We will notify users of any material changes via email or through our website.'
      )
    ).toBe(true);
    expect(
      bookingConfirmationPromisesEmailSent(
        'material changes will be communicated through the portal or by email where appropriate.'
      )
    ).toBe(true);
    expect(TERMS_MATERIAL_CHANGES_NOTE.toLowerCase()).toContain('posted on this website');
    expect(PARTNER_TERMS_MATERIAL_CHANGES_NOTE.toLowerCase()).toContain('partner portal');
    expect(TERMS_MATERIAL_CHANGES_NOTE.toLowerCase()).toContain('does not treat email delivery as the only notice');
    expect(PARTNER_TERMS_MATERIAL_CHANGES_NOTE.toLowerCase()).toContain('does not treat email delivery as the only notice');
    expect(TERMS_LAST_MINUTE_CHANGES_NOTE.toLowerCase()).toContain('my bookings is the durable record');
    expect(TERMS_LAST_MINUTE_CHANGES_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof'
    );
    expect(TERMS_LAST_MINUTE_CHANGES_NOTE.toLowerCase()).not.toContain(
      'using the email or phone number you provided'
    );
  });

  it('Privacy copy does not treat email delivery as proof of a notice', () => {
    expect(bookingConfirmationPromisesEmailSent(PRIVACY_COMMUNICATIONS_NOTE)).toBe(false);
    expect(bookingConfirmationPromisesEmailSent(PARTNER_PRIVACY_COMMUNICATIONS_NOTE)).toBe(false);
    expect(PRIVACY_COMMUNICATIONS_NOTE.toLowerCase()).toContain('my bookings');
    expect(PARTNER_PRIVACY_COMMUNICATIONS_NOTE.toLowerCase()).toContain('partner portal');
    expect(PRIVACY_COMMUNICATIONS_NOTE.toLowerCase()).toContain('does not treat email delivery as proof you received');
    expect(PARTNER_PRIVACY_COMMUNICATIONS_NOTE.toLowerCase()).toContain(
      'does not treat email delivery as proof you received'
    );
  });

  it('Cookies copy does not treat email delivery as proof of a preference update', () => {
    expect(bookingConfirmationPromisesEmailSent(COOKIES_PREFERENCES_NOTE)).toBe(false);
    expect(COOKIES_PREFERENCES_NOTE.toLowerCase()).toContain('saved on this website');
    expect(COOKIES_PREFERENCES_NOTE.toLowerCase()).toContain('does not treat email delivery as proof');
  });

  it('confirmation load failure surfaces ErrorState only before a row exists', () => {
    expect(confirmationLoadErrorShouldSurface(false)).toBe(true);
    expect(confirmationLoadErrorShouldSurface(true)).toBe(false);
  });

  it('confirmation page phase must not treat cancelled+paid as Booking confirmed', () => {
    expect(
      bookingConfirmationPhase({ status: 'cancelled', payment_status: 'paid', amount_paid: 189 })
    ).toBe('cancelled');
    expect(
      bookingConfirmationPhase({ status: 'confirmed', payment_status: 'refunded', amount_paid: 189 })
    ).toBe('confirmed');
    expect(
      bookingConfirmationPhase({ status: 'confirmed', payment_status: 'paid', amount_paid: 189 })
    ).toBe('confirmed');
    expect(
      bookingConfirmationPhase({ status: 'pending', payment_status: 'pending' })
    ).toBe('confirming');
    expect(
      bookingConfirmationPhase({ status: 'pending', payment_status: 'failed' })
    ).toBe('needs_pay');
    expect(
      bookingConfirmationPhase({
        status: 'pending',
        payment_status: 'authorized',
        approval_status: 'pending',
      })
    ).toBe('received');
    expect(
      bookingConfirmationPhase({
        status: 'pending',
        payment_status: 'authorized',
        approval_status: 'accepted',
      })
    ).toBe('confirming');
    expect(
      bookingConfirmationPhase(
        {
          status: 'pending',
          payment_status: 'pending',
          hold_expires_at: '2026-09-01T10:00:00.000Z',
        },
        Date.parse('2026-09-01T12:00:00.000Z')
      )
    ).toBe('needs_pay');
    expect(
      bookingConfirmationPhase(
        {
          status: 'pending',
          payment_status: 'pending',
          hold_expires_at: '2026-09-01T12:20:00.000Z',
        },
        Date.parse('2026-09-01T12:00:00.000Z')
      )
    ).toBe('confirming');
    const due = bookingConfirmationCancelledBody({
      status: 'cancelled',
      payment_status: 'paid',
      amount_paid: 189,
    });
    expect(due.toLowerCase()).toContain('a refund of');
    expect(due.toLowerCase()).toContain('is due');
    expect(due.toLowerCase()).not.toContain('stripe');
    expect(bookingConfirmationPromisesEmailSent(due)).toBe(false);

    const dueNext = bookingConfirmationCancelledNextStep({
      status: 'cancelled',
      payment_status: 'paid',
      amount_paid: 189,
    });
    expect(dueNext.toLowerCase()).toContain('refund status: refund due');

    const noRefundNext = bookingConfirmationCancelledNextStep({
      status: 'cancelled',
      payment_status: 'paid',
      amount_paid: 189,
      refund_choice: 'no_refund',
    });
    expect(noRefundNext.toLowerCase()).not.toContain('refund due');
    expect(noRefundNext.toLowerCase()).toContain('no refund applies');

    const unpaidNext = bookingConfirmationCancelledNextStep({
      status: 'cancelled',
      payment_status: 'pending',
    });
    expect(unpaidNext.toLowerCase()).not.toContain('refund due');
    expect(unpaidNext.toLowerCase()).toContain('no payment was collected');
  });
});

describe('stayConfirmationPaidNightlyBreakdown (Phase 1579)', () => {
  it('prefers column nights that reconcile over longer occupancy nights', () => {
    expect(
      stayConfirmationPaidNightlyBreakdown({
        amountPaid: 300,
        nightlyAmount: 100,
        cleaningFee: 0,
        candidateNights: [3, 5],
      })
    ).toEqual({ nights: 3 });
  });

  it('returns null when no candidate reconciles to amount_paid', () => {
    expect(
      stayConfirmationPaidNightlyBreakdown({
        amountPaid: 250,
        nightlyAmount: 100,
        cleaningFee: 0,
        candidateNights: [3, 5],
      })
    ).toBeNull();
  });

  it('includes cleaning fee in reconciliation', () => {
    expect(
      stayConfirmationPaidNightlyBreakdown({
        amountPaid: 350,
        nightlyAmount: 100,
        cleaningFee: 50,
        candidateNights: [5, 3],
      })
    ).toEqual({ nights: 3 });
  });
});

describe('confirmationStayNightCount (Phase 1580)', () => {
  it('uses paid breakdown nights when present', () => {
    expect(
      confirmationStayNightCount({
        paidNightlyBreakdown: { nights: 3 },
        stayNights: 5,
        paidWithNightlyPricing: true,
      })
    ).toBe(3);
  });

  it('omits occupancy nights when paid+nightly cannot reconcile', () => {
    expect(
      confirmationStayNightCount({
        paidNightlyBreakdown: null,
        stayNights: 5,
        paidWithNightlyPricing: true,
      })
    ).toBeNull();
  });

  it('falls back to stayNights when not paid with nightly pricing', () => {
    expect(
      confirmationStayNightCount({
        paidNightlyBreakdown: null,
        stayNights: 5,
        paidWithNightlyPricing: false,
      })
    ).toBe(5);
  });
});

describe('stayPaidAdjacentNightCount (Phase 1588)', () => {
  it('prefers column nights that reconcile when payment collected + nightly', () => {
    expect(
      stayPaidAdjacentNightCount({
        amountPaid: 300,
        nightlyAmount: 100,
        cleaningFee: 0,
        paymentCollected: true,
        columnNights: 3,
        occupancyNights: 5,
      })
    ).toBe(3);
  });

  it('omits occupancy when paid+nightly cannot reconcile', () => {
    expect(
      stayPaidAdjacentNightCount({
        amountPaid: 250,
        nightlyAmount: 100,
        paymentCollected: true,
        columnNights: 3,
        occupancyNights: 5,
      })
    ).toBeNull();
  });

  it('falls back to occupancy when not collected', () => {
    expect(
      stayPaidAdjacentNightCount({
        amountPaid: null,
        nightlyAmount: 100,
        paymentCollected: false,
        occupancyNights: 5,
      })
    ).toBe(5);
  });
});
