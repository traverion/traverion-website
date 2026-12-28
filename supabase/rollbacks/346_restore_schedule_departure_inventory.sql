-- Rollback for 346_restore_schedule_departure_inventory.sql
-- Drops the restored overlap guard. Leaves the departure helper and capacity
-- function in place because checkout inventory depends on them.

DROP TRIGGER IF EXISTS listings_reject_overlapping_ready_schedules_trg ON public.listings;
DROP FUNCTION IF EXISTS public.listings_reject_overlapping_ready_schedules();
DROP FUNCTION IF EXISTS public.listing_ready_schedule_overlap_message(jsonb);
DROP FUNCTION IF EXISTS public.schedule_departure_times_on_weekday(jsonb, integer, text);
