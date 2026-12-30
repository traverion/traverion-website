-- Closing an emptied departure writes slotOverrides on listing_extras.
-- The occupied-slot guard must not treat that write as a booking-option removal.
-- Historical occupying bookings can still reference a retired option id; those
-- rows must not block an unrelated departure close. Closing a slot that still
-- has occupying guests remains forbidden.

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
  v_override jsonb;
  v_override_date date;
  v_override_hm text;
  v_override_capacity integer;
  v_options_changed boolean;
begin
  if new.listing_extras is not distinct from old.listing_extras then
    return new;
  end if;

  if coalesce(new.listing_extras->>'inventoryFamily', '') = 'stay' then
    return new;
  end if;

  v_options_changed :=
    coalesce(new.listing_extras->'bookingOptions', '[]'::jsonb)
    is distinct from
    coalesce(old.listing_extras->'bookingOptions', '[]'::jsonb);

  if jsonb_typeof(coalesce(new.listing_extras->'slotOverrides', '[]'::jsonb)) = 'array' then
    for v_override in
      select elem.value
      from jsonb_array_elements(coalesce(new.listing_extras->'slotOverrides', '[]'::jsonb)) as elem
    loop
      begin
        v_override_date := left(coalesce(v_override->>'date', ''), 10)::date;
      exception
        when others then
          v_override_date := null;
      end;
      v_override_hm := public.normalize_tour_start_time_hm(v_override->>'startTimeHm');
      begin
        v_override_capacity := nullif(v_override->>'capacity', '')::integer;
      exception
        when others then
          v_override_capacity := null;
      end;

      if v_override_date is null or v_override_hm is null or v_override_capacity is distinct from 0 then
        continue;
      end if;

      select coalesce(sum(b.guests), 0)::integer
        into v_sold
      from public.bookings b
      where b.listing_id = new.id
        and b.booking_date = v_override_date
        and public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time) = v_override_hm
        and public.booking_occupies_inventory(
          b.status,
          b.payment_status,
          b.hold_expires_at,
          b.created_at
        );

      if coalesce(v_sold, 0) > 0 then
        raise exception
          'Cannot close the % departure while % guest(s) still occupy purchased seats.',
          v_override_hm,
          v_sold;
      end if;
    end loop;
  end if;

  if not v_options_changed then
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

notify pgrst, 'reload schema';
