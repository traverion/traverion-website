/**
 * Stripe processing-fee attribution.
 * The fee lives in the settlement currency of the balance transaction.
 * The customer charge currency is stored separately.
 * When currencies differ, the fee is converted back to the charge currency
 * only with the recorded Stripe exchange rate. No rate is invented.
 */

export type StripeFeeDetail = {
  amount: number;
  currency: string;
  description?: string | null;
  type?: string | null;
};

export type StripeFeeCaptureInput = {
  chargeCurrency: string;
  chargeAmountMinor: number;
  commissionMinor: number;
  feeMinor: number;
  feeCurrency: string;
  settlementAmountMinor?: number | null;
  settlementNetMinor?: number | null;
  exchangeRate?: number | null;
  balanceTransactionId?: string | null;
  feeDetails?: StripeFeeDetail[] | null;
  refundFeeReturnedMinor?: number | null;
};

export type RecordedStripeProcessingFee = {
  chargeCurrency: string;
  feeCurrency: string;
  chargeAmountMinor: number;
  stripeFeeMinor: number;
  commissionMinor: number;
  settlementAmountMinor: number | null;
  settlementNetMinor: number | null;
  exchangeRate: number | null;
  balanceTransactionId: string | null;
  feeDetails: StripeFeeDetail[];
  refundFeeReturnedMinor: number;
  currenciesAligned: boolean;
  platformRevenueAfterFeeMinor: number | null;
  conversionRequired: boolean;
};

function normalizeCurrency(value: string): string {
  return value.trim().toLowerCase();
}

export function recordStripeProcessingFee(input: StripeFeeCaptureInput): RecordedStripeProcessingFee {
  const chargeCurrency = normalizeCurrency(input.chargeCurrency);
  const feeCurrency = normalizeCurrency(input.feeCurrency);
  if (!chargeCurrency || !feeCurrency) {
    throw new Error('charge_and_fee_currency_required');
  }
  if (!Number.isInteger(input.feeMinor) || input.feeMinor < 0) {
    throw new Error('fee_minor_invalid');
  }
  const currenciesAligned = chargeCurrency === feeCurrency;
  const refundFeeReturnedMinor = Math.max(0, Math.round(Number(input.refundFeeReturnedMinor ?? 0)));
  const feeInChargeCurrency = convertFeeMinor({
    feeMinor: input.feeMinor,
    feeCurrency,
    targetCurrency: chargeCurrency,
    exchangeRate: input.exchangeRate ?? null,
  });
  return {
    chargeCurrency,
    feeCurrency,
    chargeAmountMinor: input.chargeAmountMinor,
    stripeFeeMinor: input.feeMinor,
    commissionMinor: input.commissionMinor,
    settlementAmountMinor: input.settlementAmountMinor ?? null,
    settlementNetMinor: input.settlementNetMinor ?? null,
    exchangeRate: input.exchangeRate ?? null,
    balanceTransactionId: input.balanceTransactionId ?? null,
    feeDetails: input.feeDetails ?? [],
    refundFeeReturnedMinor,
    currenciesAligned,
    platformRevenueAfterFeeMinor:
      feeInChargeCurrency == null ? null : input.commissionMinor - feeInChargeCurrency,
    conversionRequired: !currenciesAligned && feeInChargeCurrency == null,
  };
}

export function sumFeesByCurrency(
  rows: Array<{ feeCurrency: string; stripeFeeMinor: number }>
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const row of rows) {
    const currency = normalizeCurrency(row.feeCurrency);
    if (!currency) continue;
    totals[currency] = (totals[currency] ?? 0) + row.stripeFeeMinor;
  }
  return totals;
}

export function convertFeeMinor(input: {
  feeMinor: number;
  feeCurrency: string;
  targetCurrency: string;
  exchangeRate: number | null;
}): number | null {
  const feeCurrency = normalizeCurrency(input.feeCurrency);
  const targetCurrency = normalizeCurrency(input.targetCurrency);
  if (!feeCurrency || !targetCurrency) return null;
  if (feeCurrency === targetCurrency) return input.feeMinor;
  if (input.exchangeRate == null || !Number.isFinite(input.exchangeRate) || input.exchangeRate <= 0) {
    return null;
  }
  // Stripe exchange_rate converts charge currency into settlement currency.
  // A fee already in settlement currency is converted back only with that recorded rate.
  return Math.round(input.feeMinor / input.exchangeRate);
}
