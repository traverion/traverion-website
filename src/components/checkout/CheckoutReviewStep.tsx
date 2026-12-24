import { Lock } from 'lucide-react';
import CheckoutConsentCheckbox from '../booking/CheckoutConsentCheckbox';
import NoticeCallout from '../NoticeCallout';
import { CHECKOUT_HOLD_MINUTES } from '../../lib/booking-hold';
import {
  TOUR_CHECKOUT_CONSENT_REQUIRED,
  TOUR_CHECKOUT_QUOTE_CHANGE_TITLE,
  tourCheckoutQuoteChangeCopy,
} from '../../lib/tour-checkout-pay';
import { PICKUP_LOCATION_TO_BE_CONFIRMED } from '../../lib/pickup-area';
import type { TourCheckoutPickupMode } from '../../lib/tour-checkout-journey';

type Props = {
  title: string;
  operatorName?: string;
  optionLabel?: string;
  dateLabel: string;
  departureLabel?: string | null;
  timezoneLabel?: string | null;
  participantsSummary: string;
  contactName: string;
  email: string;
  phone?: string;
  specialRequests?: string;
  pickupMode: TourCheckoutPickupMode;
  pickupLater: boolean;
  pickupAddress?: string | null;
  meetingAddress?: string | null;
  totalLabel: string;
  cancellationShort: string;
  cancellationText: string;
  consentAccepted: boolean;
  consentError: boolean;
  quoteChangeTotalLabel?: string | null;
  capacityUnknown: boolean;
  capacitySoldOut: boolean;
  capacityMessage?: string | null;
  error?: string | null;
  stripeCancelledCopy?: string | null;
  onEditBooking: () => void;
  onEditContact: () => void;
  onEditPickup: () => void;
  onConsentChange: (next: boolean) => void;
  onAcceptUpdatedTotal: () => void;
  onRecoverAvailability: () => void;
};

export default function CheckoutReviewStep({
  title,
  operatorName,
  optionLabel,
  dateLabel,
  departureLabel,
  timezoneLabel,
  participantsSummary,
  contactName,
  email,
  phone,
  specialRequests,
  pickupMode,
  pickupLater,
  pickupAddress,
  meetingAddress,
  totalLabel,
  cancellationShort,
  cancellationText,
  consentAccepted,
  consentError,
  quoteChangeTotalLabel,
  capacityUnknown,
  capacitySoldOut,
  capacityMessage,
  error,
  onEditBooking,
  onEditContact,
  onEditPickup,
  onConsentChange,
  onAcceptUpdatedTotal,
  onRecoverAvailability,
}: Props) {
  const pickupHeading = pickupMode === 'meet' ? 'Meeting point' : 'Pickup';
  const pickupValue =
    pickupMode === 'pickup'
      ? pickupLater
        ? PICKUP_LOCATION_TO_BE_CONFIRMED
        : pickupAddress || 'No pickup location selected'
      : pickupMode === 'meet'
        ? meetingAddress || 'Meeting point not set'
        : 'No pickup or meeting point for this option';

  return (
    <>
      <h2 className="font-sans text-lg font-semibold tracking-tight text-ink">Review & payment</h2>
      <p className="mt-0.5 text-[13px] text-ink-muted">Check these details, then continue to secure payment.</p>

      <section className="tv-checkout-review-section">
        <div className="tv-checkout-review-section__head">
          <h3>Experience</h3>
          <button type="button" onClick={onEditBooking}>
            Edit
          </button>
        </div>
        <p className="text-sm font-semibold leading-snug text-ink">{title}</p>
        {operatorName ? <p className="mt-0.5 text-[13px] text-ink-muted">Operated by {operatorName}</p> : null}
        {optionLabel ? <p className="mt-0.5 text-[13px] text-ink-muted break-words">{optionLabel}</p> : null}
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">Date</dt>
            <dd className="mt-0.5 font-medium text-ink">{dateLabel || '—'}</dd>
          </div>
          {departureLabel ? (
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">Departure</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-ink">
                {departureLabel}
                {timezoneLabel ? <span className="text-ink-muted"> · {timezoneLabel}</span> : null}
              </dd>
            </div>
          ) : null}
          <div className={departureLabel ? '' : 'col-span-2'}>
            <dt className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-faint">Travelers</dt>
            <dd className="mt-0.5 font-medium text-ink">{participantsSummary}</dd>
          </div>
        </dl>
      </section>

      <section className="tv-checkout-review-section">
        <div className="tv-checkout-review-section__head">
          <h3>Contact</h3>
          <button type="button" onClick={onEditContact}>
            Edit
          </button>
        </div>
        <p className="text-sm font-medium text-ink break-words">{contactName || 'Name missing'}</p>
        <p className="text-[13px] text-ink-muted break-all">{email}</p>
        {phone?.trim() ? <p className="text-[13px] text-ink-muted">{phone.trim()}</p> : null}
        {specialRequests?.trim() ? (
          <p className="mt-2 text-[13px] leading-relaxed text-ink-muted whitespace-pre-wrap">
            Special request: {specialRequests.trim()}
          </p>
        ) : null}
      </section>

      {pickupMode !== 'none' ? (
        <section className="tv-checkout-review-section">
          <div className="tv-checkout-review-section__head">
            <h3>{pickupHeading}</h3>
            {pickupMode === 'pickup' ? (
              <button type="button" onClick={onEditPickup}>
                Edit
              </button>
            ) : null}
          </div>
          <p className="text-[13px] font-medium text-ink break-words">{pickupValue}</p>
          {pickupMode === 'pickup' && pickupLater ? (
            <p className="mt-1 text-[13px] text-ink-muted">
              Pickup remains unconfirmed until a valid location is added.
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="tv-checkout-review-section tv-checkout-pay-section">
        <h3>Payment</h3>
        <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">Total payable</p>
        <p className="mt-1 font-sans text-[1.65rem] font-semibold leading-none tracking-tight tabular-nums text-ink">
          {totalLabel}
        </p>
        <p className="mt-2 text-[13px] text-ink-muted">
          Your booking is confirmed only after payment succeeds. Unpaid checkout holds expire after{' '}
          {CHECKOUT_HOLD_MINUTES} minutes.
        </p>
        <p className="mt-2.5 text-[13px] font-medium leading-snug text-ink">{cancellationShort}</p>
        <details className="mt-1">
          <summary className="cursor-pointer text-[13px] font-semibold text-finland">Full cancellation terms</summary>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">{cancellationText}</p>
        </details>
        <p className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted">
          <Lock className="h-3.5 w-3.5 text-finland" aria-hidden />
          Secure payment processed by Stripe
        </p>
      </section>

      {quoteChangeTotalLabel ? (
        <div className="mt-3">
          <NoticeCallout title={TOUR_CHECKOUT_QUOTE_CHANGE_TITLE} tone="warn">
            <p>{tourCheckoutQuoteChangeCopy(quoteChangeTotalLabel)}</p>
            <button type="button" className="tv-btn-primary mt-3" onClick={onAcceptUpdatedTotal}>
              Accept updated total of {quoteChangeTotalLabel}
            </button>
          </NoticeCallout>
        </div>
      ) : null}

      <div className="mt-3">
        <CheckoutConsentCheckbox
          id="booking-checkout-consent"
          checked={consentAccepted}
          invalid={consentError}
          describedBy={consentError ? 'booking-checkout-consent-error' : undefined}
          onChange={onConsentChange}
        />
        {consentError ? (
          <p id="booking-checkout-consent-error" className="mt-2 text-sm text-red-800" role="alert">
            {TOUR_CHECKOUT_CONSENT_REQUIRED}
          </p>
        ) : null}
      </div>

      {capacityUnknown || capacitySoldOut ? (
        <div className="mt-3">
          <NoticeCallout
            title={capacityUnknown ? 'Capacity unavailable' : 'Not enough spots left'}
            tone="warn"
          >
            <p>
              {capacityMessage ||
                (capacityUnknown
                  ? 'We could not verify departure capacity. Check your connection and try again.'
                  : 'This departure no longer has enough space for your party.')}
            </p>
            <button type="button" className="tv-btn-primary mt-3" onClick={onRecoverAvailability}>
              Choose another date or departure
            </button>
          </NoticeCallout>
        </div>
      ) : null}
      {error ? (
        <div className="mt-3">
          <NoticeCallout title="Payment could not start" tone="danger">
            {error}
          </NoticeCallout>
        </div>
      ) : null}
    </>
  );
}
