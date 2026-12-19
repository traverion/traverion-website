-- Record the Stripe processing fee beside the booking ledger.
-- Commission, supplier earnings, and platform_minor stay the existing split.
-- Platform revenue after the fee is commission minus the recorded fee.
-- Staging certification only until a separate production authorization.

create table if not exists public.booking_stripe_processing_fees (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  currency text not null,
  stripe_fee_minor integer not null check (stripe_fee_minor >= 0),
  commission_minor integer not null check (commission_minor >= 0),
  platform_revenue_after_fee_minor integer not null,
  recorded_at timestamptz not null default now()
);

comment on table public.booking_stripe_processing_fees is
  'Stripe processing fee absorbed by Traverion. Supplier earnings and the 15 percent commission are not reduced by this row.';

alter table public.booking_stripe_processing_fees enable row level security;
revoke all on table public.booking_stripe_processing_fees from public, anon, authenticated;
grant select, insert, update, delete on table public.booking_stripe_processing_fees to service_role;
