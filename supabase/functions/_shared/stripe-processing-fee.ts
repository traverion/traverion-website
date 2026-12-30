/** Edge copy of src/lib/stripe-processing-fee.ts. */

export type StripeFeeDetail = {
  amount: number;
  currency: string;
  description?: string | null;
  type?: string | null;
};

function normalizeCurrency(value: string): string {
  return value.trim().toLowerCase();
}

export function recordStripeProcessingFee(input: {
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
}) {
  const chargeCurrency = normalizeCurrency(input.chargeCurrency);
  const feeCurrency = normalizeCurrency(input.feeCurrency);
  if (!chargeCurrency || !feeCurrency) {
    throw new Error('charge_and_fee_currency_required');
  }
  const currenciesAligned = chargeCurrency === feeCurrency;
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
    refundFeeReturnedMinor: Math.max(0, Math.round(Number(input.refundFeeReturnedMinor ?? 0))),
    currenciesAligned,
    platformRevenueAfterFeeMinor:
      feeInChargeCurrency == null ? null : input.commissionMinor - feeInChargeCurrency,
    conversionRequired: !currenciesAligned && feeInChargeCurrency == null,
  };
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
  return Math.round(input.feeMinor / input.exchangeRate);
}
