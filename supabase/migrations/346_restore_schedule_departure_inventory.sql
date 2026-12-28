-- Repair production checkout inventory after 343 landed without 323/324/325.
-- Restores weekday departure matching, schedule-owned capacity, and overlap guards.
-- Does not change commission, Stripe, payouts, checkout mode, or financial gates.
--
-- Rollback: supabase/rollbacks/346_restore_schedule_departure_inventory.sql

-- Schedule-owned departure capacity.
-- Existing schedules that omitted seats inherit the current option capacity so availability stays unchanged.
-- Stored schedule seats are never overwritten.
-- Does not change commission, Stripe, payouts, or financial gates.

CREATE OR REPLACE FUNCTION public.inherit_missing_schedule_capacity(p_extras jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_opts jsonb;
  v_new_opts jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_schedules jsonb;
  v_new_schedules jsonb;
  v_sch jsonb;
  v_option_spots integer;
  v_option_min integer;
  v_option_max integer;
  v_option_groups integer;
BEGIN
  IF p_extras IS NULL OR jsonb_typeof(p_extras->'bookingOptions') <> 'array' THEN
    RETURN p_extras;
  END IF;

  FOR v_opt IN SELECT value FROM jsonb_array_elements(p_extras->'bookingOptions')
  LOOP
    IF jsonb_typeof(v_opt->'schedules') = 'array' THEN
      v_option_spots := CASE
        WHEN jsonb_typeof(v_opt->'maxSpotsPerSlot') = 'number'
          AND (v_opt->>'maxSpotsPerSlot')::numeric >= 1
        THEN floor((v_opt->>'maxSpotsPerSlot')::numeric)::int
        ELSE NULL
      END;
      v_option_min := CASE
        WHEN jsonb_typeof(v_opt->'minPersons') = 'number'
          AND (v_opt->>'minPersons')::numeric >= 1
        THEN floor((v_opt->>'minPersons')::numeric)::int
        ELSE NULL
      END;
      v_option_max := CASE
        WHEN jsonb_typeof(v_opt->'maxPersons') = 'number'
          AND (v_opt->>'maxPersons')::numeric >= 1
        THEN floor((v_opt->>'maxPersons')::numeric)::int
        ELSE NULL
      END;
      v_option_groups := CASE
        WHEN jsonb_typeof(v_opt->'maxGroupsPerSlot') = 'number'
          AND (v_opt->>'maxGroupsPerSlot')::numeric >= 1
        THEN floor((v_opt->>'maxGroupsPerSlot')::numeric)::int
        ELSE NULL
      END;

      v_new_schedules := '[]'::jsonb;
      FOR v_sch IN SELECT value FROM jsonb_array_elements(v_opt->'schedules')
      LOOP
        IF v_option_spots IS NOT NULL AND (
          coalesce(jsonb_typeof(v_sch->'maxSpotsPerSlot'), '') <> 'number'
          OR coalesce((v_sch->>'maxSpotsPerSlot')::numeric, 0) < 1
        ) THEN
          v_sch := jsonb_set(v_sch, '{maxSpotsPerSlot}', to_jsonb(v_option_spots), true);
        END IF;
        IF v_option_min IS NOT NULL AND (
          coalesce(jsonb_typeof(v_sch->'minPersons'), '') <> 'number'
          OR coalesce((v_sch->>'minPersons')::numeric, 0) < 1
        ) THEN
          v_sch := jsonb_set(v_sch, '{minPersons}', to_jsonb(v_option_min), true);
        END IF;
        IF v_option_max IS NOT NULL AND (
          coalesce(jsonb_typeof(v_sch->'maxPersons'), '') <> 'number'
          OR coalesce((v_sch->>'maxPersons')::numeric, 0) < 1
        ) THEN
          v_sch := jsonb_set(v_sch, '{maxPersons}', to_jsonb(v_option_max), true);
        END IF;
        IF v_option_groups IS NOT NULL AND (
          coalesce(jsonb_typeof(v_sch->'maxGroupsPerSlot'), '') <> 'number'
          OR coalesce((v_sch->>'maxGroupsPerSlot')::numeric, 0) < 1
        ) THEN
          v_sch := jsonb_set(v_sch, '{maxGroupsPerSlot}', to_jsonb(v_option_groups), true);
        END IF;
        v_new_schedules := v_new_schedules || jsonb_build_array(v_sch);
      END LOOP;
      v_opt := jsonb_set(v_opt, '{schedules}', v_new_schedules, true);
    END IF;
    v_new_opts := v_new_opts || jsonb_build_array(v_opt);
  END LOOP;

  RETURN jsonb_set(p_extras, '{bookingOptions}', v_new_opts, true);
END;
$$;

REVOKE ALL ON FUNCTION public.inherit_missing_schedule_capacity(jsonb) FROM PUBLIC;

UPDATE public.listings
SET listing_extras = public.inherit_missing_schedule_capacity(listing_extras)
WHERE listing_extras IS NOT NULL
  AND listing_extras ? 'bookingOptions'
  AND listing_extras IS DISTINCT FROM public.inherit_missing_schedule_capacity(listing_extras);

CREATE OR REPLACE FUNCTION public.schedule_offers_departure_hm(
  p_schedule jsonb,
  p_weekday_idx integer,
  p_slot_hm text,
  p_start_mode text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_slot_hm IS NULL THEN true
    WHEN p_weekday_idx IS NULL OR p_weekday_idx < 0 OR p_weekday_idx > 6 THEN false
    WHEN lower(coalesce(p_start_mode, '')) = 'flexible' THEN
      (p_schedule->'weekdays'->p_weekday_idx) = 'true'::jsonb
      AND p_slot_hm = '00:00'
    WHEN jsonb_typeof(p_schedule->'weekdayStartTimes') = 'array'
      AND jsonb_array_length(p_schedule->'weekdayStartTimes') >= 7
    THEN EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(
        CASE
          WHEN jsonb_typeof(p_schedule->'weekdayStartTimes'->p_weekday_idx) = 'array'
          THEN p_schedule->'weekdayStartTimes'->p_weekday_idx
          ELSE '[]'::jsonb
        END
      ) AS t(hm)
      WHERE public.normalize_tour_start_time_hm(t.hm) = p_slot_hm
    )
    ELSE public.normalize_tour_start_time_hm(p_schedule->>'startTime') = p_slot_hm
  END;
$$;

REVOKE ALL ON FUNCTION public.schedule_offers_departure_hm(jsonb, integer, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.assert_checkout_inventory_capacity_v324(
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
      SELECT coalesce(
        CASE
          WHEN jsonb_typeof(sch->'maxSpotsPerSlot') = 'number'
            AND (sch->>'maxSpotsPerSlot')::int >= 1
          THEN (sch->>'maxSpotsPerSlot')::int
        END,
        CASE
          WHEN jsonb_typeof(opt->'maxSpotsPerSlot') = 'number'
            AND (opt->>'maxSpotsPerSlot')::int >= 1
          THEN (opt->>'maxSpotsPerSlot')::int
        END
      ) AS spots
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(opt->'schedules', '[]'::jsonb)
      ) sch
      WHERE l.id = p_listing_id
        AND (
          (
            jsonb_typeof(sch->'maxSpotsPerSlot') = 'number'
            AND (sch->>'maxSpotsPerSlot')::int >= 1
          )
          OR (
            jsonb_typeof(opt->'maxSpotsPerSlot') = 'number'
            AND (opt->>'maxSpotsPerSlot')::int >= 1
          )
        )
        AND (sch->>'status') = 'ready'
        AND public.schedule_offers_departure_hm(sch, v_weekday_idx, v_slot_hm, opt->>'startMode')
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
      SELECT coalesce(
        CASE
          WHEN jsonb_typeof(sch->'maxSpotsPerSlot') = 'number'
            AND (sch->>'maxSpotsPerSlot')::int >= 1
          THEN (sch->>'maxSpotsPerSlot')::int
        END,
        CASE
          WHEN jsonb_typeof(opt->'maxSpotsPerSlot') = 'number'
            AND (opt->>'maxSpotsPerSlot')::int >= 1
          THEN (opt->>'maxSpotsPerSlot')::int
        END
      ) AS spots
      FROM public.listings l
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
      ) opt
      CROSS JOIN LATERAL jsonb_array_elements(
        coalesce(opt->'schedules', '[]'::jsonb)
      ) sch
      WHERE l.id = p_listing_id
        AND (
          (
            jsonb_typeof(sch->'maxSpotsPerSlot') = 'number'
            AND (sch->>'maxSpotsPerSlot')::int >= 1
          )
          OR (
            jsonb_typeof(opt->'maxSpotsPerSlot') = 'number'
            AND (opt->>'maxSpotsPerSlot')::int >= 1
          )
        )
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
          WHEN jsonb_typeof(opt->'minPersons') = 'number'
            AND (opt->>'minPersons')::numeric >= 1
          THEN floor((opt->>'minPersons')::numeric)::int
          ELSE 1
        END,
        CASE
          WHEN jsonb_typeof(sch->'maxPersons') = 'number'
            AND (sch->>'maxPersons')::numeric >= 1
          THEN floor((sch->>'maxPersons')::numeric)::int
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
          OR public.schedule_offers_departure_hm(sch, v_weekday_idx, v_slot_hm, opt->>'startMode')
        )
      ORDER BY
        CASE
          WHEN v_slot_hm IS NOT NULL
            AND public.schedule_offers_departure_hm(sch, v_weekday_idx, v_slot_hm, opt->>'startMode')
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

COMMENT ON FUNCTION public.assert_checkout_inventory_capacity_v324(uuid, date, integer, date, uuid, time, text) IS
  'Stay nights + tour slots. Schedule seats are authoritative; option seats are inherited only when a matching schedule omitted capacity.';

REVOKE ALL ON FUNCTION public.assert_checkout_inventory_capacity_v324(uuid, date, integer, date, uuid, time, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assert_checkout_inventory_capacity_v324(uuid, date, integer, date, uuid, time, text) TO service_role;

-- Reject listing_extras writes that leave two ready schedules sharing a date and departure time.
-- Draft rows are ignored so suppliers can duplicate and edit before finishing.
-- Overlapping date ranges remain allowed when departure times do not conflict.

CREATE OR REPLACE FUNCTION public.schedule_departure_times_on_weekday(
  p_schedule jsonb,
  p_weekday_idx integer,
  p_start_mode text DEFAULT NULL
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_times text[] := ARRAY[]::text[];
  v_hm text;
BEGIN
  IF p_weekday_idx IS NULL OR p_weekday_idx < 0 OR p_weekday_idx > 6 THEN
    RETURN v_times;
  END IF;
  IF lower(coalesce(p_start_mode, '')) = 'flexible' THEN
    IF (p_schedule->'weekdays'->p_weekday_idx) = 'true'::jsonb THEN
      RETURN ARRAY['00:00'];
    END IF;
    RETURN v_times;
  END IF;
  IF jsonb_typeof(p_schedule->'weekdayStartTimes') = 'array'
     AND jsonb_array_length(p_schedule->'weekdayStartTimes') >= 7 THEN
    FOR v_hm IN
      SELECT public.normalize_tour_start_time_hm(t.hm)
      FROM jsonb_array_elements_text(
        CASE
          WHEN jsonb_typeof(p_schedule->'weekdayStartTimes'->p_weekday_idx) = 'array'
          THEN p_schedule->'weekdayStartTimes'->p_weekday_idx
          ELSE '[]'::jsonb
        END
      ) AS t(hm)
    LOOP
      IF v_hm IS NOT NULL AND NOT v_hm = ANY (v_times) THEN
        v_times := array_append(v_times, v_hm);
      END IF;
    END LOOP;
    RETURN v_times;
  END IF;
  IF (p_schedule->'weekdays'->p_weekday_idx) = 'true'::jsonb THEN
    v_hm := public.normalize_tour_start_time_hm(p_schedule->>'startTime');
    IF v_hm IS NOT NULL THEN
      RETURN ARRAY[v_hm];
    END IF;
  END IF;
  RETURN v_times;
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_departure_times_on_weekday(jsonb, integer, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.listing_ready_schedule_overlap_message(p_extras jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_opt jsonb;
  v_a jsonb;
  v_b jsonb;
  v_start_mode text;
  v_from_a date;
  v_from_b date;
  v_to_a date;
  v_to_b date;
  v_overlap_from date;
  v_overlap_to date;
  v_weekday integer;
  v_day date;
  v_time text;
  v_times_a text[];
  v_times_b text[];
  v_name text;
  v_span text;
BEGIN
  IF p_extras IS NULL OR jsonb_typeof(p_extras->'bookingOptions') <> 'array' THEN
    RETURN NULL;
  END IF;

  FOR v_opt IN
    SELECT value FROM jsonb_array_elements(p_extras->'bookingOptions')
  LOOP
    IF jsonb_typeof(v_opt->'schedules') <> 'array' THEN
      CONTINUE;
    END IF;
    IF jsonb_array_length(v_opt->'schedules') > 24 THEN
      RETURN 'This option already has 24 schedules.';
    END IF;
    v_start_mode := v_opt->>'startMode';

    FOR v_a IN
      SELECT value
      FROM jsonb_array_elements(v_opt->'schedules')
      WHERE (value->>'status') = 'ready'
    LOOP
      IF coalesce(v_a->>'availabilityDateFrom', '') !~ '^\d{4}-\d{2}-\d{2}' THEN
        CONTINUE;
      END IF;
      v_from_a := left(v_a->>'availabilityDateFrom', 10)::date;
      IF coalesce(v_a->>'availabilityDateTo', '') ~ '^\d{4}-\d{2}-\d{2}' THEN
        v_to_a := left(v_a->>'availabilityDateTo', 10)::date;
      ELSE
        v_to_a := DATE '9999-12-31';
      END IF;

      FOR v_b IN
        SELECT value
        FROM jsonb_array_elements(v_opt->'schedules')
        WHERE (value->>'status') = 'ready'
          AND coalesce(value->>'id', '') > coalesce(v_a->>'id', '')
      LOOP
        IF coalesce(v_b->>'availabilityDateFrom', '') !~ '^\d{4}-\d{2}-\d{2}' THEN
          CONTINUE;
        END IF;
        v_from_b := left(v_b->>'availabilityDateFrom', 10)::date;
        IF coalesce(v_b->>'availabilityDateTo', '') ~ '^\d{4}-\d{2}-\d{2}' THEN
          v_to_b := left(v_b->>'availabilityDateTo', 10)::date;
        ELSE
          v_to_b := DATE '9999-12-31';
        END IF;
        IF v_from_a > v_to_b OR v_from_b > v_to_a THEN
          CONTINUE;
        END IF;
        v_overlap_from := GREATEST(v_from_a, v_from_b);
        v_overlap_to := LEAST(v_to_a, v_to_b);

        FOR v_weekday IN 0..6 LOOP
          IF v_overlap_to - v_overlap_from < 6 THEN
            SELECT min(d)::date
              INTO v_day
            FROM generate_series(v_overlap_from, v_overlap_to, interval '1 day') AS d
            WHERE (EXTRACT(ISODOW FROM d)::int - 1) = v_weekday;
            IF v_day IS NULL THEN
              CONTINUE;
            END IF;
          END IF;
          v_times_a := public.schedule_departure_times_on_weekday(v_a, v_weekday, v_start_mode);
          v_times_b := public.schedule_departure_times_on_weekday(v_b, v_weekday, v_start_mode);
          FOREACH v_time IN ARRAY v_times_a LOOP
            IF v_time = ANY (v_times_b) THEN
              v_name := nullif(trim(coalesce(v_b->>'name', '')), '');
              IF v_overlap_to >= DATE '9999-12-31' THEN
                v_span := to_char(v_overlap_from, 'FMDD Mon YYYY');
              ELSIF v_overlap_from = v_overlap_to THEN
                v_span := to_char(v_overlap_from, 'FMDD Mon YYYY');
              ELSE
                v_span := to_char(v_overlap_from, 'FMDD Mon YYYY') || '–' || to_char(v_overlap_to, 'FMDD Mon YYYY');
              END IF;
              RETURN format(
                'This overlaps %s from %s at %s. Change the dates or departure time so the two schedules do not share that slot.',
                CASE WHEN v_name IS NULL THEN 'another schedule' ELSE format('your “%s” schedule', v_name) END,
                v_span,
                v_time
              );
            END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.listing_ready_schedule_overlap_message(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.listings_reject_overlapping_ready_schedules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_message text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.listing_extras IS NOT DISTINCT FROM OLD.listing_extras THEN
    RETURN NEW;
  END IF;
  IF coalesce(NEW.listing_extras->>'inventoryFamily', '') IN ('stay', 'rental') THEN
    RETURN NEW;
  END IF;
  v_message := public.listing_ready_schedule_overlap_message(NEW.listing_extras);
  IF v_message IS NOT NULL THEN
    RAISE EXCEPTION '%', v_message;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.listings_reject_overlapping_ready_schedules() FROM PUBLIC;

DROP TRIGGER IF EXISTS listings_reject_overlapping_ready_schedules_trg ON public.listings;
CREATE TRIGGER listings_reject_overlapping_ready_schedules_trg
  BEFORE INSERT OR UPDATE OF listing_extras ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.listings_reject_overlapping_ready_schedules();

COMMENT ON FUNCTION public.listings_reject_overlapping_ready_schedules() IS
  'Reject listing_extras writes that leave two ready tour schedules sharing a weekday departure time on overlapping dates.';
