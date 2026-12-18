-- The open-finding unique index is partial, so it does not cover resolved rows.
-- Cascade deletes from bookings need an index on every finding for that booking.

create index if not exists booking_stripe_reconcile_findings_booking_id_idx
  on public.booking_stripe_reconcile_findings (booking_id);
