import { ChevronDown } from 'lucide-react';
import { formatMoney } from '../../lib/money';

export type CheckoutSummaryQuoteRow = {
  categoryId: string;
  quantity: number;
  label: string;
  unitPrice: number;
};

type Props = {
  title: string;
  image: string;
  operatorName?: string;
  optionLabel?: string;
  dateLabel: string;
  departureLabel?: string | null;
  timezoneLabel?: string | null;
  participantsSummary: string;
  locationLabel?: string | null;
  pickupLabel?: string | null;
  meetingLabel?: string | null;
  totalLabel: string;
  currency: string;
  cancellationShort: string;
  cancellationText: string;
  discountLabel?: string | null;
  originalTotal?: number | null;
  savings?: number | null;
  reviewedPriceNote?: boolean;
  quoteRows?: CheckoutSummaryQuoteRow[];
  onEditBooking?: () => void;
  compact?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
};

function SummaryFacts(props: Props) {
  return (
    <dl className="tv-checkout-summary__facts">
      {props.optionLabel ? (
        <div>
          <dt>Option</dt>
          <dd>{props.optionLabel}</dd>
        </div>
      ) : null}
      <div>
        <dt>Date</dt>
        <dd>{props.dateLabel || '—'}</dd>
      </div>
      {props.departureLabel ? (
        <div>
          <dt>Departure</dt>
          <dd>
            {props.departureLabel}
            {props.timezoneLabel ? <span className="tv-checkout-summary__tz"> · {props.timezoneLabel}</span> : null}
          </dd>
        </div>
      ) : null}
      <div>
        <dt>Participants</dt>
        <dd>{props.participantsSummary}</dd>
      </div>
      {props.locationLabel ? (
        <div>
          <dt>Location</dt>
          <dd>{props.locationLabel}</dd>
        </div>
      ) : null}
      {props.pickupLabel ? (
        <div>
          <dt>Pickup</dt>
          <dd>{props.pickupLabel}</dd>
        </div>
      ) : null}
      {props.meetingLabel ? (
        <div>
          <dt>Meeting point</dt>
          <dd>{props.meetingLabel}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function SummaryPricing(props: Props) {
  return (
    <div className="tv-checkout-summary__price">
      {props.savings != null && props.originalTotal != null ? (
        <div className="tv-checkout-summary__promo">
          <p>
            Regular price <span className="tabular-nums line-through">{formatMoney(props.originalTotal, props.currency)}</span>
          </p>
          <p className="tv-checkout-summary__save">
            You save {formatMoney(props.savings, props.currency)}
            {props.discountLabel ? ` · ${props.discountLabel}` : ''}
          </p>
        </div>
      ) : props.discountLabel ? (
        <p className="tv-checkout-summary__save">{props.discountLabel}</p>
      ) : null}
      {props.reviewedPriceNote ? (
        <p className="tv-checkout-summary__note">Updated price. Review it before continuing to payment.</p>
      ) : props.quoteRows?.length ? (
        <ul className="tv-checkout-summary__lines">
          {props.quoteRows.map((row) => (
            <li key={row.categoryId}>
              <span>
                {row.quantity} × {row.label}
              </span>
              <span className="tabular-nums">{formatMoney(row.quantity * row.unitPrice, props.currency)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="tv-checkout-summary__total-label">Total</p>
      <p className="tv-checkout-summary__total">{props.totalLabel}</p>
      <p className="tv-checkout-summary__currency">{props.currency}</p>
    </div>
  );
}

export default function CheckoutBookingSummary(props: Props) {
  if (props.compact) {
    return (
      <div className="tv-checkout-summary tv-checkout-summary--compact">
        <button
          type="button"
          className="tv-checkout-summary__toggle"
          aria-expanded={Boolean(props.expanded)}
          onClick={props.onToggleExpanded}
        >
          <img src={props.image} alt={props.title} className="tv-checkout-summary__thumb" />
          <span className="tv-checkout-summary__toggle-copy">
            <span className="tv-checkout-summary__title">{props.title}</span>
            {props.operatorName ? <span className="tv-checkout-summary__operator">{props.operatorName}</span> : null}
            <span className="tv-checkout-summary__meta">
              {props.dateLabel || 'Date'}
              {props.departureLabel ? ` · ${props.departureLabel}` : ''}
            </span>
          </span>
          <span className="tv-checkout-summary__toggle-total">
            <span>{props.totalLabel}</span>
            <ChevronDown className={`h-4 w-4 ${props.expanded ? 'rotate-180' : ''}`} aria-hidden />
          </span>
        </button>
        {props.expanded ? (
          <div className="tv-checkout-summary__compact-body">
            <SummaryFacts {...props} />
            <SummaryPricing {...props} />
            <p className="tv-checkout-summary__cancel">{props.cancellationShort}</p>
            <details>
              <summary>Full cancellation terms</summary>
              <p>{props.cancellationText}</p>
            </details>
            {props.onEditBooking ? (
              <button type="button" className="tv-checkout-summary__edit" onClick={props.onEditBooking}>
                Edit booking
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <aside className="tv-checkout-summary">
      <div className="tv-checkout-summary__hero">
        <img src={props.image} alt={props.title} className="tv-checkout-summary__thumb tv-checkout-summary__thumb--hero" />
        <div className="min-w-0">
          <h2 className="tv-checkout-summary__title">{props.title}</h2>
          {props.operatorName ? <p className="tv-checkout-summary__operator">{props.operatorName}</p> : null}
        </div>
      </div>
      <SummaryFacts {...props} />
      {props.onEditBooking ? (
        <button type="button" className="tv-checkout-summary__edit" onClick={props.onEditBooking}>
          Edit booking
        </button>
      ) : null}
      <SummaryPricing {...props} />
      <div className="tv-checkout-summary__policy">
        <p>{props.cancellationShort}</p>
        <details>
          <summary>Full cancellation terms</summary>
          <p>{props.cancellationText}</p>
        </details>
      </div>
    </aside>
  );
}
