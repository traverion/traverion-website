-- Phase 6E: Connect recovery accounting, restricted live payout pilot,
-- and payable identity that still requires Stripe-reported transfers.
-- Live money stays gated. This migration does not enable payouts,
-- rewrite historical financial records, or change commercial snapshots.

-- ---------------------------------------------------------------------------
-- Recovery: unique source per refund delta, accumulate obligations,
-- never collect the same supplier amount twice.
-- ---------------------------------------------------------------------------
create or replace function public.upsert_supplier_recovery_obligation(
  p_booking_id uuid,
  p_amount_minor bigint,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_supplier uuid;
  v_currency text;
  v_period uuid;
  v_id uuid;
  v_amount bigint := coalesce(p_amount_minor, 0);
  v_existing public.supplier_recovery_obligations%rowtype;
begin
  if v_amount <= 0 then
    return jsonb_build_object('ok', true, 'skipped', true);
  end if;

  select e.supplier_id, e.currency, e.payout_period_id
    into v_supplier, v_currency, v_period
  from public.supplier_earning_items e
  where e.booking_id = p_booking_id
  order by e.updated_at desc
  limit 1;

  if v_supplier is null then
    select s.supplier_id, s.currency
      into v_supplier, v_currency
    from public.booking_commercial_snapshots s
    where s.booking_id = p_booking_id;
  end if;
  if v_supplier is null then
    return jsonb_build_object('ok', false, 'error', 'supplier_not_found');
  end if;

  select * into v_existing
  from public.supplier_recovery_obligations
  where booking_id = p_booking_id
    and currency = upper(trim(coalesce(v_currency, 'EUR')))
  for update;

  if v_existing.id is null then
    insert into public.supplier_recovery_obligations (
      supplier_id, booking_id, payout_period_id, currency,
      original_minor, recovered_minor, outstanding_minor, status, note
    ) values (
      v_supplier, p_booking_id, v_period, upper(trim(coalesce(v_currency, 'EUR'))),
      v_amount, 0, v_amount, 'outstanding', p_note
    )
    returning id into v_id;
    return jsonb_build_object('ok', true, 'obligation_id', v_id, 'already', false);
  end if;

  -- Callers invoke this only after a new recovery ledger row is inserted.
  update public.supplier_recovery_obligations
    set original_minor = original_minor + v_amount,
        outstanding_minor = outstanding_minor + v_amount,
        status = case
          when status = 'recovered' then 'partially_recovered'
          else status
        end,
        note = coalesce(p_note, note),
        updated_at = now()
  where id = v_existing.id
  returning id into v_id;

  return jsonb_build_object('ok', true, 'obligation_id', v_id, 'already', false, 'accumulated', true);
end;
$$;

revoke all on function public.upsert_supplier_recovery_obligation(uuid, bigint, text) from public;
revoke all on function public.upsert_supplier_recovery_obligation(uuid, bigint, text) from anon, authenticated;
grant execute on function public.upsert_supplier_recovery_obligation(uuid, bigint, text) to service_role;

create or replace function public.commercial_record_post_payout_recovery(
  p_booking_id uuid,
  p_supplier_delta_minor bigint,
  p_reason text default 'Post-payout refund recovery'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_supplier uuid;
  v_currency text;
  v_id uuid;
  v_delta bigint := coalesce(p_supplier_delta_minor, 0);
  v_source text;
  v_obligation jsonb;
  v_seq integer;
begin
  if v_delta <= 0 then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_positive_delta');
  end if;

  select e.supplier_id, e.currency
    into v_supplier, v_currency
  from public.supplier_earning_items e
  where e.booking_id = p_booking_id;

  if v_supplier is null then
    select s.supplier_id, s.currency
      into v_supplier, v_currency
    from public.booking_commercial_snapshots s
    where s.booking_id = p_booking_id;
  end if;

  if v_supplier is null then
    return jsonb_build_object('ok', false, 'error', 'supplier_not_found');
  end if;

  -- Include a sequence so two equal partial refunds cannot collapse into one debt.
  select count(*)::integer into v_seq
  from public.supplier_ledger_entries
  where booking_id = p_booking_id
    and kind = 'supplier_recovery'
    and source_id like p_booking_id::text || ':recovery:%';

  v_source := p_booking_id::text || ':recovery:' || v_delta::text || ':' || (v_seq + 1)::text;

  insert into public.supplier_ledger_entries (
    supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
  ) values (
    v_supplier,
    p_booking_id,
    'supplier_recovery',
    - public.commercial_minor_to_amount(v_delta),
    upper(trim(coalesce(v_currency, 'EUR'))),
    coalesce(nullif(btrim(p_reason), ''), 'Post-payout refund recovery'),
    v_source,
    'traverion_financial_recovery_v1'
  )
  on conflict (kind, source_id) do nothing
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', true, 'already', true, 'recovery_minor', v_delta);
  end if;

  if not exists (
    select 1 from public.booking_financial_holds h
    where h.booking_id = p_booking_id and h.active and h.reason_code = 'negative_balance'
  ) then
    insert into public.booking_financial_holds (
      booking_id, supplier_id, reason_code, note, active, created_by
    ) values (
      p_booking_id, v_supplier, 'negative_balance',
      'Auto-hold: post-payout recovery outstanding until connected balance or future earnings recover it',
      true, null
    );
  end if;

  v_obligation := public.upsert_supplier_recovery_obligation(
    p_booking_id,
    v_delta,
    coalesce(nullif(btrim(p_reason), ''), 'Post-payout refund recovery')
  );

  return jsonb_build_object(
    'ok', true,
    'recovery_id', v_id,
    'supplier_id', v_supplier,
    'recovery_minor', v_delta,
    'already', false,
    'obligation', v_obligation
  );
end;
$$;

revoke all on function public.commercial_record_post_payout_recovery(uuid, bigint, text) from public;
revoke all on function public.commercial_record_post_payout_recovery(uuid, bigint, text) from anon, authenticated;
grant execute on function public.commercial_record_post_payout_recovery(uuid, bigint, text) to service_role;

create or replace function public.record_recovery_balance_check(
  p_obligation_id uuid,
  p_connected_available_minor bigint,
  p_reversal_confirmed boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.supplier_recovery_obligations%rowtype;
  v_available bigint := coalesce(p_connected_available_minor, 0);
  v_recovered boolean := false;
  v_ledger_debt bigint := 0;
begin
  select * into v_row
  from public.supplier_recovery_obligations
  where id = p_obligation_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'obligation_not_found');
  end if;
  if v_row.status = 'recovered' and v_row.outstanding_minor = 0 then
    return jsonb_build_object('ok', true, 'already', true, 'recovered', true);
  end if;

  v_ledger_debt := public.supplier_outstanding_recovery_minor(v_row.supplier_id, v_row.currency);

  -- Recovery is complete only when the connected account is not left negative
  -- after a confirmed reversal, or when later earnings have already offset the debt.
  v_recovered := (coalesce(p_reversal_confirmed, false) and v_available >= 0)
    or (v_row.outstanding_minor > 0 and v_ledger_debt = 0 and v_available >= 0);

  update public.supplier_recovery_obligations
    set connected_available_minor = v_available,
        last_balance_checked_at = now(),
        status = case
          when v_recovered then 'recovered'
          when coalesce(p_reversal_confirmed, false) then 'reversal_confirmed'
          else status
        end,
        recovered_minor = case when v_recovered then original_minor else recovered_minor end,
        outstanding_minor = case when v_recovered then 0 else outstanding_minor end,
        platform_exposure_minor = case
          when v_available < 0 then abs(v_available)
          when v_recovered then 0
          else outstanding_minor
        end,
        updated_at = now()
  where id = v_row.id;

  -- Credit the ledger only while debt is still outstanding. Future-earnings
  -- offsets already posted payout-debt-apply rows; a second credit would
  -- collect the same supplier amount twice.
  if v_recovered and v_ledger_debt > 0 then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    ) values (
      v_row.supplier_id,
      v_row.booking_id,
      'supplier_recovery',
      public.commercial_minor_to_amount(least(v_row.outstanding_minor, v_ledger_debt)),
      v_row.currency,
      'Connected account balance recovered after Stripe reversal',
      'recovery-balance:' || v_row.id::text,
      'traverion_p6_recovery_v1'
    )
    on conflict (kind, source_id) do nothing;
  end if;

  return jsonb_build_object(
    'ok', true,
    'recovered', v_recovered,
    'outstanding_minor', case when v_recovered then 0 else v_row.outstanding_minor end,
    'connected_available_minor', v_available,
    'platform_exposure_minor', case when v_available < 0 then abs(v_available) else 0 end,
    'ledger_debt_before_minor', v_ledger_debt
  );
end;
$$;

revoke all on function public.record_recovery_balance_check(uuid, bigint, boolean) from public;
revoke all on function public.record_recovery_balance_check(uuid, bigint, boolean) from anon, authenticated;
grant execute on function public.record_recovery_balance_check(uuid, bigint, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- Restricted live payout pilot. Default OFF. Does not move money.
-- ---------------------------------------------------------------------------
insert into public.commercial_runtime_config (key, value_int, note)
values (
  'live_payout_pilot_execution_enabled',
  0,
  'Phase 6E: When 1, one authorized live payout pilot may execute. Default OFF. Live hard block still applies.'
)
on conflict (key) do nothing;

create table if not exists public.live_payout_pilot_authorizations (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.supplier_profiles (id) on delete restrict,
  stripe_connected_account_id text not null,
  payout_period_id uuid not null references public.supplier_payout_periods (id) on delete restrict,
  currency text not null,
  max_amount_minor bigint not null check (max_amount_minor > 0),
  status text not null default 'authorized'
    check (status in ('authorized', 'consumed', 'expired', 'disabled')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  disabled_at timestamptz,
  authorized_by uuid,
  disabled_by uuid,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists live_payout_pilot_one_open_idx
  on public.live_payout_pilot_authorizations ((true))
  where status = 'authorized';

create index if not exists live_payout_pilot_period_idx
  on public.live_payout_pilot_authorizations (payout_period_id, status);

alter table public.live_payout_pilot_authorizations enable row level security;
revoke all on table public.live_payout_pilot_authorizations from anon, authenticated;
grant select on table public.live_payout_pilot_authorizations to authenticated;
grant all on table public.live_payout_pilot_authorizations to service_role;

drop policy if exists live_payout_pilot_authorizations_admin_select on public.live_payout_pilot_authorizations;
create policy live_payout_pilot_authorizations_admin_select
  on public.live_payout_pilot_authorizations
  for select
  using (public.is_traverion_panel_admin());

create table if not exists public.live_payout_pilot_audit (
  id uuid primary key default gen_random_uuid(),
  authorization_id uuid references public.live_payout_pilot_authorizations (id) on delete set null,
  action text not null,
  actor_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.live_payout_pilot_audit enable row level security;
revoke all on table public.live_payout_pilot_audit from anon, authenticated;
grant select on table public.live_payout_pilot_audit to authenticated;
grant all on table public.live_payout_pilot_audit to service_role;

drop policy if exists live_payout_pilot_audit_admin_select on public.live_payout_pilot_audit;
create policy live_payout_pilot_audit_admin_select
  on public.live_payout_pilot_audit
  for select
  using (public.is_traverion_panel_admin());

create or replace function public.authorize_live_payout_pilot(
  p_supplier_id uuid,
  p_connected_account_id text,
  p_payout_period_id uuid,
  p_max_amount_minor bigint,
  p_currency text,
  p_expires_at timestamptz,
  p_actor_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.supplier_payout_periods%rowtype;
  v_payable jsonb;
  v_id uuid;
  v_account text := nullif(btrim(coalesce(p_connected_account_id, '')), '');
  v_currency text := upper(trim(coalesce(p_currency, 'EUR')));
begin
  if p_supplier_id is null or p_payout_period_id is null or v_account is null then
    return jsonb_build_object('ok', false, 'error', 'pilot_identity_required');
  end if;
  if coalesce(p_max_amount_minor, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'pilot_amount_required');
  end if;
  if p_expires_at is null or p_expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'pilot_expiry_required');
  end if;
  if exists (
    select 1 from public.live_payout_pilot_authorizations where status = 'authorized'
  ) then
    return jsonb_build_object('ok', false, 'error', 'pilot_already_authorized');
  end if;

  select * into v_period from public.supplier_payout_periods where id = p_payout_period_id;
  if v_period.id is null then
    return jsonb_build_object('ok', false, 'error', 'period_not_found');
  end if;
  if v_period.supplier_id <> p_supplier_id then
    return jsonb_build_object('ok', false, 'error', 'period_supplier_mismatch');
  end if;
  if upper(trim(coalesce(v_period.currency, 'EUR'))) <> v_currency then
    return jsonb_build_object('ok', false, 'error', 'period_currency_mismatch');
  end if;
  if lower(v_period.status) <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'period_not_approved');
  end if;
  if coalesce(v_period.amount_minor, 0) > p_max_amount_minor then
    return jsonb_build_object('ok', false, 'error', 'period_exceeds_authorized_amount');
  end if;

  v_payable := public.supplier_payable_connect_account(p_supplier_id);
  if coalesce((v_payable->>'ok')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'error', 'supplier_not_payable', 'identity', v_payable);
  end if;
  if coalesce(v_payable->>'stripe_connected_account_id', '') <> v_account then
    return jsonb_build_object('ok', false, 'error', 'connected_account_mismatch');
  end if;

  insert into public.live_payout_pilot_authorizations (
    supplier_id, stripe_connected_account_id, payout_period_id, currency,
    max_amount_minor, status, expires_at, authorized_by, note
  ) values (
    p_supplier_id, v_account, p_payout_period_id, v_currency,
    p_max_amount_minor, 'authorized', p_expires_at, p_actor_id, p_note
  )
  returning id into v_id;

  insert into public.live_payout_pilot_audit (authorization_id, action, actor_id, detail)
  values (
    v_id, 'authorized', p_actor_id,
    jsonb_build_object(
      'supplier_id', p_supplier_id,
      'payout_period_id', p_payout_period_id,
      'max_amount_minor', p_max_amount_minor,
      'currency', v_currency,
      'expires_at', p_expires_at
    )
  );

  return jsonb_build_object('ok', true, 'authorization_id', v_id, 'status', 'authorized');
end;
$$;

revoke all on function public.authorize_live_payout_pilot(uuid, text, uuid, bigint, text, timestamptz, uuid, text) from public;
revoke all on function public.authorize_live_payout_pilot(uuid, text, uuid, bigint, text, timestamptz, uuid, text) from anon, authenticated;
grant execute on function public.authorize_live_payout_pilot(uuid, text, uuid, bigint, text, timestamptz, uuid, text) to service_role;

create or replace function public.disable_live_payout_pilot(
  p_actor_id uuid,
  p_reason text default 'emergency_disable'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.commercial_runtime_config
    set value_int = 0
  where key = 'live_payout_pilot_execution_enabled';

  update public.live_payout_pilot_authorizations
    set status = 'disabled',
        disabled_at = now(),
        disabled_by = p_actor_id,
        updated_at = now()
  where status = 'authorized'
  returning id into v_id;

  insert into public.live_payout_pilot_audit (authorization_id, action, actor_id, detail)
  values (v_id, 'disabled', p_actor_id, jsonb_build_object('reason', coalesce(p_reason, 'emergency_disable')));

  return jsonb_build_object('ok', true, 'disabled_authorization_id', v_id, 'execution_enabled', 0);
end;
$$;

revoke all on function public.disable_live_payout_pilot(uuid, text) from public;
revoke all on function public.disable_live_payout_pilot(uuid, text) from anon, authenticated;
grant execute on function public.disable_live_payout_pilot(uuid, text) to service_role;

create or replace function public.live_payout_pilot_allows_transfer(
  p_payout_period_id uuid,
  p_supplier_id uuid,
  p_connected_account_id text,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gate integer := 0;
  v_row public.live_payout_pilot_authorizations%rowtype;
begin
  select coalesce(value_int, 0) into v_gate
  from public.commercial_runtime_config
  where key = 'live_payout_pilot_execution_enabled';

  if coalesce(v_gate, 0) <> 1 then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_execution_disabled');
  end if;

  update public.live_payout_pilot_authorizations
    set status = 'expired', updated_at = now()
  where status = 'authorized' and expires_at <= now();

  select * into v_row
  from public.live_payout_pilot_authorizations
  where status = 'authorized'
  for update;

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_not_authorized');
  end if;
  if v_row.payout_period_id <> p_payout_period_id then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_period_mismatch');
  end if;
  if v_row.supplier_id <> p_supplier_id then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_supplier_mismatch');
  end if;
  if v_row.stripe_connected_account_id <> coalesce(p_connected_account_id, '') then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_account_mismatch');
  end if;
  if upper(trim(coalesce(p_currency, ''))) <> v_row.currency then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_currency_mismatch');
  end if;
  if coalesce(p_amount_minor, 0) <= 0 or p_amount_minor > v_row.max_amount_minor then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_amount_exceeded');
  end if;

  return jsonb_build_object(
    'ok', true,
    'authorization_id', v_row.id,
    'max_amount_minor', v_row.max_amount_minor
  );
end;
$$;

revoke all on function public.live_payout_pilot_allows_transfer(uuid, uuid, text, bigint, text) from public;
revoke all on function public.live_payout_pilot_allows_transfer(uuid, uuid, text, bigint, text) from anon, authenticated;
grant execute on function public.live_payout_pilot_allows_transfer(uuid, uuid, text, bigint, text) to service_role;

create or replace function public.consume_live_payout_pilot(
  p_authorization_id uuid,
  p_payout_period_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.live_payout_pilot_authorizations%rowtype;
begin
  select * into v_row
  from public.live_payout_pilot_authorizations
  where id = p_authorization_id
  for update;
  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'authorization_not_found');
  end if;
  if v_row.status = 'consumed' and v_row.payout_period_id = p_payout_period_id then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if v_row.status <> 'authorized' then
    return jsonb_build_object('ok', false, 'error', 'authorization_not_open');
  end if;
  if v_row.payout_period_id <> p_payout_period_id then
    return jsonb_build_object('ok', false, 'error', 'live_pilot_period_mismatch');
  end if;

  update public.live_payout_pilot_authorizations
    set status = 'consumed',
        consumed_at = now(),
        updated_at = now()
  where id = v_row.id;

  insert into public.live_payout_pilot_audit (authorization_id, action, detail)
  values (v_row.id, 'consumed', jsonb_build_object('payout_period_id', p_payout_period_id));

  return jsonb_build_object('ok', true, 'consumed', true);
end;
$$;

revoke all on function public.consume_live_payout_pilot(uuid, uuid) from public;
revoke all on function public.consume_live_payout_pilot(uuid, uuid) from anon, authenticated;
grant execute on function public.consume_live_payout_pilot(uuid, uuid) to service_role;

comment on table public.live_payout_pilot_authorizations is
  'Single-use live payout pilot authorization. Creating a row does not move money.';
