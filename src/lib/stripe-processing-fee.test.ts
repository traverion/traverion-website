import { describe, expect, it } from 'vitest';
import {
  convertFeeMinor,
  recordStripeProcessingFee,
  sumFeesByCurrency,
} from './stripe-processing-fee';

describe('Stripe processing fee currency attribution', () => {
  it('keeps an EUR fee against an EUR commission', () => {
    const row = recordStripeProcessingFee({
      chargeCurrency: 'EUR',
      chargeAmountMinor: 4500,
      commissionMinor: 675,
      feeMinor: 167,
      feeCurrency: 'eur',
      settlementAmountMinor: 4500,
      settlementNetMinor: 4333,
      exchangeRate: null,
    });
    expect(row.currenciesAligned).toBe(true);
    expect(row.platformRevenueAfterFeeMinor).toBe(508);
    expect(row.conversionRequired).toBe(false);
  });

  it('converts a EUR settlement fee with the recorded Stripe rate before subtracting from USD commission', () => {
    const row = recordStripeProcessingFee({
      chargeCurrency: 'usd',
      chargeAmountMinor: 10000,
      commissionMinor: 1300,
      feeMinor: 506,
      feeCurrency: 'eur',
      settlementAmountMinor: 9344,
      settlementNetMinor: 8838,
      exchangeRate: 0.934385,
      feeDetails: [
        { amount: 187, currency: 'eur', description: 'Stripe currency conversion fee' },
        { amount: 319, currency: 'eur', description: 'Stripe processing fees' },
      ],
    });
    expect(row.chargeCurrency).toBe('usd');
    expect(row.feeCurrency).toBe('eur');
    expect(row.stripeFeeMinor).toBe(506);
    expect(row.platformRevenueAfterFeeMinor).toBe(1300 - 542);
    expect(row.conversionRequired).toBe(false);
    expect(row.exchangeRate).toBe(0.934385);
  });

  it('leaves platform revenue unset when currencies differ and no exchange rate is recorded', () => {
    const row = recordStripeProcessingFee({
      chargeCurrency: 'usd',
      chargeAmountMinor: 10000,
      commissionMinor: 1300,
      feeMinor: 506,
      feeCurrency: 'eur',
    });
    expect(row.platformRevenueAfterFeeMinor).toBeNull();
    expect(row.conversionRequired).toBe(true);
  });

  it('records a non-returned processing fee after a full refund', () => {
    const row = recordStripeProcessingFee({
      chargeCurrency: 'usd',
      chargeAmountMinor: 10000,
      commissionMinor: 0,
      feeMinor: 506,
      feeCurrency: 'eur',
      refundFeeReturnedMinor: 0,
    });
    expect(row.refundFeeReturnedMinor).toBe(0);
    expect(row.stripeFeeMinor).toBe(506);
    expect(row.platformRevenueAfterFeeMinor).toBeNull();
    expect(row.conversionRequired).toBe(true);
  });

  it('records a same-currency fee after a partial refund without changing supplier terms', () => {
    const row = recordStripeProcessingFee({
      chargeCurrency: 'eur',
      chargeAmountMinor: 4500,
      commissionMinor: 675,
      feeMinor: 167,
      feeCurrency: 'eur',
      refundFeeReturnedMinor: 0,
    });
    expect(row.commissionMinor).toBe(675);
    expect(row.platformRevenueAfterFeeMinor).toBe(508);
  });

  it('aggregates fees only inside one settlement currency', () => {
    expect(
      sumFeesByCurrency([
        { feeCurrency: 'eur', stripeFeeMinor: 506 },
        { feeCurrency: 'eur', stripeFeeMinor: 167 },
        { feeCurrency: 'usd', stripeFeeMinor: 30 },
      ])
    ).toEqual({ eur: 673, usd: 30 });
  });

  it('records the live €0.50 booking fee from the balance transaction without changing supplier earnings', () => {
    const row = recordStripeProcessingFee({
      chargeCurrency: 'eur',
      chargeAmountMinor: 50,
      commissionMinor: 7,
      feeMinor: 26,
      feeCurrency: 'eur',
      settlementAmountMinor: 50,
      settlementNetMinor: 24,
      feeDetails: [{ amount: 26, currency: 'eur', description: 'Stripe processing fees', type: 'stripe_fee' }],
    });
    expect(row.stripeFeeMinor).toBe(26);
    expect(row.commissionMinor).toBe(7);
    expect(row.platformRevenueAfterFeeMinor).toBe(-19);
    expect(row.settlementNetMinor).toBe(24);
  });

  it('refuses to convert a fee without a recorded exchange rate', () => {
    expect(
      convertFeeMinor({
        feeMinor: 506,
        feeCurrency: 'eur',
        targetCurrency: 'usd',
        exchangeRate: null,
      })
    ).toBeNull();
    expect(
      convertFeeMinor({
        feeMinor: 506,
        feeCurrency: 'eur',
        targetCurrency: 'usd',
        exchangeRate: 0.934385,
      })
    ).toBe(542);
  });
});
