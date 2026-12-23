-- Store Stripe processing fees in the settlement currency of the balance transaction.
-- Keep the customer charge currency separately. Do not subtract a fee from commission
-- when those currencies differ. Historical fee amounts stay on the same row.

alter table public.booking_stripe_processing_fees
  add column if not exists charge_currency text,
  add column if not exists fee_currency text,
  add column if not exists charge_amount_minor integer,
  add column if not exists settlement_amount_minor integer,
  add column if not exists settlement_net_minor integer,
  add column if not exists exchange_rate numeric,
  add column if not exists balance_transaction_id text,
  add column if not exists fee_details jsonb,
  add column if not exists refund_fee_returned_minor integer not null default 0,
  add column if not exists currencies_aligned boolean,
  add column if not exists conversion_required boolean,
  add column if not exists legacy_currency text,
  add column if not exists legacy_stripe_fee_minor integer,
  add column if not exists legacy_commission_minor integer,
  add column if not exists legacy_platform_revenue_after_fee_minor integer;

alter table public.booking_stripe_processing_fees
  alter column platform_revenue_after_fee_minor drop not null;

update public.booking_stripe_processing_fees
set
  legacy_currency = coalesce(legacy_currency, currency),
  legacy_stripe_fee_minor = coalesce(legacy_stripe_fee_minor, stripe_fee_minor),
  legacy_commission_minor = coalesce(legacy_commission_minor, commission_minor),
  legacy_platform_revenue_after_fee_minor = coalesce(legacy_platform_revenue_after_fee_minor, platform_revenue_after_fee_minor),
  charge_currency = coalesce(charge_currency, currency)
where legacy_stripe_fee_minor is null
   or charge_currency is null;

comment on column public.booking_stripe_processing_fees.currency is
  'Customer charge currency. Not the settlement currency of the Stripe fee.';
comment on column public.booking_stripe_processing_fees.fee_currency is
  'Settlement currency of stripe_fee_minor, taken from the Stripe balance transaction.';
comment on column public.booking_stripe_processing_fees.platform_revenue_after_fee_minor is
  'Commission minus fee only when charge currency equals fee currency. Null when conversion is required.';
comment on column public.booking_stripe_processing_fees.legacy_stripe_fee_minor is
  'Fee amount recorded before settlement-currency attribution. Kept as historical evidence.';
comment on table public.booking_stripe_processing_fees is
  'Stripe processing fee absorbed by Traverion. Supplier earnings and commission are not reduced by this row. Fees in different settlement currencies are not summed.';
