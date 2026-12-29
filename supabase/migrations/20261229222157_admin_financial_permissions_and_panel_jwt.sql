-- Phase 2B: panel RLS requires the admin JWT role, and financial execution
-- RPCs stay unavailable to ordinary authenticated clients.
-- Finance may still prepare refund instructions through the admin Edge Function.
-- This does not execute refunds, payouts, transfers, or commercial changes.

create or replace function public.is_traverion_panel_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role'), '') = 'admin'
    and (
      exists (
        select 1
        from public.admin a
        where lower(trim(a.email)) = coalesce(public.jwt_verified_email(), '')
      )
      or exists (
        select 1
        from public.admin_staff s
        where lower(trim(s.email)) = coalesce(public.jwt_verified_email(), '')
          and s.status = 'active'
      )
    );
$$;

revoke all on function public.is_traverion_panel_admin() from public, anon;
grant execute on function public.is_traverion_panel_admin() to authenticated;

revoke all on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) from public, anon, authenticated;
revoke all on function public.admin_set_booking_financial_hold(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.admin_release_booking_financial_hold(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.admin_record_supplier_payout(uuid, numeric, text, date, date, text, text, uuid) from public, anon, authenticated;
revoke all on function public.admin_booking_financial_investigation(uuid) from public, anon, authenticated;
grant execute on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) to service_role;
grant execute on function public.admin_set_booking_financial_hold(uuid, text, text, uuid) to service_role;
grant execute on function public.admin_release_booking_financial_hold(uuid, text, uuid) to service_role;
grant execute on function public.admin_record_supplier_payout(uuid, numeric, text, date, date, text, text, uuid) to service_role;
grant execute on function public.admin_booking_financial_investigation(uuid) to service_role;

comment on function public.is_traverion_panel_admin() is
  'True only for an admin JWT whose verified email is the owner or an active employee.';
