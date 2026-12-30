-- Phase 6 follow-up: payable Connect identity also rejects archived,
-- suspended, deauthorized, and unknown-livemode accounts. Due transfer
-- listing uses the same authoritative identity check as preflight.
-- Live money stays gated. Historical financial records are not rewritten.

create or replace function public.supplier_payable_connect_account(p_supplier_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.supplier_profiles%rowtype;
  v_reasons text[] := array[]::text[];
  v_stale boolean := false;
begin
  select * into v_profile from public.supplier_profiles where id = p_supplier_id;
  if not found then
    return jsonb_build_object('ok', false, 'reasons', jsonb_build_array('supplier_not_found'));
  end if;

  if v_profile.archived_at is not null then
    v_reasons := array_append(v_reasons, 'supplier_archived');
  end if;
  if v_profile.suspended_at is not null then
    v_reasons := array_append(v_reasons, 'supplier_suspended');
  end if;
  if v_profile.stripe_connected_account_id is null or btrim(v_profile.stripe_connected_account_id) = '' then
    v_reasons := array_append(v_reasons, 'connect_account_missing');
  end if;
  if v_profile.connect_disabled_reason = 'account_closed'
     or v_profile.connect_account_closed_at is not null then
    v_reasons := array_append(v_reasons, 'connect_account_closed');
  end if;
  if v_profile.connect_disabled_reason = 'application_deauthorized' then
    v_reasons := array_append(v_reasons, 'connect_application_deauthorized');
  end if;
  if coalesce(v_profile.connect_onboarding_status, 'not_started') in ('restricted', 'rejected') then
    v_reasons := array_append(v_reasons, 'connect_restricted');
  end if;
  if coalesce(v_profile.connect_onboarding_status, 'not_started') <> 'complete' then
    v_reasons := array_append(v_reasons, 'connect_not_complete');
  end if;
  if not coalesce(v_profile.connect_payouts_enabled, false) then
    v_reasons := array_append(v_reasons, 'connect_payouts_disabled');
  end if;
  if jsonb_array_length(coalesce(v_profile.connect_requirements_currently_due, '[]'::jsonb)) > 0 then
    v_reasons := array_append(v_reasons, 'connect_requirements_due');
  end if;
  if jsonb_array_length(coalesce(v_profile.connect_requirements_past_due, '[]'::jsonb)) > 0 then
    v_reasons := array_append(v_reasons, 'connect_requirements_past_due');
  end if;
  if coalesce(v_profile.stripe_transfers_status, '') <> 'active' then
    v_reasons := array_append(v_reasons, 'stripe_transfers_inactive');
  end if;
  if v_profile.connect_legacy_account_id is not null
     and v_profile.connect_legacy_account_id = v_profile.stripe_connected_account_id then
    v_reasons := array_append(v_reasons, 'legacy_account_not_payable');
  end if;
  if v_profile.stripe_connected_account_id is not null
     and v_profile.connect_account_livemode is null then
    v_reasons := array_append(v_reasons, 'connect_livemode_unknown');
  end if;
  if v_profile.connect_last_synced_at is null
     or v_profile.connect_last_synced_at < now() - interval '7 days' then
    v_stale := true;
    v_reasons := array_append(v_reasons, 'connect_sync_stale');
  end if;

  return jsonb_build_object(
    'ok', cardinality(v_reasons) = 0,
    'reasons', to_jsonb(v_reasons),
    'supplier_id', p_supplier_id,
    'stripe_connected_account_id', v_profile.stripe_connected_account_id,
    'connect_legacy_account_id', v_profile.connect_legacy_account_id,
    'connect_account_livemode', v_profile.connect_account_livemode,
    'connect_onboarding_status', v_profile.connect_onboarding_status,
    'connect_payouts_enabled', v_profile.connect_payouts_enabled,
    'stripe_transfers_status', v_profile.stripe_transfers_status,
    'connect_disabled_reason', v_profile.connect_disabled_reason,
    'connect_last_synced_at', v_profile.connect_last_synced_at,
    'stale', v_stale
  );
end;
$$;

revoke all on function public.supplier_payable_connect_account(uuid) from public;
revoke all on function public.supplier_payable_connect_account(uuid) from anon, authenticated;
grant execute on function public.supplier_payable_connect_account(uuid) to service_role;

create or replace function public.list_due_connect_transfer_periods(
  p_now timestamptz default now(),
  p_limit integer default 50
)
returns table (
  payout_period_id uuid,
  supplier_id uuid,
  currency text,
  amount_minor bigint,
  scheduled_for date,
  stripe_connected_account_id text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.supplier_id,
    upper(trim(coalesce(p.currency, 'EUR'))),
    coalesce(p.amount_minor, 0)::bigint,
    p.scheduled_for::date,
    s.stripe_connected_account_id
  from public.supplier_payout_periods p
  join public.supplier_profiles s on s.id = p.supplier_id
  where lower(p.status) = 'approved'
    and coalesce(p.connect_lifecycle, 'internal_only') in ('internal_only', 'failed')
    and coalesce((public.supplier_payable_connect_account(s.id)->>'ok')::boolean, false)
    and (p.scheduled_for is null or p.scheduled_for::date <= (p_now at time zone 'utc')::date)
  order by p.scheduled_for nulls first, p.created_at
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

revoke all on function public.list_due_connect_transfer_periods(timestamptz, integer) from public;
revoke all on function public.list_due_connect_transfer_periods(timestamptz, integer) from anon, authenticated;
grant execute on function public.list_due_connect_transfer_periods(timestamptz, integer) to service_role;
