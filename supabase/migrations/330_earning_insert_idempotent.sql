-- A repeated paid-earnings insert for the same booking must not reverse that
-- booking's own earning item. Reschedule still reverses a prior booking that
-- reused the same payment intent.

create or replace function public.supplier_earning_items_phase5_enrich()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_hold_hours integer;
  v_snap public.booking_commercial_snapshots%rowtype;
  v_pi text;
begin
  select * into v_booking from public.bookings where id = new.booking_id;
  if v_booking.id is null then
    return new;
  end if;

  -- Reschedule target reuses PI: reverse any prior active earning on a different booking.
  v_pi := nullif(trim(coalesce(v_booking.payment_intent_id, '')), '');
  if v_pi is not null then
    update public.supplier_earning_items e
      set status = 'reversed',
          amount_minor = 0,
          updated_at = now()
    where e.payment_intent_id = v_pi
      and e.booking_id is distinct from new.booking_id
      and e.id is distinct from new.id
      and e.status is distinct from 'reversed';
  end if;

  select value_int into v_hold_hours
  from public.commercial_runtime_config where key = 'payout_hold_hours';
  v_hold_hours := coalesce(v_hold_hours, 48);

  select * into v_snap from public.booking_commercial_snapshots where booking_id = new.booking_id;

  new.sold_at := coalesce(new.sold_at, v_booking.paid_at, new.created_at);
  new.payment_intent_id := coalesce(new.payment_intent_id, v_pi);
  new.service_completed_at := coalesce(
    new.service_completed_at,
    public.booking_service_completion_at(v_booking)
  );
  new.experience_at := coalesce(new.experience_at, new.service_completed_at);
  if new.service_completed_at is not null then
    new.eligible_at := new.service_completed_at + make_interval(hours => v_hold_hours);
  end if;
  if v_snap.booking_id is not null then
    new.gross_minor := coalesce(new.gross_minor, v_snap.remaining_gross_minor);
    new.commission_minor := coalesce(new.commission_minor, v_snap.remaining_commission_minor);
    new.commission_bps := coalesce(new.commission_bps, v_snap.commission_bps);
  end if;

  -- Never start as eligible if blocked or service not yet complete
  if public.booking_blocks_payout_eligibility(new.booking_id)
     or new.service_completed_at is null
     or new.service_completed_at > now()
     or new.eligible_at is null
     or new.eligible_at > now() then
    new.status := 'pending';
  end if;

  return new;
end;
$$;
