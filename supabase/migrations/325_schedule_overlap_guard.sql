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
