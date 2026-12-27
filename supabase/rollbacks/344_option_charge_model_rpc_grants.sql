-- Rollback for 344_option_charge_model_rpc_grants.sql
-- Restores the 343 occupancy helper and removes authenticated EXECUTE on the
-- pricing-model helper functions. Does not rewrite listing_extras.

REVOKE ALL ON FUNCTION public.listing_option_resolved_charge_model(jsonb) FROM authenticated;
REVOKE ALL ON FUNCTION public.reset_schedule_for_charge_model_change(jsonb, text) FROM authenticated;
REVOKE ALL ON FUNCTION public.option_has_upcoming_charge_model_commitments(uuid, text) FROM authenticated;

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
