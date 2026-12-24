import { formatIncomeMoney } from './money';

export const TOUR_CHECKOUT_CONSENT_REQUIRED =
  'Accept the cancellation policy and Terms of Service to continue.';

export const TOUR_CHECKOUT_QUOTE_CHANGE_TITLE = 'The total has changed';

export function formatCheckoutPayMoney(amount: number, currency: string): string {
  return formatIncomeMoney(amount, currency);
}

export function tourCheckoutPayButtonLabel(input: {
  submitting: boolean;
  capacityUnknown: boolean;
  capacitySoldOut: boolean;
  departureTime?: string | null;
  quoteChangePending: boolean;
  total: number | null;
  currency: string;
  supabaseConfigured: boolean;
}): string {
  if (input.submitting) return 'Opening secure payment…';
  if (input.capacityUnknown) return 'Capacity unavailable';
  if (input.capacitySoldOut) {
    return input.departureTime ? `Sold out · ${input.departureTime}` : 'Sold out';
  }
  if (input.quoteChangePending) return 'Review the updated total';
  const amount =
    input.total != null && Number.isFinite(input.total)
      ? ` — ${formatCheckoutPayMoney(input.total, input.currency)}`
      : '';
  const base = input.supabaseConfigured ? 'Continue to secure payment' : 'Continue to payment';
  return `${base}${amount}`;
}

export function tourCheckoutQuoteChangeCopy(totalLabel: string): string {
  return `The total is now ${totalLabel}. Review the updated price and accept it before continuing to payment. You were not charged.`;
}
