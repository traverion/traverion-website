-- Booking inventory, rental cancellation clock, and Stripe discrepancy holds.
-- Does not enable rental checkout, payout execution, transfers, or live charges.
-- Apply on staging before production. Production financial gates stay unchanged.
create or replace function public.assert_stay_night_inventory(
  p_listing_id uuid,
  p_check_in date,
  p_check_out date,
  p_guests integer,
  p_exclude_booking_id uuid default null,
  p_booking_option_id text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_extras jsonb;
  v_mode text;
  v_option_id text := nullif(trim(coalesce(p_booking_option_id, '')), '');
  v_option jsonb;
  v_quantity integer;
  v_max_guests integer;
  v_occupied integer;
  v_lock_key bigint;
begin
  if p_listing_id is null then
    raise exception 'Listing is required.';
  end if;
  if p_check_in is null or p_check_out is null or p_check_out <= p_check_in then
    raise exception 'Check-out must be after check-in.';
  end if;
  if p_guests is null or p_guests < 1 then
    raise exception 'Guest count is invalid.';
  end if;

  select l.listing_extras
    into v_extras
  from public.listings l
  where l.id = p_listing_id;

  v_mode := lower(trim(coalesce(v_extras->'stay'->>'accommodationMode', 'single')));

  if v_mode = 'multi' then
    if v_option_id is null then
      raise exception 'Choose a room type.';
    end if;
    v_lock_key := hashtext('stay|' || p_listing_id::text || '|' || v_option_id)::bigint;
    perform pg_advisory_xact_lock(v_lock_key);
  else
    v_lock_key := hashtext('stay|' || p_listing_id::text)::bigint;
    perform pg_advisory_xact_lock(v_lock_key);
  end if;

  if exists (
    select 1
    from public.listing_availability la
    where la.listing_id = p_listing_id
      and la.available_date >= p_check_in
      and la.available_date < p_check_out
      and coalesce(la.capacity, 0) <= 0
  ) then
    raise exception 'Those nights are blocked.';
  end if;

  if v_mode = 'multi' then
    select opt
      into v_option
    from jsonb_array_elements(coalesce(v_extras->'stay'->'options', '[]'::jsonb)) opt
    where opt->>'id' = v_option_id
      and coalesce(opt->>'archived', 'false') <> 'true'
    limit 1;

    if v_option is null then
      raise exception 'Choose a room type.';
    end if;

    if coalesce(v_option->>'quantity', '') !~ '^[0-9]+$'
       or coalesce(v_option->>'maxGuests', '') !~ '^[0-9]+$'
       or coalesce(v_option->>'nightlyPrice', '') !~ '^[0-9]+(\.[0-9]+)?$' then
      raise exception 'That room is not available to book.';
    end if;
    v_quantity := (v_option->>'quantity')::int;
    v_max_guests := (v_option->>'maxGuests')::int;
    if v_quantity < 1 or v_max_guests < 1 or (v_option->>'nightlyPrice')::numeric <= 0 then
      raise exception 'That room is not available to book.';
    end if;
    if p_guests > v_max_guests then
      raise exception 'This room allows up to % guests.', v_max_guests;
    end if;

    select coalesce(count(*), 0)::int
      into v_occupied
    from public.bookings b
    where b.listing_id = p_listing_id
      and (p_exclude_booking_id is null or b.id <> p_exclude_booking_id)
      and b.booking_option_id = v_option_id
      and public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at)
      and b.booking_date < p_check_out
      and public.stay_booking_check_out(b) > p_check_in;

    if v_occupied >= v_quantity then
      raise exception 'That room is already booked for those nights.';
    end if;
    return;
  end if;

  if exists (
    select 1
    from public.bookings b
    where b.listing_id = p_listing_id
      and (p_exclude_booking_id is null or b.id <> p_exclude_booking_id)
      and public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at)
      and b.booking_date < p_check_out
      and public.stay_booking_check_out(b) > p_check_in
  ) then
    raise exception 'Those nights are already booked.';
  end if;

  select case
    when jsonb_typeof(v_extras->'stay'->'maxGuests') = 'number'
      and (v_extras->'stay'->>'maxGuests')::numeric >= 1
    then floor((v_extras->'stay'->>'maxGuests')::numeric)::int
    else null
  end
  into v_max_guests;

  if v_max_guests is null then
    raise exception 'Guest capacity is unavailable for this stay.';
  end if;
  if p_guests > v_max_guests then
    raise exception 'This stay allows up to % guests.', v_max_guests;
  end if;
end;
$$;

revoke all on function public.assert_stay_night_inventory(uuid, date, date, integer, uuid, text) from public;
revoke all on function public.assert_stay_night_inventory(uuid, date, date, integer, uuid, text) from anon, authenticated;
grant execute on function public.assert_stay_night_inventory(uuid, date, date, integer, uuid, text) to service_role;

comment on function public.assert_stay_night_inventory(uuid, date, date, integer, uuid, text) is
  'Stay night lock. Single-room stays block the whole property. Multi-room stays lock one room type and count overlapping bookings of that type.';
-- Repair: re-apply assert_checkout_inventory with slotOverrides (mig 243).
-- Some environments had 243 recorded in schema_migrations while the live
-- function still lacked slotOverrides, allowing tour last-seat oversell in cert.

-- Phase 243: date-specific departure capacity overrides via listing_extras.slotOverrides.
-- listing_availability remains the day-close switch (capacity 0). Positive day-wide caps
-- stay as a legacy LEAST budget when present; Availability UI no longer writes them for tours.
--
-- slotOverrides JSON array on listings.listing_extras:
--   [{ "date": "YYYY-MM-DD", "startTimeHm": "HH:MM", "capacity": 1-99, "cutoffHours": 0-168 }]

CREATE OR REPLACE FUNCTION public.assert_checkout_inventory(
  p_listing_id uuid,
  p_check_in date,
  p_guests integer,
  p_check_out date DEFAULT NULL,
  p_exclude_booking_id uuid DEFAULT NULL,
  p_start_time time DEFAULT NULL,
  p_booking_option_id text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lock_key bigint;
  v_capacity integer;
  v_day_cap integer;
  v_option_cap integer;
  v_slot_cap integer;
  v_occupied integer;
  v_day_occupied integer;
  v_remaining integer;
  v_slot_hm text;
  v_has_day_override boolean := false;
  v_slot_override_cap integer;
  v_extras jsonb;
  v_option_id text := nullif(trim(coalesce(p_booking_option_id, '')), '');
  v_weekday_idx integer := (EXTRACT(ISODOW FROM p_check_in)::int) - 1;
  v_option_has_schedules boolean := false;
  v_max_guests integer;
  v_option_min_persons integer;
  v_option_max_persons integer;
  v_group_size text;
  v_group_min integer;
  v_group_max integer;
BEGIN
  IF p_listing_id IS NULL THEN
    RAISE EXCEPTION 'Listing is required.';
  END IF;
  IF p_check_in IS NULL THEN
    RAISE EXCEPTION 'Check-in date is required.';
  END IF;
  IF p_guests IS NULL OR p_guests < 1 THEN
    RAISE EXCEPTION 'Guest count is invalid.';
  END IF;

  PERFORM public.expire_stale_checkout_holds(p_listing_id);

  IF p_check_out IS NOT NULL AND p_check_out > p_check_in THEN
    PERFORM public.assert_stay_night_inventory(
      p_listing_id,
      p_check_in,
      p_check_out,
      p_guests,
      p_exclude_booking_id,
      p_booking_option_id
    );
    RETURN;
  END IF;

  v_slot_hm := public.normalize_tour_start_time_hm(p_start_time);

  SELECT la.capacity
    INTO v_day_cap
  FROM public.listing_availability la
  WHERE la.listing_id = p_listing_id
    AND la.available_date = p_check_in;

  v_has_day_override := FOUND;

  IF v_has_day_override THEN
    v_lock_key := hashtext(
      'tour|' || p_listing_id::text || '|' || p_check_in::text
    )::bigint;
  ELSIF v_slot_hm IS NOT NULL THEN
    v_lock_key := hashtext(
      'tour|' || p_listing_id::text || '|' || p_check_in::text || '|' || v_slot_hm
    )::bigint;
  ELSE
    v_lock_key := hashtext(
      'tour|' || p_listing_id::text || '|' || p_check_in::text
    )::bigint;
  END IF;
  PERFORM pg_advisory_xact_lock(v_lock_key);

  IF v_slot_hm IS NOT NULL THEN
    IF v_option_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.listings l
        CROSS JOIN LATERAL jsonb_array_elements(
          coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
        ) opt
        WHERE l.id = p_listing_id
          AND nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
          AND jsonb_typeof(opt->'schedules') = 'array'
          AND jsonb_array_length(opt->'schedules') > 0
      )
      INTO v_option_has_schedules;
    END IF;

    SELECT min(spots)
      INTO v_slot_cap
    FROM (
      SELECT (sch->>'maxSpotsPerSlot')::int AS spots
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(opt->'schedules', '[]'::jsonb)
      ) sch
      WHERE l.id = p_listing_id
        AND jsonb_typeof(sch->'maxSpotsPerSlot') = 'number'
        AND (sch->>'maxSpotsPerSlot')::int >= 1
        AND (sch->>'status') = 'ready'
        AND public.normalize_tour_start_time_hm(sch->>'startTime') = v_slot_hm
        AND nullif(trim(coalesce(sch->>'availabilityDateFrom', '')), '') IS NOT NULL
        AND (nullif(trim(sch->>'availabilityDateFrom'), ''))::date <= p_check_in
        AND (
          coalesce(nullif(sch->>'availabilityDateTo', ''), '9999-12-31')::date >= p_check_in
        )
        AND jsonb_typeof(sch->'weekdays') = 'array'
        AND jsonb_array_length(sch->'weekdays') >= 7
        AND (sch->'weekdays'->v_weekday_idx) = 'true'::jsonb
        AND (
          v_option_id IS NULL
          OR nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
        )
    ) s;

    IF v_slot_cap IS NULL AND NOT coalesce(v_option_has_schedules, false) THEN
      SELECT min(spots)
        INTO v_slot_cap
      FROM (
        SELECT (opt->>'maxSpotsPerSlot')::int AS spots
        FROM public.listings l
        CROSS JOIN LATERAL jsonb_array_elements(
          coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
        ) opt
        WHERE l.id = p_listing_id
          AND jsonb_typeof(opt->'maxSpotsPerSlot') = 'number'
          AND (opt->>'maxSpotsPerSlot')::int >= 1
          AND (
            opt->'schedules' IS NULL
            OR jsonb_typeof(opt->'schedules') <> 'array'
            OR jsonb_array_length(opt->'schedules') = 0
          )
          AND nullif(trim(coalesce(opt->>'availabilityDateFrom', '')), '') IS NOT NULL
          AND (nullif(trim(opt->>'availabilityDateFrom'), ''))::date <= p_check_in
          AND coalesce(nullif(trim(opt->>'availabilityDateTo'), ''), '9999-12-31')::date >= p_check_in
          AND length(trim(coalesce(opt->>'startTime', ''))) >= 1
          AND jsonb_typeof(opt->'weekdays') = 'array'
          AND jsonb_array_length(opt->'weekdays') >= 7
          AND (opt->'weekdays'->v_weekday_idx) = 'true'::jsonb
          AND (
            v_option_id IS NULL
            OR nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
          )
      ) o;
    END IF;

    -- Phase 1124: unresolved slot/option cap → fail closed (no invent-8).
    IF v_slot_cap IS NULL THEN
      RAISE EXCEPTION 'No bookable capacity for this departure.';
    END IF;
    v_capacity := v_slot_cap;

    -- Phase 243: date-specific slot capacity from listing_extras.slotOverrides
    -- (Availability workspace). Shape: [{date, startTimeHm, capacity?, cutoffHours?}].
    IF v_slot_hm IS NOT NULL THEN
      SELECT l.listing_extras INTO v_extras
      FROM public.listings l
      WHERE l.id = p_listing_id;
      SELECT (e->>'capacity')::int
        INTO v_slot_override_cap
      FROM jsonb_array_elements(coalesce(v_extras->'slotOverrides', '[]'::jsonb)) e
      WHERE (e->>'date') = p_check_in::text
        AND (e->>'startTimeHm') = v_slot_hm
        AND (e->>'capacity') ~ '^[0-9]+$'
      LIMIT 1;
      IF FOUND AND v_slot_override_cap IS NOT NULL THEN
        v_capacity := greatest(0, least(99, v_slot_override_cap));
        v_slot_cap := v_capacity;
      END IF;
    END IF;

    SELECT coalesce(sum(b.guests), 0)
      INTO v_occupied
    FROM public.bookings b
    WHERE b.listing_id = p_listing_id
      AND b.booking_date = p_check_in
      AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
      AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at)
      AND public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time) = v_slot_hm;

    v_remaining := coalesce(v_capacity, 0) - coalesce(v_occupied, 0);

    IF v_has_day_override THEN
      SELECT coalesce(sum(b.guests), 0)
        INTO v_day_occupied
      FROM public.bookings b
      WHERE b.listing_id = p_listing_id
        AND b.booking_date = p_check_in
        AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
        AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at);
      v_remaining := LEAST(
        v_remaining,
        coalesce(v_day_cap, 0) - coalesce(v_day_occupied, 0)
      );
    END IF;
  ELSIF v_has_day_override THEN
    v_capacity := v_day_cap;
    SELECT coalesce(sum(b.guests), 0)
      INTO v_occupied
    FROM public.bookings b
    WHERE b.listing_id = p_listing_id
      AND b.booking_date = p_check_in
      AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
      AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at);
    v_remaining := coalesce(v_capacity, 0) - coalesce(v_occupied, 0);
  ELSE
    SELECT min(spots)
      INTO v_option_cap
    FROM (
      SELECT (opt->>'maxSpotsPerSlot')::int AS spots
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      WHERE l.id = p_listing_id
        AND jsonb_typeof(opt->'maxSpotsPerSlot') = 'number'
        AND (opt->>'maxSpotsPerSlot')::int >= 1
        AND (
          opt->'schedules' IS NULL
          OR jsonb_typeof(opt->'schedules') <> 'array'
          OR jsonb_array_length(opt->'schedules') = 0
        )
        AND nullif(trim(coalesce(opt->>'availabilityDateFrom', '')), '') IS NOT NULL
        AND (nullif(trim(opt->>'availabilityDateFrom'), ''))::date <= p_check_in
        AND coalesce(nullif(trim(opt->>'availabilityDateTo'), ''), '9999-12-31')::date >= p_check_in
        AND length(trim(coalesce(opt->>'startTime', ''))) >= 1
        AND jsonb_typeof(opt->'weekdays') = 'array'
        AND jsonb_array_length(opt->'weekdays') >= 7
        AND (opt->'weekdays'->v_weekday_idx) = 'true'::jsonb
        AND (
          v_option_id IS NULL
          OR nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
        )
      UNION ALL
      SELECT (sch->>'maxSpotsPerSlot')::int AS spots
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(opt->'schedules', '[]'::jsonb)
      ) sch
      WHERE l.id = p_listing_id
        AND jsonb_typeof(sch->'maxSpotsPerSlot') = 'number'
        AND (sch->>'maxSpotsPerSlot')::int >= 1
        AND (sch->>'status') = 'ready'
        AND nullif(trim(coalesce(sch->>'availabilityDateFrom', '')), '') IS NOT NULL
        AND (nullif(trim(sch->>'availabilityDateFrom'), ''))::date <= p_check_in
        AND (
          coalesce(nullif(sch->>'availabilityDateTo', ''), '9999-12-31')::date >= p_check_in
        )
        AND jsonb_typeof(sch->'weekdays') = 'array'
        AND jsonb_array_length(sch->'weekdays') >= 7
        AND (sch->'weekdays'->v_weekday_idx) = 'true'::jsonb
        AND (
          v_option_id IS NULL
          OR nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
        )
    ) s
    WHERE spots >= 1;

    -- Phase 1124: unresolved day-wide option cap → fail closed (no invent-8).
    IF v_option_cap IS NULL THEN
      RAISE EXCEPTION 'No bookable capacity for this departure.';
    END IF;
    v_capacity := v_option_cap;

    SELECT coalesce(sum(b.guests), 0)
      INTO v_occupied
    FROM public.bookings b
    WHERE b.listing_id = p_listing_id
      AND b.booking_date = p_check_in
      AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
      AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at);
    v_remaining := coalesce(v_capacity, 0) - coalesce(v_occupied, 0);
  END IF;

  -- Phase 1237: party min/max from matching schedule when option has schedules.
  IF v_option_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      WHERE l.id = p_listing_id
        AND nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
        AND jsonb_typeof(opt->'schedules') = 'array'
        AND jsonb_array_length(opt->'schedules') > 0
    )
    INTO v_option_has_schedules;

    IF coalesce(v_option_has_schedules, false) THEN
      SELECT
        CASE
          WHEN jsonb_typeof(sch->'minPersons') = 'number'
            AND (sch->>'minPersons')::numeric >= 1
          THEN floor((sch->>'minPersons')::numeric)::int
          ELSE 1
        END,
        CASE
          WHEN jsonb_typeof(sch->'maxPersons') = 'number'
            AND (sch->>'maxPersons')::numeric >= 1
          THEN floor((sch->>'maxPersons')::numeric)::int
          ELSE NULL
        END
      INTO v_option_min_persons, v_option_max_persons
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(opt->'schedules', '[]'::jsonb)
      ) sch
      WHERE l.id = p_listing_id
        AND nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
        AND (sch->>'status') = 'ready'
        AND nullif(trim(coalesce(sch->>'availabilityDateFrom', '')), '') IS NOT NULL
        AND (nullif(trim(sch->>'availabilityDateFrom'), ''))::date <= p_check_in
        AND (
          coalesce(nullif(sch->>'availabilityDateTo', ''), '9999-12-31')::date >= p_check_in
        )
        AND jsonb_typeof(sch->'weekdays') = 'array'
        AND jsonb_array_length(sch->'weekdays') >= 7
        AND (sch->'weekdays'->v_weekday_idx) = 'true'::jsonb
        AND (
          v_slot_hm IS NULL
          OR public.normalize_tour_start_time_hm(sch->>'startTime') = v_slot_hm
        )
      ORDER BY
        CASE
          WHEN v_slot_hm IS NOT NULL
            AND public.normalize_tour_start_time_hm(sch->>'startTime') = v_slot_hm
          THEN 0
          ELSE 1
        END,
        CASE
          WHEN jsonb_typeof(sch->'maxPersons') = 'number'
            AND (sch->>'maxPersons')::numeric >= 1
          THEN floor((sch->>'maxPersons')::numeric)::int
          ELSE 2147483647
        END
      LIMIT 1;
    ELSE
      SELECT
        CASE
          WHEN jsonb_typeof(opt->'minPersons') = 'number'
            AND (opt->>'minPersons')::numeric >= 1
          THEN floor((opt->>'minPersons')::numeric)::int
          ELSE 1
        END,
        CASE
          WHEN jsonb_typeof(opt->'maxPersons') = 'number'
            AND (opt->>'maxPersons')::numeric >= 1
          THEN floor((opt->>'maxPersons')::numeric)::int
          ELSE NULL
        END
      INTO v_option_min_persons, v_option_max_persons
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      WHERE l.id = p_listing_id
        AND nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
      LIMIT 1;
    END IF;

    IF v_option_max_persons IS NULL THEN
      RAISE EXCEPTION 'Guest capacity is unavailable for this tour.';
    END IF;
    IF p_guests < coalesce(v_option_min_persons, 1) THEN
      RAISE EXCEPTION 'At least % guests are required for this tour.', coalesce(v_option_min_persons, 1);
    END IF;
    IF p_guests > v_option_max_persons THEN
      RAISE EXCEPTION 'No more than % guests allowed for this tour.', v_option_max_persons;
    END IF;
  ELSE
    -- Phase 1242: no option id → party bounds from group_size (edge quote 1228 parity).
    SELECT nullif(trim(coalesce(l.group_size, '')), '')
      INTO v_group_size
    FROM public.listings l
    WHERE l.id = p_listing_id;

    IF v_group_size IS NULL OR NOT public.listing_group_size_is_parseable(v_group_size) THEN
      RAISE EXCEPTION 'Guest capacity is unavailable for this tour.';
    END IF;

    v_group_min := greatest(
      1,
      substring(v_group_size from '(\d+)\s*[-–]\s*\d+')::int
    );
    v_group_max := least(
      99,
      substring(v_group_size from '\d+\s*[-–]\s*(\d+)')::int
    );

    IF v_group_max < v_group_min THEN
      RAISE EXCEPTION 'Guest capacity is unavailable for this tour.';
    END IF;
    IF p_guests < v_group_min THEN
      RAISE EXCEPTION 'At least % guests are required for this tour.', v_group_min;
    END IF;
    IF p_guests > v_group_max THEN
      RAISE EXCEPTION 'No more than % guests allowed for this tour.', v_group_max;
    END IF;
  END IF;

  IF v_remaining < p_guests THEN
    IF v_slot_hm IS NOT NULL THEN
      RAISE EXCEPTION 'Not enough capacity left for this departure.';
    END IF;
    RAISE EXCEPTION 'Not enough capacity left for this date.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text) IS
  'Stay nights + tour slots. Phase 243: listing_extras.slotOverrides[].capacity overrides schedule maxSpotsPerSlot for that date+start time; listing_availability.capacity 0 still closes the day.';
create or replace function public.rental_traveler_cancel_decision(p_booking public.bookings)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_preset text;
  v_hours int;
  v_pickup text;
  v_tz text;
  v_local text;
  v_pickup_at timestamptz;
  v_wall text;
  v_closed text := 'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.';
  v_unknown text := 'This rental does not have a recognized cancellation policy. Contact the operator from Messages to discuss your booking.';
begin
  v_preset := nullif(trim(coalesce(p_booking.purchase_snapshot->>'cancellationPreset', '')), '');
  v_hours := case v_preset
    when 'flexible_24h' then 24
    when 'moderate_72h' then 72
    when 'firm_7d' then 168
    else null
  end;
  if v_hours is null then
    return jsonb_build_object('within_window', false, 'free_hours', null, 'error', v_unknown);
  end if;

  v_pickup := nullif(trim(coalesce(p_booking.purchase_snapshot->>'pickupAt', '')), '');
  v_tz := nullif(trim(coalesce(p_booking.purchase_snapshot->>'departureTimezone', '')), '');
  if v_tz is null or v_tz = '' then
    v_tz := 'Europe/Helsinki';
  end if;
  if v_pickup is null then
    return jsonb_build_object('within_window', false, 'free_hours', v_hours, 'error', v_closed);
  end if;

  begin
    if v_pickup ~ '[Zz]$' or v_pickup ~ '[+-][0-9]{2}:[0-9]{2}$' then
      v_pickup_at := v_pickup::timestamptz;
    else
      v_local := left(replace(v_pickup, ' ', 'T'), 16);
      v_pickup_at := (v_local::timestamp) at time zone v_tz;
      v_wall := to_char(v_pickup_at at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI');
      if v_wall is distinct from v_local
         or to_char((v_pickup_at - interval '1 hour') at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI') = v_wall
         or to_char((v_pickup_at + interval '1 hour') at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI') = v_wall then
        return jsonb_build_object('within_window', false, 'free_hours', v_hours, 'error', v_closed);
      end if;
    end if;
  exception when others then
    return jsonb_build_object('within_window', false, 'free_hours', v_hours, 'error', v_closed);
  end;

  if v_pickup_at - now() > make_interval(hours => v_hours) then
    return jsonb_build_object(
      'within_window', true,
      'free_hours', v_hours,
      'pickup_at', v_pickup_at,
      'error', null
    );
  end if;
  return jsonb_build_object('within_window', false, 'free_hours', v_hours, 'pickup_at', v_pickup_at, 'error', v_closed);
end;
$$;

revoke all on function public.rental_traveler_cancel_decision(public.bookings) from public;
revoke all on function public.rental_traveler_cancel_decision(public.bookings) from anon, authenticated;
grant execute on function public.rental_traveler_cancel_decision(public.bookings) to service_role;

comment on function public.rental_traveler_cancel_decision(public.bookings) is
  'Rental free-cancellation clock from pickupAt and flexible_24h, moderate_72h, or firm_7d. Ambiguous local times fail closed. Does not issue a refund.';
create or replace function public.cancel_booking_as_traveler(
  p_booking_id uuid,
  p_refund_choice text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_email text := coalesce(public.jwt_verified_email(), '');
  v_booking public.bookings%rowtype;
  v_listing public.listings%rowtype;
  v_supplier uuid;
  v_body text;
  v_choice text := lower(trim(coalesce(p_refund_choice, '')));
  v_pay text;
  v_collected boolean;
  v_tz text;
  v_start_local timestamp;
  v_tour_start timestamptz;
  v_within_free_window boolean;
  v_hm text;
  v_hh int;
  v_mm int;
  v_is_stay boolean;
  v_closed_requests int := 0;
  v_preset text;
  v_policy text;
  v_free_hours int;
  v_hours_raw jsonb;
  v_refund_prep jsonb;
  v_deadline_error text;
  v_rental_decision jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;

  if v_choice not in ('full_refund', 'no_refund') then
    return jsonb_build_object('ok', false, 'error', 'Invalid refund choice.');
  end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if v_booking.id is null then
    return jsonb_build_object('ok', false, 'error', 'This booking is not available.');
  end if;

  if not public.booking_traveler_owns(v_booking.guest_user_id, v_booking.guest_email) then
    return jsonb_build_object('ok', false, 'error', 'Only the traveler on this booking can cancel.');
  end if;

  v_pay := lower(trim(coalesce(v_booking.payment_status, '')));
  if v_pay = 'refunded' then
    return jsonb_build_object('ok', false, 'error', 'This booking is already refunded.');
  end if;

  if v_pay = 'authorized' then
    return jsonb_build_object(
      'ok', false,
      'error', 'Withdraw this stay request to release the payment authorization. Do not cancel while authorized.'
    );
  end if;

  if lower(trim(coalesce(v_booking.status, ''))) = 'cancelled' then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  v_collected := v_pay in ('paid', 'complete', 'succeeded');
  if not v_collected then
    v_choice := 'no_refund';
  end if;

  if v_collected and v_booking.booking_date is not null then
    select * into v_listing from public.listings where id = v_booking.listing_id;

    if public.booking_is_rental(v_booking) then
      v_rental_decision := public.rental_traveler_cancel_decision(v_booking);
      if coalesce((v_rental_decision->>'within_window')::boolean, false) is not true then
        return jsonb_build_object(
          'ok', false,
          'error', coalesce(
            v_rental_decision->>'error',
            'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.'
          ),
          'code', 'deadline_passed',
          'self_cancel_available', false
        );
      end if;
    else

    v_tz := nullif(trim(coalesce(v_booking.purchase_snapshot->>'departureTimezone', '')), '');
    if v_tz is null and v_listing.id is not null then
      v_tz := nullif(trim(coalesce(v_listing.listing_extras->>'departureTimezone', '')), '');
    end if;
    if v_tz is null or v_tz = '' then
      v_tz := 'Europe/Helsinki';
    end if;

    v_is_stay := public.booking_is_stay_night(v_booking);

    if v_is_stay then
      v_hm := nullif(trim(coalesce(v_booking.purchase_snapshot->>'checkInTime', '')), '');
      if v_hm is null then
        v_hm := '16:00';
      end if;
    else
      v_hm := nullif(trim(coalesce(v_booking.purchase_snapshot->>'cancelReferenceStartHm', '')), '');
      if v_hm is null then
        v_hm := nullif(trim(coalesce(v_booking.purchase_snapshot->>'startTimeHm', '')), '');
      end if;
    end if;

    if v_hm is not null then
      begin
        v_hh := split_part(v_hm, ':', 1)::int;
        v_mm := split_part(v_hm, ':', 2)::int;
      exception when others then
        v_hh := case when v_is_stay then 16 else 0 end;
        v_mm := 0;
      end;
      v_start_local := v_booking.booking_date::timestamp + make_interval(hours => v_hh, mins => v_mm);
    else
      v_start_local :=
        (v_booking.booking_date::timestamp + coalesce(v_booking.start_time, time '00:00'));
    end if;

    begin
      v_tour_start := v_start_local at time zone v_tz;
    exception when others then
      v_tz := 'Europe/Helsinki';
      v_tour_start := v_start_local at time zone v_tz;
    end;

    v_preset := nullif(trim(coalesce(v_booking.purchase_snapshot->>'cancellationPreset', '')), '');
    v_hours_raw := v_booking.purchase_snapshot->'freeCancelHours';
    v_policy := lower(trim(coalesce(v_booking.purchase_snapshot->>'cancellationPolicy', '')));
    v_free_hours := null;

    if v_preset = 'non_refundable' then
      v_free_hours := null;
    elsif v_preset = 'free_24h' then
      v_free_hours := 24;
    elsif v_preset = 'free_48h' then
      v_free_hours := 48;
    elsif v_preset = 'free_7d' then
      v_free_hours := 168;
    elsif v_booking.purchase_snapshot ? 'freeCancelHours' then
      if jsonb_typeof(v_hours_raw) = 'null' then
        v_free_hours := null;
      else
        begin
          v_free_hours := (v_booking.purchase_snapshot->>'freeCancelHours')::int;
          if v_free_hours is not null and v_free_hours <= 0 then
            v_free_hours := null;
          end if;
        exception when others then
          v_free_hours := 24;
        end;
      end if;
    elsif v_policy <> '' then
      if (
        v_policy like '%non-refundable%'
        or v_policy like '%non refundable%'
      ) and v_policy not like '%up to 24%'
        and v_policy not like '%up to 48%'
        and v_policy not like '%up to 7%'
      then
        v_free_hours := null;
      elsif v_policy like '%7 days%' or v_policy like '%168 hour%' or v_policy like '%up to 7 day%' then
        v_free_hours := 168;
      elsif v_policy like '%48 hour%' or v_policy like '%up to 48%' then
        v_free_hours := 48;
      else
        v_free_hours := 24;
      end if;
    else
      v_free_hours := 24;
    end if;

    if v_free_hours is null then
      v_within_free_window := false;
      v_deadline_error :=
        'This booking is non-refundable for guest-initiated cancellations. Contact the operator from Messages to discuss your booking.';
    else
      v_within_free_window := v_tour_start - now() > make_interval(hours => v_free_hours);
      v_deadline_error :=
        'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.';
    end if;

    if not v_within_free_window then
      return jsonb_build_object(
        'ok', false,
        'error', v_deadline_error,
        'code', 'deadline_passed',
        'self_cancel_available', false
      );
    end if;
    end if;
  elsif v_collected and v_booking.booking_date is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.',
      'code', 'deadline_passed',
      'self_cancel_available', false
    );
  end if;

  perform set_config('app.bypass_booking_cancellation_guard', 'true', true);

  update public.bookings
    set
      status = 'cancelled',
      cancelled_at = now(),
      refund_choice = v_choice,
      cancellation_origin = 'traveler',
      cancellation_resolution = case
        when not v_collected then null
        when v_choice = 'full_refund' then 'full_refund'
        else null
      end
    where id = v_booking.id
      and lower(trim(coalesce(status, ''))) <> 'cancelled';

  if not found then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  update public.cancellation_requests
    set
      status = 'resolved',
      responded_at = now(),
      responded_by = v_uid
    where booking_id = v_booking.id
      and status = 'requested';
  get diagnostics v_closed_requests = row_count;

  select l.supplier_id into v_supplier
  from public.listings l
  where l.id = v_booking.listing_id;

  if v_supplier is not null and v_collected and v_choice = 'full_refund' then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    )
    select
      e.supplier_id,
      e.booking_id,
      'refund',
      - abs(e.amount),
      e.currency,
      'Cancelled booking earnings reversal',
      e.booking_id::text,
      'traverion_traveler_self_cancel_v1'
    from public.supplier_ledger_entries e
    where e.kind = 'booking_earnings'
      and e.booking_id = v_booking.id
    on conflict (kind, source_id) do nothing;
  end if;

  v_is_stay := public.booking_is_stay_night(v_booking);
  v_refund_prep := null;
  if v_collected and v_choice = 'full_refund' then
    v_refund_prep := public.ensure_booking_cancel_refund_instruction(
      v_booking.id,
      'traveler_self_cancel_full_refund',
      v_uid
    );
  end if;

  if not v_collected then
    v_body :=
      'Traveler cancelled an unpaid checkout. No payment was collected.';
  elsif v_choice = 'full_refund' and coalesce((v_refund_prep->>'ok')::boolean, false)
    and coalesce(v_refund_prep->>'skipped', 'false') <> 'true' then
    v_body :=
      'Traveler cancelled this booking. A refund has been queued with Stripe. Status updates when Stripe confirms the refund.';
  elsif v_choice = 'full_refund' then
    v_body :=
      'Traveler cancelled this booking. Status: Refund due until Stripe records a refund.';
  else
    v_body :=
      'Traveler cancelled this booking. No refund applies for this traveler-initiated cancellation.';
  end if;

  if v_closed_requests > 0 then
    v_body := v_body || ' The host cancellation request is closed because the traveler cancelled the booking.';
  end if;

  insert into public.booking_messages (booking_id, sender_role, sender_user_id, body)
  values (v_booking.id, 'system', v_uid, v_body);

  return jsonb_build_object(
    'ok', true,
    'refund_choice', v_choice,
    'unpaid_checkout', not v_collected,
    'closed_host_cancel_requests', v_closed_requests,
    'auto_refund_queued', coalesce((v_refund_prep->>'ok')::boolean, false)
      and coalesce(v_refund_prep->>'skipped', 'false') <> 'true',
    'refund_instruction_id', v_refund_prep->>'id'
  );
end;
$$;

revoke all on function public.cancel_booking_as_traveler(uuid, text) from public;
grant execute on function public.cancel_booking_as_traveler(uuid, text) to authenticated;

comment on function public.cancel_booking_as_traveler(uuid, text) is
  'Traveler self-cancel. Rentals use the pickup clock. Eligible stay and tour refunds still queue. Rentals do not auto-refund.';

create or replace function public.enforce_listing_publish_content_minimums()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_city text := trim(coalesce(new.city, ''));
  v_country text := trim(coalesce(new.country, ''));
  v_image text := trim(coalesce(new.image, ''));
  v_is_placeholder boolean;
  v_extras jsonb := coalesce(new.listing_extras, '{}'::jsonb);
  v_family text := coalesce(nullif(trim(v_extras->>'inventoryFamily'), ''), 'tour');
  v_opts jsonb := coalesce(v_extras->'bookingOptions', '[]'::jsonb);
  v_has_check_in_address boolean;
  v_meet_len integer;
  v_pickup_len integer;
  v_stay_mode text := coalesce(nullif(trim(v_extras->'stay'->>'accommodationMode'), ''), 'single');
  v_short text;
  v_description text := trim(coalesce(new.description, ''));
  v_entering_published boolean;
begin
  if new.status = 'published' then
    if v_city = '' or v_country = '' then
      raise exception 'Publishing requires both a city and a country.';
    end if;

    v_is_placeholder :=
      v_image = ''
      or v_image = 'https://images.pexels.com/photos/346885/pexels-photo-346885.jpeg'
      or v_image like '%pexels.com/photos/346885%';
    if v_is_placeholder then
      raise exception 'Publishing requires a real hero photo — the placeholder image cannot go live.';
    end if;

    v_entering_published :=
      tg_op = 'INSERT' or old.status is distinct from 'published';

    if v_entering_published then
      if v_family = 'rental' then
        v_short := trim(coalesce(nullif(v_extras->'rental'->>'shortIntro', ''), coalesce(new.listing_subtitle, '')));
      else
        v_short := trim(coalesce(new.listing_subtitle, ''));
      end if;

      if char_length(v_short) < 100 then
        raise exception 'Publishing requires a short description of at least 100 characters.';
      end if;
      if char_length(v_description) < 500 then
        raise exception 'Publishing requires a full description of at least 500 characters.';
      end if;
      if char_length(v_description) > 3500 then
        raise exception 'Publishing requires a full description of 3500 characters or fewer.';
      end if;
    end if;

    if v_family = 'rental' then
      if not public.listing_has_bookable_rental_surface(v_extras, new.price_starting_from) then
        raise exception 'Publishing a rental requires photos, pickup location, duration, cancellation, and at least one priced option with units.';
      end if;
    elsif v_family = 'stay' then
      if v_stay_mode = 'multi' then
        if coalesce(v_extras->'stay'->>'checkInTime', '') !~ '^\d{2}:\d{2}$'
           or coalesce(v_extras->'stay'->>'checkOutTime', '') !~ '^\d{2}:\d{2}$' then
          raise exception 'Publishing a stay requires check-in and check-out times.';
        end if;
        if not exists (
          select 1
          from jsonb_array_elements(coalesce(v_extras->'stay'->'options', '[]'::jsonb)) opt
          where coalesce(opt->>'archived', 'false') <> 'true'
            and nullif(trim(coalesce(opt->>'id', '')), '') is not null
        ) then
          raise exception 'Publishing several room types requires each listed room to have a price, guest capacity, and at least one bookable unit.';
        end if;
        if exists (
          select 1
          from jsonb_array_elements(coalesce(v_extras->'stay'->'options', '[]'::jsonb)) opt
          where coalesce(opt->>'archived', 'false') <> 'true'
            and (
              coalesce(opt->>'quantity', '') !~ '^[0-9]+$'
              or (opt->>'quantity')::int < 1
              or coalesce(opt->>'maxGuests', '') !~ '^[0-9]+$'
              or (opt->>'maxGuests')::int < 1
              or coalesce(opt->>'nightlyPrice', '') !~ '^[0-9]+(\.[0-9]+)?$'
              or (opt->>'nightlyPrice')::numeric <= 0
            )
        ) then
          raise exception 'Publishing several room types requires each listed room to have a price, guest capacity, and at least one bookable unit.';
        end if;
      elsif not public.listing_has_bookable_stay_surface(v_extras, new.price_starting_from) then
        raise exception 'Publishing a stay requires a nightly price, guest capacity, and check-in/check-out times.';
      end if;
      select exists (
        select 1
        from public.listing_stay_private p
        where p.listing_id = new.id
          and length(trim(coalesce(p.check_in_address, ''))) >= 1
      )
      into v_has_check_in_address;
      if not coalesce(v_has_check_in_address, false) then
        raise exception 'Publishing a stay requires a check-in address.';
      end if;
    else
      if not public.listing_has_bookable_tour_surface(v_extras, new.price_starting_from) then
        raise exception 'Publishing requires at least one bookable option with a ready schedule and price greater than zero (or a starting price when options are not used).';
      end if;
      if jsonb_typeof(v_opts) is distinct from 'array' or jsonb_array_length(v_opts) = 0 then
        if not public.listing_group_size_is_parseable(new.group_size) then
          raise exception 'Publishing without booking options requires a parseable group size (for example 1-8 guests).';
        end if;
        v_meet_len := length(trim(coalesce(new.meeting_point, '')));
        v_pickup_len := length(trim(coalesce(new.pickup_instructions, '')));
        if coalesce(v_meet_len, 0) + coalesce(v_pickup_len, 0) < 12 then
          raise exception 'Publishing without booking options requires meeting point and/or pickup instructions.';
        end if;
      end if;
    end if;
  end if;

  return new;
end;
$$;

comment on function public.enforce_listing_publish_content_minimums() is
  'Publish guard: city/country/hero + bookable surface while Live; short≥100 + full≥500 descriptions only on enter-published. Drafts writable. Does not unpublish.';

create table if not exists public.booking_stripe_reconcile_findings (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  code text not null,
  detail text,
  stripe_amount_minor integer,
  traverion_amount_minor integer,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint booking_stripe_reconcile_findings_code_chk check (
    code in (
      'currency_mismatch',
      'charge_amount_mismatch',
      'captured_amount_mismatch',
      'refund_amount_mismatch',
      'rounding_mismatch',
      'commission_mismatch',
      'supplier_earning_mismatch',
      'fee_mismatch',
      'transfer_mismatch',
      'reversal_mismatch'
    )
  )
);

create unique index if not exists booking_stripe_reconcile_findings_open_uidx
  on public.booking_stripe_reconcile_findings (booking_id, code)
  where resolved_at is null;

alter table public.booking_stripe_reconcile_findings enable row level security;
revoke all on table public.booking_stripe_reconcile_findings from public, anon, authenticated;
grant select, insert, update, delete on table public.booking_stripe_reconcile_findings to service_role;

comment on table public.booking_stripe_reconcile_findings is
  'Open Stripe-to-ledger discrepancies. An unresolved row blocks payout inclusion until resolved_at is set.';
create or replace function public.booking_payout_include_blocked_reasons(p_booking_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reasons text[] := array[]::text[];
  v_pay text;
  v_status text;
  v_fulfill text;
  v_supplier_id uuid;
  v_flags jsonb;
  v_flag text;
  v_is_tour boolean;
  v_retained boolean;
begin
  select
    lower(trim(coalesce(b.payment_status, ''))),
    lower(trim(coalesce(b.status, ''))),
    lower(trim(coalesce(b.service_fulfillment_status, ''))),
    l.supplier_id,
    public.booking_is_tour(b.id),
    public.booking_is_supplier_retained_cancel(b.id)
  into v_pay, v_status, v_fulfill, v_supplier_id, v_is_tour, v_retained
  from public.bookings b
  join public.listings l on l.id = b.listing_id
  where b.id = p_booking_id;

  if not found then
    return array['booking_not_found'];
  end if;

  if public.booking_blocks_payout_eligibility(p_booking_id) then
    v_reasons := array_append(v_reasons, 'blocked_by_policy');
  end if;

  if v_status = 'cancelled' and not coalesce(v_retained, false) then
    v_reasons := array_append(v_reasons, 'booking_cancelled');
  end if;
  if v_status = 'no_show' or v_fulfill = 'no_show' then
    v_reasons := array_append(v_reasons, 'no_show');
  end if;
  if v_fulfill = 'disputed' then
    v_reasons := array_append(v_reasons, 'fulfillment_disputed');
  end if;

  if v_pay = '' then
    v_reasons := array_append(v_reasons, 'payment_unknown');
  elsif v_pay = 'refunded' then
    v_reasons := array_append(v_reasons, 'payment_refunded');
  elsif v_pay not in ('paid', 'complete', 'succeeded') then
    v_reasons := array_append(v_reasons, 'payment_not_confirmed');
  end if;

  if v_supplier_id is null
     or not exists (select 1 from public.supplier_profiles sp where sp.id = v_supplier_id) then
    v_reasons := array_append(v_reasons, 'invalid_supplier');
  end if;

  -- Tours require fulfillment attestation unless supplier-retained cancel (no service to attest).
  if coalesce(v_is_tour, false) and not coalesce(v_retained, false) then
    if v_fulfill is distinct from 'completed' then
      v_reasons := array_append(v_reasons, 'tour_fulfillment_not_attested');
      if v_fulfill is null or v_fulfill = '' or v_fulfill = 'scheduled' then
        v_reasons := array_append(v_reasons, 'missing_policy_inferred_completion_disabled');
      end if;
    end if;
  end if;

  v_flags := public.booking_ledger_reconcile_flags(p_booking_id);
  if jsonb_array_length(coalesce(v_flags, '[]'::jsonb)) > 0 then
    v_reasons := array_append(v_reasons, 'unreconciled');
    for v_flag in select jsonb_array_elements_text(v_flags)
    loop
      if not (v_flag = any (v_reasons)) then
        v_reasons := array_append(v_reasons, v_flag);
      end if;
    end loop;
  end if;

  if exists (
    select 1
    from public.booking_stripe_reconcile_findings f
    where f.booking_id = p_booking_id
      and f.resolved_at is null
  ) then
    if not ('stripe_discrepancy' = any (v_reasons)) then
      v_reasons := array_append(v_reasons, 'stripe_discrepancy');
    end if;
  end if;

  return v_reasons;
end;
$$;

revoke all on function public.booking_payout_include_blocked_reasons(uuid) from public;
revoke all on function public.booking_payout_include_blocked_reasons(uuid) from anon, authenticated;
grant execute on function public.booking_payout_include_blocked_reasons(uuid) to service_role;

