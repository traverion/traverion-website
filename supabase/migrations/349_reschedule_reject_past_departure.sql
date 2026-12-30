-- Supplier-cancel reschedule must land on a departure that has not started.
-- Inventory checks alone allowed a traveler to move onto an already-started slot.

create or replace function public.reschedule_supplier_cancelled_booking(
  p_booking_id uuid,
  p_new_date date,
  p_new_start_time text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.bookings%rowtype;
  v_new_id uuid;
  v_hm text;
  v_start time;
  v_option text;
  v_snap jsonb;
  v_official_start timestamptz;
  v_claimed uuid;
  v_old_day date;
  v_old_hm text;
  v_tz text;
  v_new_start timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;
  if p_new_date is null then
    return jsonb_build_object('ok', false, 'error', 'Choose a new date.');
  end if;

  v_hm := nullif(trim(coalesce(p_new_start_time, '')), '');
  if v_hm is null or v_hm !~ '^\d{1,2}:\d{2}' then
    return jsonb_build_object('ok', false, 'error', 'Choose a departure time.');
  end if;
  begin
    v_hm := lpad(split_part(v_hm, ':', 1), 2, '0') || ':' || substring(split_part(v_hm, ':', 2) from 1 for 2);
    v_start := v_hm::time;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'Choose a valid departure time.');
  end;

  select * into v_old from public.bookings where id = p_booking_id for update;
  if v_old.id is null then
    return jsonb_build_object('ok', false, 'error', 'This booking is not available.');
  end if;

  if not public.booking_traveler_owns(v_old.guest_user_id, v_old.guest_email) then
    return jsonb_build_object('ok', false, 'error', 'Only the traveler on this booking can reschedule.');
  end if;

  if public.booking_is_stay_night(v_old) then
    return jsonb_build_object(
      'ok', false,
      'error', 'Stay reschedule is not available here. Choose a full refund, or contact Traverion Support.',
      'stay_reschedule_unsupported', true
    );
  end if;

  if lower(trim(coalesce(v_old.status, ''))) <> 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'This booking is not cancelled.');
  end if;
  if lower(trim(coalesce(v_old.cancellation_origin, ''))) is distinct from 'supplier' then
    return jsonb_build_object('ok', false, 'error', 'This cancellation is not awaiting a customer choice.');
  end if;
  if lower(trim(coalesce(v_old.cancellation_resolution, ''))) is distinct from 'pending_customer_choice' then
    return jsonb_build_object(
      'ok', false,
      'error', 'already_resolved',
      'cancellation_resolution', v_old.cancellation_resolution,
      'skipped', true
    );
  end if;
  if lower(trim(coalesce(v_old.payment_status, ''))) = 'refunded' then
    return jsonb_build_object('ok', false, 'error', 'This booking is already refunded.');
  end if;
  if lower(trim(coalesce(v_old.payment_status, ''))) not in ('paid', 'complete', 'succeeded') then
    return jsonb_build_object('ok', false, 'error', 'Only paid bookings can be rescheduled.');
  end if;

  v_official_start := public.booking_official_start_at(v_old);
  -- Deadline race: once official start is reached, scheduler wins → refund only.
  if v_official_start is null or v_official_start <= now() then
    return jsonb_build_object(
      'ok', false,
      'error', 'The choice deadline has passed. Your full refund will begin automatically.',
      'deadline_passed', true
    );
  end if;

  v_old_day := v_old.booking_date;
  v_old_hm := nullif(trim(coalesce(v_old.purchase_snapshot->>'cancelReferenceStartHm', '')), '');
  if v_old_hm is null then
    v_old_hm := nullif(trim(coalesce(v_old.purchase_snapshot->>'startTimeHm', '')), '');
  end if;
  if v_old_hm is null and v_old.start_time is not null then
    v_old_hm := to_char(v_old.start_time, 'HH24:MI');
  end if;
  if v_old_day is not null and v_old_day = p_new_date and coalesce(v_old_hm, '') = v_hm then
    return jsonb_build_object('ok', false, 'error', 'Choose a different departure than the cancelled one.');
  end if;

  v_tz := nullif(trim(coalesce(v_old.purchase_snapshot->>'departureTimezone', '')), '');
  if v_tz is null or v_tz = '' then
    v_tz := 'Europe/Helsinki';
  end if;
  begin
    v_new_start := ((p_new_date::timestamp + v_start) at time zone v_tz);
  exception when others then
    v_new_start := ((p_new_date::timestamp + v_start) at time zone 'Europe/Helsinki');
  end;
  if v_new_start is null or v_new_start <= now() then
    return jsonb_build_object(
      'ok', false,
      'error', 'This departure has already started. Choose a later date or time.',
      'past_start', true
    );
  end if;

  v_option := nullif(trim(coalesce(v_old.booking_option_id, '')), '');
  if v_option is null then
    v_option := nullif(trim(coalesce(v_old.purchase_snapshot->>'optionId', '')), '');
  end if;

  -- Assert real inventory/capacity before claiming resolution (still pending).
  begin
    perform public.assert_checkout_inventory(
      v_old.listing_id,
      p_new_date,
      greatest(coalesce(v_old.guests, 1), 1),
      null,
      v_old.id,
      v_start,
      v_option
    );
  exception when others then
    return jsonb_build_object(
      'ok', false,
      'error', SQLERRM,
      'inventory_unavailable', true
    );
  end;

  -- Claim resolution BEFORE insert so concurrent refund/reschedule cannot both win.
  update public.bookings
    set cancellation_resolution = 'reschedule'
    where id = p_booking_id
      and lower(trim(coalesce(cancellation_resolution, ''))) = 'pending_customer_choice'
      and lower(trim(coalesce(status, ''))) = 'cancelled'
  returning id into v_claimed;

  if v_claimed is null then
    select cancellation_resolution into v_old.cancellation_resolution
    from public.bookings where id = p_booking_id;
    return jsonb_build_object(
      'ok', false,
      'error', 'already_resolved',
      'cancellation_resolution', v_old.cancellation_resolution,
      'skipped', true
    );
  end if;

  -- Re-assert after claim (departure may have sold out between assert and claim).
  begin
    perform public.assert_checkout_inventory(
      v_old.listing_id,
      p_new_date,
      greatest(coalesce(v_old.guests, 1), 1),
      null,
      v_old.id,
      v_start,
      v_option
    );
  exception when others then
    -- Roll claim back to pending so customer can refund or pick another date.
    update public.bookings
      set cancellation_resolution = 'pending_customer_choice'
      where id = p_booking_id
        and cancellation_resolution = 'reschedule';
    return jsonb_build_object(
      'ok', false,
      'error', SQLERRM,
      'inventory_unavailable', true
    );
  end;

  v_snap := coalesce(v_old.purchase_snapshot, '{}'::jsonb);
  v_snap := v_snap || jsonb_build_object(
    'startTimeHm', v_hm,
    'cancelReferenceStartHm', v_hm,
    'bookingDate', p_new_date::text,
    'rescheduledAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'rescheduledFromBookingId', v_old.id::text
  );

  insert into public.bookings (
    listing_id,
    guest_email,
    guest_name,
    guests,
    booking_date,
    status,
    special_requests,
    start_time,
    guest_user_id,
    payment_status,
    payment_provider,
    payment_intent_id,
    checkout_session_id,
    total_amount,
    amount_paid,
    currency,
    paid_at,
    booking_option_id,
    guest_breakdown,
    purchase_snapshot,
    rescheduled_from_booking_id
  ) values (
    v_old.listing_id,
    v_old.guest_email,
    v_old.guest_name,
    v_old.guests,
    p_new_date,
    'confirmed',
    v_old.special_requests,
    v_start,
    v_old.guest_user_id,
    'paid',
    coalesce(v_old.payment_provider, 'stripe'),
    v_old.payment_intent_id,
    null,
    v_old.total_amount,
    v_old.amount_paid,
    v_old.currency,
    coalesce(v_old.paid_at, now()),
    v_option,
    v_old.guest_breakdown,
    v_snap,
    v_old.id
  )
  returning id into v_new_id;

  update public.bookings
    set rescheduled_to_booking_id = v_new_id
    where id = v_old.id;

  insert into public.booking_messages (booking_id, sender_role, sender_user_id, body)
  values (
    v_old.id,
    'system',
    v_uid,
    'You rescheduled this cancelled departure. No refund will be issued for this cancellation. See your new confirmed booking in Trips.'
  );

  insert into public.booking_messages (booking_id, sender_role, sender_user_id, body)
  values (
    v_new_id,
    'system',
    v_uid,
    'Booking confirmed after operator cancellation reschedule. Payment from the original booking was preserved — you were not charged again.'
  );

  return jsonb_build_object(
    'ok', true,
    'old_booking_id', v_old.id,
    'new_booking_id', v_new_id,
    'booking_date', p_new_date,
    'start_time', v_hm,
    'cancellation_resolution', 'reschedule'
  );
exception
  when others then
    -- Best-effort unlock if insert failed after claim.
    update public.bookings
      set cancellation_resolution = 'pending_customer_choice'
      where id = p_booking_id
        and cancellation_resolution = 'reschedule'
        and rescheduled_to_booking_id is null;
    return jsonb_build_object('ok', false, 'error', SQLERRM);
end;
$$;

revoke all on function public.reschedule_supplier_cancelled_booking(uuid, date, text) from public;
revoke all on function public.reschedule_supplier_cancelled_booking(uuid, date, text) from anon;
grant execute on function public.reschedule_supplier_cancelled_booking(uuid, date, text) to authenticated;

comment on function public.reschedule_supplier_cancelled_booking(uuid, date, text) is
  'Phase 3: Tours only. Atomically claim pending_customer_choice → reschedule, reject a started departure, assert inventory, insert paid lineage booking without recharging.';
