-- Close emptied departures in the same transaction as a supplier cancellation.
-- Individual booking cancels leave p_close_full_departures false and only release seats.
-- Entire-departure and period cancels pass true. The server closes a slot, stay night,
-- or rental interval only when no occupying booking remains.
-- Checkout already takes the same advisory locks, so a new booking cannot slip in
-- between the cancel and the close, including while refunds are still processing.
-- Refund choice, Stripe refunds, and the €20 / €0 fee rules stay in
-- request_supplier_cancellation.

create or replace function public.listing_inventory_family(p_listing_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select lower(trim(coalesce(l.listing_extras->>'inventoryFamily', 'tour')))
  from public.listings l
  where l.id = p_listing_id;
$$;

create or replace function public.tour_slot_occupying_count(
  p_listing_id uuid,
  p_date date,
  p_start_hm text
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.bookings b
  where b.listing_id = p_listing_id
    and b.booking_date = p_date
    and public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time)
      = public.normalize_tour_start_time_hm(p_start_hm)
    and public.booking_occupies_inventory(
      b.status,
      b.payment_status,
      b.hold_expires_at,
      b.created_at
    );
$$;

create or replace function public.stay_night_occupying_count(
  p_listing_id uuid,
  p_night date
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.bookings b
  where b.listing_id = p_listing_id
    and b.booking_date is not null
    and b.booking_date <= p_night
    and coalesce(b.check_out, b.booking_date + 1) > p_night
    and public.booking_occupies_inventory(
      b.status,
      b.payment_status,
      b.hold_expires_at,
      b.created_at
    );
$$;

create or replace function public.close_tour_departure_slot(
  p_listing_id uuid,
  p_date date,
  p_start_hm text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hm text := public.normalize_tour_start_time_hm(p_start_hm);
  v_extras jsonb;
  v_overrides jsonb;
  v_kept jsonb := '[]'::jsonb;
  v_cutoff jsonb;
  v_entry jsonb;
  v_elem jsonb;
begin
  if p_listing_id is null or p_date is null or v_hm is null then
    raise exception 'A departure close needs a listing, date, and start time.';
  end if;
  if not public.is_listing_supplier_bookings_editor(p_listing_id) then
    raise exception 'You can only close departures for your own listings.';
  end if;

  select coalesce(l.listing_extras, '{}'::jsonb)
    into v_extras
  from public.listings l
  where l.id = p_listing_id
  for update;

  if not found then
    raise exception 'Listing is required.';
  end if;

  v_overrides := coalesce(v_extras->'slotOverrides', '[]'::jsonb);
  if jsonb_typeof(v_overrides) <> 'array' then
    v_overrides := '[]'::jsonb;
  end if;

  for v_elem in
    select elem.value
    from jsonb_array_elements(v_overrides) as elem
  loop
    if left(coalesce(v_elem->>'date', ''), 10) = p_date::text
       and public.normalize_tour_start_time_hm(v_elem->>'startTimeHm') = v_hm then
      v_cutoff := v_elem->'cutoffHours';
    else
      v_kept := v_kept || jsonb_build_array(v_elem);
    end if;
  end loop;

  v_entry := jsonb_build_object(
    'date', p_date::text,
    'startTimeHm', v_hm,
    'capacity', 0
  );
  if v_cutoff is not null and jsonb_typeof(v_cutoff) = 'number' then
    v_entry := v_entry || jsonb_build_object('cutoffHours', v_cutoff);
  end if;

  update public.listings
    set listing_extras = jsonb_set(
      v_extras,
      '{slotOverrides}',
      v_kept || jsonb_build_array(v_entry),
      true
    )
  where id = p_listing_id;
end;
$$;

create or replace function public.close_stay_night(
  p_listing_id uuid,
  p_night date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_listing_id is null or p_night is null then
    raise exception 'A stay close needs a listing and a night.';
  end if;
  if not public.is_listing_supplier_bookings_editor(p_listing_id) then
    raise exception 'You can only close nights for your own listings.';
  end if;

  insert into public.listing_availability (
    listing_id,
    available_date,
    capacity,
    booked
  ) values (
    p_listing_id,
    p_night,
    0,
    0
  )
  on conflict (listing_id, available_date) do update
    set capacity = 0,
        booked = 0,
        updated_at = now();
end;
$$;

create or replace function public.close_rental_interval(
  p_listing_id uuid,
  p_variant_id text,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_listing_id is null or p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'A rental close needs a listing and a valid interval.';
  end if;
  if not public.is_listing_supplier_bookings_editor(p_listing_id) then
    raise exception 'You can only close rental periods for your own listings.';
  end if;

  if exists (
    select 1
    from public.rental_availability_blocks b
    where b.listing_id = p_listing_id
      and b.variant_id is not distinct from nullif(trim(coalesce(p_variant_id, '')), '')
      and b.starts_at = p_starts_at
      and b.ends_at = p_ends_at
  ) then
    return;
  end if;

  insert into public.rental_availability_blocks (
    listing_id,
    variant_id,
    starts_at,
    ends_at,
    note,
    created_by
  ) values (
    p_listing_id,
    nullif(trim(coalesce(p_variant_id, '')), ''),
    p_starts_at,
    p_ends_at,
    'Closed after supplier cancellation',
    auth.uid()
  );
end;
$$;

create or replace function public.lock_supplier_cancellation_inventory(p_booking_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_listing_id uuid;
begin
  for v_key in
    select distinct lock_key
    from (
      select 'tour|' || b.listing_id::text || '|' || b.booking_date::text as lock_key
      from public.bookings b
      where b.id = any (p_booking_ids)
        and b.booking_date is not null
        and public.listing_inventory_family(b.listing_id) = 'tour'
        and public.is_listing_supplier_bookings_editor(b.listing_id)
      union
      select 'tour|' || b.listing_id::text || '|' || b.booking_date::text || '|'
        || public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time)
      from public.bookings b
      where b.id = any (p_booking_ids)
        and b.booking_date is not null
        and public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time) is not null
        and public.listing_inventory_family(b.listing_id) = 'tour'
        and public.is_listing_supplier_bookings_editor(b.listing_id)
      union
      select 'stay|' || b.listing_id::text
      from public.bookings b
      where b.id = any (p_booking_ids)
        and public.listing_inventory_family(b.listing_id) = 'stay'
        and public.is_listing_supplier_bookings_editor(b.listing_id)
      union
      select 'stay|' || b.listing_id::text || '|' || coalesce(nullif(trim(b.booking_option_id), ''), '')
      from public.bookings b
      where b.id = any (p_booking_ids)
        and public.listing_inventory_family(b.listing_id) = 'stay'
        and public.is_listing_supplier_bookings_editor(b.listing_id)
      union
      select 'rental|' || b.listing_id::text || '|' || coalesce(nullif(trim(b.booking_option_id), ''), '')
      from public.bookings b
      where b.id = any (p_booking_ids)
        and public.listing_inventory_family(b.listing_id) = 'rental'
        and public.is_listing_supplier_bookings_editor(b.listing_id)
    ) keys
    where lock_key is not null
    order by lock_key
  loop
    perform pg_advisory_xact_lock(hashtext(v_key)::bigint);
  end loop;

  for v_listing_id in
    select distinct b.listing_id
    from public.bookings b
    where b.id = any (p_booking_ids)
      and public.is_listing_supplier_bookings_editor(b.listing_id)
    order by b.listing_id
  loop
    perform 1 from public.listings l where l.id = v_listing_id for update;
  end loop;
end;
$$;

create or replace function public.close_fully_cancelled_supplier_inventory(p_booking_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tour jsonb := '[]'::jsonb;
  v_stay jsonb := '[]'::jsonb;
  v_rental jsonb := '[]'::jsonb;
  v_row record;
  v_night date;
  v_check_out date;
  v_starts timestamptz;
  v_ends timestamptz;
  v_remaining integer;
begin
  for v_row in
    select distinct
      b.listing_id,
      b.booking_date,
      public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time) as start_hm
    from public.bookings b
    where b.id = any (p_booking_ids)
      and b.booking_date is not null
      and public.listing_inventory_family(b.listing_id) = 'tour'
      and public.is_listing_supplier_bookings_editor(b.listing_id)
    order by b.listing_id, b.booking_date, start_hm
  loop
    if v_row.start_hm is null then
      continue;
    end if;
    if public.tour_slot_occupying_count(v_row.listing_id, v_row.booking_date, v_row.start_hm) = 0 then
      perform public.close_tour_departure_slot(v_row.listing_id, v_row.booking_date, v_row.start_hm);
      v_tour := v_tour || jsonb_build_array(jsonb_build_object(
        'listing_id', v_row.listing_id,
        'date', v_row.booking_date,
        'start_hm', v_row.start_hm
      ));
    end if;
  end loop;

  for v_row in
    select distinct b.listing_id, b.booking_date, b.check_out
    from public.bookings b
    where b.id = any (p_booking_ids)
      and b.booking_date is not null
      and public.listing_inventory_family(b.listing_id) = 'stay'
      and public.is_listing_supplier_bookings_editor(b.listing_id)
  loop
    v_check_out := coalesce(v_row.check_out, v_row.booking_date + 1);
    v_night := v_row.booking_date;
    while v_night < v_check_out loop
      if public.stay_night_occupying_count(v_row.listing_id, v_night) = 0
         and not exists (
           select 1
           from jsonb_array_elements(v_stay) as closed_night
           where closed_night.value->>'listing_id' = v_row.listing_id::text
             and closed_night.value->>'date' = v_night::text
         ) then
        perform public.close_stay_night(v_row.listing_id, v_night);
        v_stay := v_stay || jsonb_build_array(jsonb_build_object(
          'listing_id', v_row.listing_id,
          'date', v_night
        ));
      end if;
      v_night := v_night + 1;
    end loop;
  end loop;

  for v_row in
    select distinct
      b.listing_id,
      nullif(trim(coalesce(b.booking_option_id, '')), '') as variant_id,
      nullif(trim(coalesce(b.purchase_snapshot->>'pickupAt', '')), '') as pickup_at,
      nullif(trim(coalesce(b.purchase_snapshot->>'returnAt', '')), '') as return_at
    from public.bookings b
    where b.id = any (p_booking_ids)
      and public.listing_inventory_family(b.listing_id) = 'rental'
      and public.is_listing_supplier_bookings_editor(b.listing_id)
  loop
    begin
      v_starts := v_row.pickup_at::timestamptz;
      v_ends := v_row.return_at::timestamptz;
    exception
      when others then
        continue;
    end;
    if v_starts is null or v_ends is null or v_ends <= v_starts then
      continue;
    end if;

    begin
      select count(*)::integer
        into v_remaining
      from public.bookings other
      where other.listing_id = v_row.listing_id
        and public.booking_occupies_inventory(
          other.status,
          other.payment_status,
          other.hold_expires_at,
          other.created_at
        )
        and (
          v_row.variant_id is null
          or nullif(trim(coalesce(other.booking_option_id, '')), '') is not distinct from v_row.variant_id
        )
        and nullif(trim(coalesce(other.purchase_snapshot->>'pickupAt', '')), '') is not null
        and nullif(trim(coalesce(other.purchase_snapshot->>'returnAt', '')), '') is not null
        and (other.purchase_snapshot->>'pickupAt')::timestamptz < v_ends
        and (other.purchase_snapshot->>'returnAt')::timestamptz > v_starts;
    exception
      when others then
        continue;
    end;

    if coalesce(v_remaining, 0) = 0 then
      perform public.close_rental_interval(
        v_row.listing_id,
        v_row.variant_id,
        v_starts,
        v_ends
      );
      v_rental := v_rental || jsonb_build_array(jsonb_build_object(
        'listing_id', v_row.listing_id,
        'variant_id', v_row.variant_id,
        'starts_at', v_starts,
        'ends_at', v_ends
      ));
    end if;
  end loop;

  return jsonb_build_object(
    'tour_slots', v_tour,
    'stay_nights', v_stay,
    'rental_blocks', v_rental
  );
end;
$$;

-- Create the seven-argument function first so old six-argument named calls keep
-- working through the default p_close_full_departures = false. Then drop the
-- six-argument overload; leaving both makes PostgREST unable to choose.
create or replace function public.request_supplier_cancellation_batch(
  p_booking_ids uuid[],
  p_reason_code text,
  p_reason_text text,
  p_evidence_note text,
  p_idempotency_key text,
  p_policy_snapshot jsonb default '{}'::jsonb,
  p_close_full_departures boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_key text := left(trim(coalesce(p_idempotency_key, '')), 80);
  v_code text := upper(trim(coalesce(p_reason_code, '')));
  v_text text := left(trim(coalesce(p_reason_text, '')), 2000);
  v_evidence text := left(trim(coalesce(p_evidence_note, '')), 2000);
  v_ids uuid[];
  v_existing_ids uuid[];
  v_existing_results jsonb;
  v_batch_id uuid;
  v_booking_id uuid;
  v_one jsonb;
  v_results jsonb := '[]'::jsonb;
  v_prior jsonb;
  v_succeeded integer := 0;
  v_failed integer := 0;
  v_row_ok boolean;
  v_snap jsonb := coalesce(p_policy_snapshot, '{}'::jsonb);
  v_close boolean := coalesce(p_close_full_departures, false);
  v_closed jsonb := jsonb_build_object(
    'tour_slots', '[]'::jsonb,
    'stay_nights', '[]'::jsonb,
    'rental_blocks', '[]'::jsonb
  );
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;
  if char_length(v_key) < 8 then
    return jsonb_build_object('ok', false, 'error', 'This cancellation needs a confirmation key.');
  end if;
  if v_code <> all (array[
    'FORCE_MAJEURE',
    'UNSAFE_WEATHER',
    'GOVERNMENT_RESTRICTION',
    'SUPPLIER_STAFF_UNAVAILABLE',
    'VEHICLE_OR_EQUIPMENT_FAILURE',
    'OVERBOOKING',
    'MINIMUM_PARTICIPATION_NOT_MET',
    'OPERATIONAL_ERROR',
    'TRAVELER_REQUESTED_DIRECTLY',
    'OTHER'
  ]) then
    return jsonb_build_object('ok', false, 'error', 'Choose a cancellation reason.');
  end if;
  if char_length(v_text) < 12 then
    return jsonb_build_object('ok', false, 'error', 'Explain what happened (at least a short sentence).');
  end if;
  if v_code in ('FORCE_MAJEURE', 'UNSAFE_WEATHER', 'GOVERNMENT_RESTRICTION')
     and char_length(v_text) < 24 then
    return jsonb_build_object('ok', false, 'error', 'Force majeure needs a clear explanation of why the trip cannot run.');
  end if;

  select coalesce(array_agg(id order by id), '{}'::uuid[])
    into v_ids
  from (
    select distinct b.id
    from unnest(coalesce(p_booking_ids, '{}'::uuid[])) as b(id)
    where b.id is not null
  ) s;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Select at least one booking.');
  end if;
  if array_length(v_ids, 1) > 40 then
    return jsonb_build_object('ok', false, 'error', 'Cancel at most 40 bookings at a time.');
  end if;

  insert into public.supplier_cancellation_batches (
    actor_user_id,
    idempotency_key,
    booking_ids,
    reason_code,
    reason_text,
    evidence_note,
    results
  ) values (
    v_uid,
    v_key,
    v_ids,
    v_code,
    v_text,
    nullif(v_evidence, ''),
    null
  )
  on conflict (actor_user_id, idempotency_key) do nothing
  returning id into v_batch_id;

  if v_batch_id is null then
    select booking_ids, results
      into v_existing_ids, v_existing_results
    from public.supplier_cancellation_batches
    where actor_user_id = v_uid
      and idempotency_key = v_key;

    if v_existing_ids is distinct from v_ids then
      return jsonb_build_object(
        'ok', false,
        'error', 'This confirmation was already used for a different selection.'
      );
    end if;
    v_prior := coalesce(v_existing_results, '[]'::jsonb);
  else
    v_prior := '[]'::jsonb;
  end if;

  if v_close then
    perform public.lock_supplier_cancellation_inventory(v_ids);
  end if;

  foreach v_booking_id in array v_ids loop
    v_one := null;
    select elem.value
      into v_one
    from jsonb_array_elements(coalesce(v_prior, '[]'::jsonb)) as elem
    where elem.value->>'booking_id' = v_booking_id::text
      and coalesce((elem.value->>'ok')::boolean, false) = true
      and nullif(trim(coalesce(elem.value->>'error', '')), '') is null
    limit 1;

    if v_one is not null then
      v_one := v_one || jsonb_build_object('replayed', true);
    else
      begin
        v_one := public.request_supplier_cancellation(
          v_booking_id,
          v_code,
          v_text,
          nullif(v_evidence, ''),
          v_snap,
          0,
          'EUR'
        );
        v_one := coalesce(v_one, jsonb_build_object('ok', false, 'error', 'This booking could not be cancelled.'))
          || jsonb_build_object('booking_id', v_booking_id, 'replayed', false);
      exception
        when others then
          v_one := jsonb_build_object(
            'booking_id', v_booking_id,
            'ok', false,
            'replayed', false,
            'error', 'This booking could not be cancelled.'
          );
      end;
    end if;

    v_row_ok := coalesce((v_one->>'ok')::boolean, false)
      and nullif(trim(coalesce(v_one->>'error', '')), '') is null;
    if not v_row_ok then
      v_one := v_one || jsonb_build_object('ok', false);
      v_failed := v_failed + 1;
    else
      v_succeeded := v_succeeded + 1;
    end if;
    v_results := v_results || jsonb_build_array(v_one);
  end loop;

  if v_close and v_succeeded > 0 then
    v_closed := public.close_fully_cancelled_supplier_inventory(v_ids);
  end if;

  update public.supplier_cancellation_batches
    set results = v_results
    where actor_user_id = v_uid
      and idempotency_key = v_key;

  return jsonb_build_object(
    'ok', v_succeeded > 0,
    'outcome', case
      when v_succeeded > 0 and v_failed = 0 then 'success'
      when v_succeeded > 0 and v_failed > 0 then 'partial'
      else 'failure'
    end,
    'partial', v_succeeded > 0 and v_failed > 0,
    'succeeded', v_succeeded,
    'failed', v_failed,
    'booking_count', array_length(v_ids, 1),
    'close_full_departures', v_close,
    'closed', v_closed,
    'error', case
      when v_succeeded = 0 then 'No booking in this selection was cancelled.'
      else null
    end,
    'results', v_results
  );
end;
$$;

revoke all on function public.listing_inventory_family(uuid) from public, anon, authenticated;
revoke all on function public.tour_slot_occupying_count(uuid, date, text) from public, anon, authenticated;
revoke all on function public.stay_night_occupying_count(uuid, date) from public, anon, authenticated;
revoke all on function public.close_tour_departure_slot(uuid, date, text) from public, anon, authenticated;
revoke all on function public.close_stay_night(uuid, date) from public, anon, authenticated;
revoke all on function public.close_rental_interval(uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.lock_supplier_cancellation_inventory(uuid[]) from public, anon, authenticated;
revoke all on function public.close_fully_cancelled_supplier_inventory(uuid[]) from public, anon, authenticated;

revoke all on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb, boolean) from public;
revoke all on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb, boolean) from anon;
grant execute on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb, boolean) to authenticated;

comment on function public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb, boolean) is
  'Cancels an explicit booking-id snapshot. When p_close_full_departures is true, emptied departures, stay nights, and rental intervals are closed in the same transaction under the checkout advisory locks. Individual cancels leave the flag false and only release seats. Old clients that omit p_close_full_departures keep working because the argument defaults to false. Fees and refunds stay in request_supplier_cancellation.';

drop function if exists public.request_supplier_cancellation_batch(uuid[], text, text, text, text, jsonb);

notify pgrst, 'reload schema';

-- Closing a departure writes slotOverrides on listing_extras. The occupied-slot
-- guard must keep weekdayStartTimes, otherwise a neighboring occupied departure
-- on the same option blocks the close.
create or replace function public.listings_reject_abandoned_occupied_slots()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opt_id text;
  v_slot text;
  v_sold integer;
  v_date date;
  v_weekday integer;
  v_covered boolean;
begin
  if new.listing_extras is not distinct from old.listing_extras then
    return new;
  end if;

  if coalesce(new.listing_extras->>'inventoryFamily', '') = 'stay' then
    return new;
  end if;

  for v_opt_id, v_slot, v_sold, v_date in
    select
      nullif(trim(coalesce(b.booking_option_id::text, '')), ''),
      public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time),
      coalesce(sum(b.guests), 0)::integer,
      b.booking_date
    from public.bookings b
    where b.listing_id = new.id
      and public.booking_occupies_inventory(
        b.status,
        b.payment_status,
        b.hold_expires_at,
        b.created_at
      )
      and nullif(trim(coalesce(b.booking_option_id::text, '')), '') is not null
      and public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time) is not null
    group by 1, 2, 4
  loop
    if v_opt_id is null or v_slot is null or v_sold < 1 then
      continue;
    end if;

    if not exists (
      select 1
      from jsonb_array_elements(coalesce(new.listing_extras->'bookingOptions', '[]'::jsonb)) opt
      where opt->>'id' = v_opt_id
    ) then
      raise exception
        'Cannot remove a booking option while % guest(s) still occupy purchased seats on it.',
        v_sold;
    end if;

    v_weekday := case
      when v_date is null then null
      else (extract(isodow from v_date)::int) - 1
    end;

    select exists (
      select 1
      from jsonb_array_elements(coalesce(new.listing_extras->'bookingOptions', '[]'::jsonb)) opt
      cross join lateral jsonb_array_elements(coalesce(opt->'schedules', '[]'::jsonb)) sch
      where opt->>'id' = v_opt_id
        and (sch->>'status') is distinct from 'draft'
        and (
          (v_weekday is not null and public.schedule_offers_departure_hm(sch, v_weekday, v_slot, opt->>'startMode'))
          or public.normalize_tour_start_time_hm(sch->>'startTime') = v_slot
        )
    )
    into v_covered;

    if not coalesce(v_covered, false) then
      select exists (
        select 1
        from jsonb_array_elements(coalesce(new.listing_extras->'bookingOptions', '[]'::jsonb)) opt
        where opt->>'id' = v_opt_id
          and (
            opt->'schedules' is null
            or jsonb_typeof(opt->'schedules') <> 'array'
            or jsonb_array_length(coalesce(opt->'schedules', '[]'::jsonb)) = 0
          )
          and (
            public.normalize_tour_start_time_hm(opt->>'startTime') = v_slot
            or (
              v_weekday is not null
              and jsonb_typeof(opt->'weekdayStartTimes') = 'array'
              and jsonb_array_length(opt->'weekdayStartTimes') >= 7
              and exists (
                select 1
                from jsonb_array_elements_text(
                  case
                    when jsonb_typeof(opt->'weekdayStartTimes'->v_weekday) = 'array'
                    then opt->'weekdayStartTimes'->v_weekday
                    else '[]'::jsonb
                  end
                ) as t(hm)
                where public.normalize_tour_start_time_hm(t.hm) = v_slot
              )
            )
          )
      )
      into v_covered;
    end if;

    if not coalesce(v_covered, false) then
      raise exception
        'Cannot abandon the % departure while % guest(s) still occupy purchased seats. Keep a ready schedule at that time, or add a separate schedule for the new time.',
        v_slot,
        v_sold;
    end if;
  end loop;

  return new;
end;
$$;
