-- Option-level pricing model changes and per-group departure inventory.
-- Does not rewrite existing supplier configurations.
-- Does not change commission, Stripe, payouts, or financial gates.
--
-- Rollback: supabase/rollbacks/343_option_charge_model_and_group_inventory.sql

CREATE OR REPLACE FUNCTION public.listing_option_resolved_charge_model(p_opt jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_opt->>'chargeModel' IN ('per_person', 'flat_group') THEN p_opt->>'chargeModel'
    WHEN coalesce((p_opt->>'isPrivate')::boolean, false)
      AND p_opt->>'privatePricing' = 'flat_group' THEN 'flat_group'
    WHEN coalesce((p_opt->>'isPrivate')::boolean, false)
      AND p_opt->>'privatePricing' = 'per_person' THEN 'per_person'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.reset_schedule_for_charge_model_change(
  p_sch jsonb,
  p_next_model text
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_out jsonb := coalesce(p_sch, '{}'::jsonb);
BEGIN
  v_out := v_out
    || jsonb_build_object(
      'status', 'draft',
      'pricingMode', 'uniform',
      'priceUsd', 0,
      'minPersons', 1,
      'maxPersons', 0,
      'maxSpotsPerSlot', 0,
      'needsConfiguration', true,
      'isPrivate', p_next_model = 'flat_group'
    );
  v_out := v_out - 'priceCategories' - 'maxGroupsPerSlot';
  IF p_next_model = 'flat_group' THEN
    v_out := v_out || jsonb_build_object(
      'privatePricing', 'flat_group',
      'privateGroupPriceUsd', 0
    );
  ELSE
    v_out := v_out - 'privatePricing' - 'privateGroupPriceUsd';
    v_out := jsonb_set(v_out, '{isPrivate}', 'false'::jsonb, true);
  END IF;
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.option_has_upcoming_charge_model_commitments(
  p_listing_id uuid,
  p_option_id text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE b.listing_id = p_listing_id
      AND b.booking_date >= (CURRENT_DATE)
      AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at)
      AND (
        nullif(trim(coalesce(b.booking_option_id, '')), '') = p_option_id
        OR nullif(trim(coalesce(b.purchase_snapshot->>'optionId', '')), '') = p_option_id
        OR nullif(trim(coalesce(b.purchase_snapshot->>'variantId', '')), '') = p_option_id
      )
  );
$$;

REVOKE ALL ON FUNCTION public.option_has_upcoming_charge_model_commitments(uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.change_listing_option_charge_model(
  p_listing_id uuid,
  p_option_id text,
  p_next_model text,
  p_expected_model text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_listing public.listings%ROWTYPE;
  v_extras jsonb;
  v_opts jsonb;
  v_new_opts jsonb := '[]'::jsonb;
  v_opt jsonb;
  v_found boolean := false;
  v_current text;
  v_schedules jsonb;
  v_new_schedules jsonb;
  v_sch jsonb;
  v_option_id text := nullif(trim(coalesce(p_option_id, '')), '');
BEGIN
  IF p_listing_id IS NULL OR v_option_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'blocked', false, 'error', 'Listing and option are required.');
  END IF;
  IF p_next_model NOT IN ('per_person', 'flat_group') THEN
    RETURN jsonb_build_object('ok', false, 'blocked', false, 'error', 'Choose per person or per group.');
  END IF;

  SELECT * INTO v_listing
  FROM public.listings
  WHERE id = p_listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'blocked', false, 'error', 'Listing was not found.');
  END IF;

  IF NOT public.is_supplier_account_side(v_listing.supplier_id) THEN
    RETURN jsonb_build_object('ok', false, 'blocked', false, 'error', 'You cannot edit this listing.');
  END IF;

  v_extras := coalesce(v_listing.listing_extras, '{}'::jsonb);
  IF jsonb_typeof(v_extras->'bookingOptions') <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'blocked', false, 'error', 'This listing has no options.');
  END IF;

  FOR v_opt IN SELECT value FROM jsonb_array_elements(v_extras->'bookingOptions')
  LOOP
    IF nullif(trim(coalesce(v_opt->>'id', '')), '') = v_option_id THEN
      v_found := true;
      v_current := public.listing_option_resolved_charge_model(v_opt);
      IF p_expected_model IS NOT NULL
        AND nullif(trim(p_expected_model), '') IS NOT NULL
        AND v_current IS DISTINCT FROM p_expected_model THEN
        RETURN jsonb_build_object(
          'ok', false,
          'blocked', false,
          'error', 'This option changed in another session. Reload and try again.'
        );
      END IF;
      IF v_current IS NOT DISTINCT FROM p_next_model THEN
        RETURN jsonb_build_object('ok', true);
      END IF;
      IF public.option_has_upcoming_charge_model_commitments(p_listing_id, v_option_id) THEN
        RETURN jsonb_build_object(
          'ok', false,
          'blocked', true,
          'error', 'This option has upcoming reservations that use its current pricing model. Create a duplicate option to use a different pricing model without affecting existing bookings.'
        );
      END IF;

      v_schedules := CASE
        WHEN jsonb_typeof(v_opt->'schedules') = 'array' THEN v_opt->'schedules'
        ELSE '[]'::jsonb
      END;
      v_new_schedules := '[]'::jsonb;
      FOR v_sch IN SELECT value FROM jsonb_array_elements(v_schedules)
      LOOP
        v_new_schedules := v_new_schedules || jsonb_build_array(
          public.reset_schedule_for_charge_model_change(v_sch, p_next_model)
        );
      END LOOP;

      v_opt := v_opt
        || jsonb_build_object(
          'chargeModel', p_next_model,
          'pricingMode', 'uniform',
          'priceUsd', 0,
          'minPersons', 1,
          'maxPersons', 0,
          'maxSpotsPerSlot', 0,
          'isPrivate', p_next_model = 'flat_group'
        );
      v_opt := v_opt - 'priceCategories' - 'maxGroupsPerSlot';
      IF p_next_model = 'flat_group' THEN
        v_opt := v_opt || jsonb_build_object(
          'privatePricing', 'flat_group',
          'privateGroupPriceUsd', 0
        );
      ELSE
        v_opt := v_opt - 'privatePricing' - 'privateGroupPriceUsd';
      END IF;
      IF jsonb_array_length(v_schedules) > 0 THEN
        v_opt := jsonb_set(v_opt, '{schedules}', v_new_schedules, true);
      END IF;
    END IF;
    v_new_opts := v_new_opts || jsonb_build_array(v_opt);
  END LOOP;

  IF NOT v_found THEN
    RETURN jsonb_build_object('ok', false, 'blocked', false, 'error', 'Option was not found.');
  END IF;

  UPDATE public.listings
  SET listing_extras = jsonb_set(v_extras, '{bookingOptions}', v_new_opts, true),
      updated_at = now()
  WHERE id = p_listing_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.change_listing_option_charge_model(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.change_listing_option_charge_model(uuid, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.change_listing_option_charge_model(uuid, text, text, text) IS
  'Atomically change an option pricing model, reset incompatible schedule prices and capacity, and block the change when upcoming reservations or holds exist.';

REVOKE ALL ON FUNCTION public.listing_option_resolved_charge_model(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_schedule_for_charge_model_change(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.listing_option_resolved_charge_model(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reset_schedule_for_charge_model_change(jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.option_has_upcoming_charge_model_commitments(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.listings_guard_option_charge_model_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_opts jsonb;
  v_new_opts jsonb;
  v_new_opt jsonb;
  v_old_opt jsonb;
  v_old_model text;
  v_new_model text;
  v_option_id text;
  v_sch jsonb;
  v_ready boolean;
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF NEW.listing_extras IS NOT DISTINCT FROM OLD.listing_extras THEN
    RETURN NEW;
  END IF;
  IF coalesce(NEW.listing_extras->>'inventoryFamily', '') IN ('stay', 'rental') THEN
    RETURN NEW;
  END IF;

  v_old_opts := coalesce(OLD.listing_extras->'bookingOptions', '[]'::jsonb);
  v_new_opts := coalesce(NEW.listing_extras->'bookingOptions', '[]'::jsonb);
  IF jsonb_typeof(v_new_opts) <> 'array' THEN
    RETURN NEW;
  END IF;

  FOR v_new_opt IN SELECT value FROM jsonb_array_elements(v_new_opts)
  LOOP
    v_option_id := nullif(trim(coalesce(v_new_opt->>'id', '')), '');
    IF v_option_id IS NULL THEN
      CONTINUE;
    END IF;
    SELECT value INTO v_old_opt
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_old_opts) = 'array' THEN v_old_opts ELSE '[]'::jsonb END)
    WHERE nullif(trim(coalesce(value->>'id', '')), '') = v_option_id
    LIMIT 1;
    IF v_old_opt IS NULL THEN
      CONTINUE;
    END IF;
    v_old_model := public.listing_option_resolved_charge_model(v_old_opt);
    v_new_model := public.listing_option_resolved_charge_model(v_new_opt);
    IF v_old_model IS NULL OR v_new_model IS NULL OR v_old_model IS NOT DISTINCT FROM v_new_model THEN
      CONTINUE;
    END IF;
    IF public.option_has_upcoming_charge_model_commitments(NEW.id, v_option_id) THEN
      RAISE EXCEPTION 'This option has upcoming reservations that use its current pricing model. Create a duplicate option to use a different pricing model without affecting existing bookings.';
    END IF;
    IF jsonb_typeof(v_new_opt->'schedules') = 'array' THEN
      FOR v_sch IN SELECT value FROM jsonb_array_elements(v_new_opt->'schedules')
      LOOP
        v_ready := coalesce(v_sch->>'status', '') = 'ready'
          AND coalesce((v_sch->>'needsConfiguration')::boolean, false) IS NOT TRUE
          AND (
            coalesce((v_sch->>'priceUsd')::numeric, 0) > 0
            OR coalesce((v_sch->>'privateGroupPriceUsd')::numeric, 0) > 0
            OR coalesce((v_sch->>'maxSpotsPerSlot')::numeric, 0) >= 1
          );
        IF v_ready THEN
          RAISE EXCEPTION 'Changing the pricing model must reset schedule prices and capacity before those schedules can sell again.';
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.listings_guard_option_charge_model_change() FROM PUBLIC;

DROP TRIGGER IF EXISTS listings_guard_option_charge_model_change_trg ON public.listings;
CREATE TRIGGER listings_guard_option_charge_model_change_trg
  BEFORE UPDATE OF listing_extras ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.listings_guard_option_charge_model_change();

CREATE OR REPLACE FUNCTION public.schedule_is_sellable(p_sch jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(p_sch->>'status', '') = 'ready'
    AND coalesce((p_sch->>'needsConfiguration')::boolean, false) IS NOT TRUE;
$$;

CREATE OR REPLACE FUNCTION public.assert_flat_group_departure_inventory(
  p_listing_id uuid,
  p_check_in date,
  p_start_time time,
  p_booking_option_id text,
  p_exclude_booking_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_option_id text := nullif(trim(coalesce(p_booking_option_id, '')), '');
  v_slot_hm text := public.normalize_tour_start_time_hm(p_start_time);
  v_weekday_idx integer := (EXTRACT(ISODOW FROM p_check_in)::int) - 1;
  v_model text;
  v_max_groups integer;
  v_occupied_groups integer;
  v_needs boolean := false;
BEGIN
  IF v_option_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    public.listing_option_resolved_charge_model(opt),
    CASE
      WHEN jsonb_typeof(sch->'maxGroupsPerSlot') = 'number'
        AND (sch->>'maxGroupsPerSlot')::int >= 1
      THEN (sch->>'maxGroupsPerSlot')::int
      WHEN jsonb_typeof(opt->'maxGroupsPerSlot') = 'number'
        AND (opt->>'maxGroupsPerSlot')::int >= 1
      THEN (opt->>'maxGroupsPerSlot')::int
      ELSE NULL
    END,
    coalesce((sch->>'needsConfiguration')::boolean, false)
  INTO v_model, v_max_groups, v_needs
  FROM public.listings l
  CROSS JOIN LATERAL jsonb_array_elements(
    coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
  ) opt
  CROSS JOIN LATERAL jsonb_array_elements(
    coalesce(opt->'schedules', '[]'::jsonb)
  ) sch
  WHERE l.id = p_listing_id
    AND nullif(trim(coalesce(opt->>'id', '')), '') = v_option_id
    AND public.schedule_is_sellable(sch)
    AND nullif(trim(coalesce(sch->>'availabilityDateFrom', '')), '') IS NOT NULL
    AND (nullif(trim(sch->>'availabilityDateFrom'), ''))::date <= p_check_in
    AND coalesce(nullif(sch->>'availabilityDateTo', ''), '9999-12-31')::date >= p_check_in
    AND jsonb_typeof(sch->'weekdays') = 'array'
    AND jsonb_array_length(sch->'weekdays') >= 7
    AND (sch->'weekdays'->v_weekday_idx) = 'true'::jsonb
    AND (
      v_slot_hm IS NULL
      OR public.schedule_offers_departure_hm(sch, v_weekday_idx, v_slot_hm, opt->>'startMode')
    )
  ORDER BY 1
  LIMIT 1;

  IF v_needs THEN
    RAISE EXCEPTION 'This schedule is not available to book.';
  END IF;

  IF v_model IS DISTINCT FROM 'flat_group' OR v_max_groups IS NULL THEN
    RETURN;
  END IF;

  SELECT count(*)::int
    INTO v_occupied_groups
  FROM public.bookings b
  WHERE b.listing_id = p_listing_id
    AND b.booking_date = p_check_in
    AND (p_exclude_booking_id IS NULL OR b.id <> p_exclude_booking_id)
    AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at)
    AND (
      v_slot_hm IS NULL
      OR public.booking_inventory_start_time_hm(b.purchase_snapshot, b.start_time) = v_slot_hm
    )
    AND (
      nullif(trim(coalesce(b.booking_option_id, '')), '') = v_option_id
      OR nullif(trim(coalesce(b.purchase_snapshot->>'optionId', '')), '') = v_option_id
      OR nullif(trim(coalesce(b.purchase_snapshot->>'variantId', '')), '') = v_option_id
    );

  IF coalesce(v_occupied_groups, 0) >= v_max_groups THEN
    RAISE EXCEPTION 'Not enough capacity left for this departure.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_flat_group_departure_inventory(uuid, date, time, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assert_flat_group_departure_inventory(uuid, date, time, text, uuid) TO service_role;

ALTER FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text)
  RENAME TO assert_checkout_inventory_capacity_v324;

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
BEGIN
  PERFORM public.assert_checkout_inventory_capacity_v324(
    p_listing_id,
    p_check_in,
    p_guests,
    p_check_out,
    p_exclude_booking_id,
    p_start_time,
    p_booking_option_id
  );

  IF p_check_out IS NOT NULL AND p_check_out > p_check_in THEN
    RETURN;
  END IF;

  IF p_booking_option_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.listings l
    CROSS JOIN LATERAL jsonb_array_elements(
      coalesce(l.listing_extras->'bookingOptions', '[]'::jsonb)
    ) opt
    CROSS JOIN LATERAL jsonb_array_elements(
      coalesce(opt->'schedules', '[]'::jsonb)
    ) sch
    WHERE l.id = p_listing_id
      AND nullif(trim(coalesce(opt->>'id', '')), '') = nullif(trim(p_booking_option_id), '')
      AND coalesce((sch->>'needsConfiguration')::boolean, false) IS TRUE
      AND coalesce(sch->>'status', '') = 'ready'
  ) THEN
    RAISE EXCEPTION 'This schedule is not available to book.';
  END IF;

  PERFORM public.assert_flat_group_departure_inventory(
    p_listing_id,
    p_check_in,
    p_start_time,
    p_booking_option_id,
    p_exclude_booking_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text) TO service_role;

COMMENT ON FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text) IS
  'Stay nights + tour slots. Rejects incomplete schedules and enforces per-group departure inventory when maxGroupsPerSlot is set.';
