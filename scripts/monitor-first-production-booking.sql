-- Read-only monitor for the first genuine production booking.
-- Does not insert, refund, prepare, or transfer.
-- traveler_checkout_mode is absent until migration 342 is deployed.
select jsonb_build_object(
  'latest_migration', (select version from supabase_migrations.schema_migrations order by version desc limit 1),
  'checkout_mode', (
    select value_int from public.commercial_runtime_config where key = 'traveler_checkout_mode'
  ),
  'gates', (
    select coalesce(jsonb_object_agg(key, value_int), '{}'::jsonb)
    from public.commercial_runtime_config
    where key in (
      'payout_execution_enabled',
      'stripe_connect_transfers_enabled',
      'payout_auto_prepare_enabled',
      'payout_pilot_prepare_enabled',
      'payout_hold_hours'
    )
  ),
  'published_listings', (select count(*) from public.listings where status = 'published'),
  'booking_total', (select count(*) from public.bookings),
  'paid_bookings', (
    select count(*) from public.bookings
    where lower(coalesce(payment_status, '')) in ('paid', 'complete', 'succeeded')
  ),
  'fee_rows', (select count(*) from public.booking_stripe_processing_fees),
  'earning_rows', (select count(*) from public.supplier_earning_items),
  'email_rows', (select count(*) from public.transactional_email_log),
  'latest_booking', (
    select jsonb_build_object(
      'id', b.id,
      'status', b.status,
      'payment_status', b.payment_status,
      'amount_paid', b.amount_paid,
      'currency', b.currency,
      'has_payment_intent', b.payment_intent_id is not null,
      'guests', b.guests,
      'snapshot_gross_minor', s.gross_minor,
      'snapshot_commission_minor', s.commission_minor,
      'earning_minor', e.amount_minor,
      'earning_status', e.status,
      'fee_minor', f.stripe_fee_minor,
      'fee_currency', f.currency,
      'emails_sent', (
        select count(*) from public.transactional_email_log m
        where m.entity_id = b.id::text and m.status = 'sent'
      )
    )
    from public.bookings b
    left join public.booking_commercial_snapshots s on s.booking_id = b.id
    left join public.supplier_earning_items e on e.booking_id = b.id
    left join public.booking_stripe_processing_fees f on f.booking_id = b.id
    order by b.created_at desc nulls last
    limit 1
  )
) as first_booking_monitor;
