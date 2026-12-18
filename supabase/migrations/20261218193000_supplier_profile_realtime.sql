-- Partner dashboards listen for their own supplier profile row.
-- The supplier-facing verification state is derived from that row.
-- This does not write verification, create recipients, or change payout gates.

alter publication supabase_realtime add table public.supplier_profiles;
