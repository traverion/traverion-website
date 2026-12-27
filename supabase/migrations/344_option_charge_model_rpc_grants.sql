-- Grant the helper functions used by the invoker pricing-model RPC.
-- 343 created those helpers without EXECUTE for authenticated, so suppliers
-- received "permission denied for function listing_option_resolved_charge_model".
-- Does not rewrite listing_extras or existing supplier configurations.
--
-- Rollback: supabase/rollbacks/344_option_charge_model_rpc_grants.sql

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
    FROM public.listings l
    JOIN public.bookings b ON b.listing_id = l.id
    WHERE l.id = p_listing_id
      AND public.is_supplier_account_side(l.supplier_id)
      AND b.booking_date >= (CURRENT_DATE)
      AND public.booking_occupies_inventory(b.status, b.payment_status, b.hold_expires_at, b.created_at)
      AND (
        nullif(trim(coalesce(b.booking_option_id, '')), '') = p_option_id
        OR nullif(trim(coalesce(b.purchase_snapshot->>'optionId', '')), '') = p_option_id
        OR nullif(trim(coalesce(b.purchase_snapshot->>'variantId', '')), '') = p_option_id
      )
  );
$$;

REVOKE ALL ON FUNCTION public.listing_option_resolved_charge_model(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_schedule_for_charge_model_change(jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.option_has_upcoming_charge_model_commitments(uuid, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.listing_option_resolved_charge_model(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reset_schedule_for_charge_model_change(jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.option_has_upcoming_charge_model_commitments(uuid, text) TO authenticated, service_role;
