-- Rollback for 343_option_charge_model_and_group_inventory.sql
-- Restores the previous checkout inventory function name and removes the
-- pricing-model change RPC, trigger, and group-count helper.
-- Does not rewrite listing_extras. Schedules already reset by a confirmed
-- pricing-model change stay as stored.

DROP TRIGGER IF EXISTS listings_guard_option_charge_model_change_trg ON public.listings;
DROP FUNCTION IF EXISTS public.listings_guard_option_charge_model_change();
DROP FUNCTION IF EXISTS public.change_listing_option_charge_model(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text);
DROP FUNCTION IF EXISTS public.assert_flat_group_departure_inventory(uuid, date, time, text, uuid);
DROP FUNCTION IF EXISTS public.schedule_is_sellable(jsonb);
DROP FUNCTION IF EXISTS public.option_has_upcoming_charge_model_commitments(uuid, text);
DROP FUNCTION IF EXISTS public.reset_schedule_for_charge_model_change(jsonb, text);
DROP FUNCTION IF EXISTS public.listing_option_resolved_charge_model(jsonb);

ALTER FUNCTION public.assert_checkout_inventory_capacity_v324(uuid, date, integer, date, uuid, time, text)
  RENAME TO assert_checkout_inventory;

REVOKE ALL ON FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assert_checkout_inventory(uuid, date, integer, date, uuid, time, text) TO service_role;
