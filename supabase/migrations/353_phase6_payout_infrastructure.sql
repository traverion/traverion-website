-- Phase 6B–6D: payout infrastructure, Connect identity, recovery accounting.
-- Live money movement stays gated. This migration does not enable payouts,
-- rewrite historical financial records, or change commercial snapshots.

-- ---------------------------------------------------------------------------
-- Connect mirror: persist transfer capability and last Stripe retrieve
-- ---------------------------------------------------------------------------
alter table public.supplier_profiles
  add column if not exists stripe_transfers_status text;

alter table public.supplier_profiles
  add column if not exists connect_account_closed_at timestamptz;

comment on column public.supplier_profiles.stripe_transfers_status is
  'Stripe recipient stripe_transfers capability. Transfers require active.';

-- ---------------------------------------------------------------------------
-- Payout period approval (prepared READY is not executable)
-- ---------------------------------------------------------------------------
alter table public.supplier_payout_periods
  drop constraint if exists supplier_payout_periods_status_check;

alter table public.supplier_payout_periods
  add constraint supplier_payout_periods_status_check
  check (status in ('drafting', 'ready', 'approved', 'processing', 'paid', 'failed', 'cancelled'));

alter table public.supplier_payout_periods
  add column if not exists approved_at timestamptz;

alter table public.supplier_payout_periods
  add column if not exists approved_by uuid;

alter table public.supplier_payout_periods
  add column if not exists approval_note text;

-- ---------------------------------------------------------------------------
-- Durable recovery obligations. A Stripe reversal is not recovery by itself.
-- ---------------------------------------------------------------------------
create table if not exists public.supplier_recovery_obligations (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.supplier_profiles (id) on delete restrict,
  booking_id uuid references public.bookings (id) on delete set null,
  payout_period_id uuid references public.supplier_payout_periods (id) on delete set null,
  transfer_attempt_id uuid,
  reversal_attempt_id uuid,
  currency text not null,
  original_minor bigint not null check (original_minor > 0),
  recovered_minor bigint not null default 0 check (recovered_minor >= 0),
  outstanding_minor bigint not null check (outstanding_minor >= 0),
  status text not null default 'outstanding'
    check (status in (
      'outstanding',
      'reversal_queued',
      'reversal_confirmed',
      'partially_recovered',
      'recovered',
      'written_off_blocked'
    )),
  connected_available_minor bigint,
  platform_exposure_minor bigint not null default 0,
  last_balance_checked_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id, currency)
);

create index if not exists supplier_recovery_obligations_supplier_idx
  on public.supplier_recovery_obligations (supplier_id, status, currency);

alter table public.supplier_recovery_obligations enable row level security;
revoke all on table public.supplier_recovery_obligations from anon, authenticated;
grant select on table public.supplier_recovery_obligations to authenticated;

drop policy if exists supplier_recovery_obligations_admin_select on public.supplier_recovery_obligations;
create policy supplier_recovery_obligations_admin_select
  on public.supplier_recovery_obligations
  for select
  to authenticated
  using (public.is_traverion_panel_admin());

drop policy if exists supplier_recovery_obligations_supplier_select on public.supplier_recovery_obligations;
create policy supplier_recovery_obligations_supplier_select
  on public.supplier_recovery_obligations
  for select
  to authenticated
  using (supplier_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Scheduled financial job history for admin visibility
-- ---------------------------------------------------------------------------
create table if not exists public.financial_job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  triggered_by text not null default 'scheduler',
  http_status integer,
  ok boolean not null default false,
  live_money boolean not null default false,
  dry_run boolean,
  result jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists financial_job_runs_job_idx
  on public.financial_job_runs (job_name, started_at desc);

alter table public.financial_job_runs enable row level security;
revoke all on table public.financial_job_runs from anon, authenticated;
grant select on table public.financial_job_runs to authenticated;

drop policy if exists financial_job_runs_admin_select on public.financial_job_runs;
create policy financial_job_runs_admin_select
  on public.financial_job_runs
  for select
  to authenticated
  using (public.is_traverion_panel_admin());

create or replace function public.record_financial_job_run(
  p_job_name text,
  p_triggered_by text,
  p_ok boolean,
  p_http_status integer default null,
  p_live_money boolean default false,
  p_dry_run boolean default null,
  p_result jsonb default '{}'::jsonb,
  p_error_message text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.financial_job_runs (
    job_name, triggered_by, ok, http_status, live_money, dry_run, result, error_message, finished_at
  ) values (
    left(coalesce(nullif(btrim(p_job_name), ''), 'unknown'), 80),
    left(coalesce(nullif(btrim(p_triggered_by), ''), 'scheduler'), 80),
    coalesce(p_ok, false),
    p_http_status,
    coalesce(p_live_money, false),
    p_dry_run,
    coalesce(p_result, '{}'::jsonb),
    nullif(left(coalesce(p_error_message, ''), 500), ''),
    now()
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.record_financial_job_run(text, text, boolean, integer, boolean, boolean, jsonb, text) from public;
revoke all on function public.record_financial_job_run(text, text, boolean, integer, boolean, boolean, jsonb, text) from anon, authenticated;
grant execute on function public.record_financial_job_run(text, text, boolean, integer, boolean, boolean, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- Authoritative payable Connect identity for one supplier
-- ---------------------------------------------------------------------------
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

  if v_profile.stripe_connected_account_id is null or btrim(v_profile.stripe_connected_account_id) = '' then
    v_reasons := array_append(v_reasons, 'connect_account_missing');
  end if;
  if v_profile.connect_disabled_reason = 'account_closed'
     or v_profile.connect_account_closed_at is not null then
    v_reasons := array_append(v_reasons, 'connect_account_closed');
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
  if v_profile.stripe_transfers_status is not null
     and v_profile.stripe_transfers_status <> 'active' then
    v_reasons := array_append(v_reasons, 'stripe_transfers_inactive');
  end if;
  if v_profile.connect_legacy_account_id is not null
     and v_profile.connect_legacy_account_id = v_profile.stripe_connected_account_id then
    v_reasons := array_append(v_reasons, 'legacy_account_not_payable');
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

-- ---------------------------------------------------------------------------
-- Recalculate a prepared unpaid period after refund / hold / dispute
-- ---------------------------------------------------------------------------
create or replace function public.recalculate_unpaid_payout_period(p_payout_period_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.supplier_payout_periods%rowtype;
  v_removed integer := 0;
  v_amount bigint := 0;
  v_count integer := 0;
begin
  select * into v_period
  from public.supplier_payout_periods
  where id = p_payout_period_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'period_not_found');
  end if;
  if lower(v_period.status) not in ('ready', 'approved', 'drafting') then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'period_not_recalculable');
  end if;
  if coalesce(public.payout_period_has_connect_transfer(p_payout_period_id), false) then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'already_transferred');
  end if;

  update public.supplier_earning_items e
    set status = case
          when public.booking_blocks_payout_eligibility(e.booking_id)
            or not public.booking_payout_include_allowed(e.booking_id)
          then 'pending'
          else e.status
        end,
        payout_period_id = case
          when public.booking_blocks_payout_eligibility(e.booking_id)
            or not public.booking_payout_include_allowed(e.booking_id)
          then null
          else e.payout_period_id
        end,
        updated_at = now()
  where e.payout_period_id = p_payout_period_id
    and e.status = 'included'
    and (
      public.booking_blocks_payout_eligibility(e.booking_id)
      or not public.booking_payout_include_allowed(e.booking_id)
    );
  get diagnostics v_removed = row_count;

  delete from public.supplier_payout_period_items i
  where i.period_id = p_payout_period_id
    and not exists (
      select 1 from public.supplier_earning_items e
      where e.id = i.earning_item_id
        and e.payout_period_id = p_payout_period_id
        and e.status = 'included'
    );

  select coalesce(sum(e.amount_minor), 0), count(*)
    into v_amount, v_count
  from public.supplier_earning_items e
  where e.payout_period_id = p_payout_period_id
    and e.status = 'included';

  if v_count = 0 or v_amount <= 0 then
    update public.supplier_payout_periods
      set status = 'cancelled',
          amount_minor = 0,
          item_count = 0,
          approved_at = null,
          approved_by = null,
          note = coalesce(note, 'Cancelled after unpaid period recalculation'),
          updated_at = now()
    where id = p_payout_period_id;
    return jsonb_build_object('ok', true, 'cancelled', true, 'removed', v_removed);
  end if;

  update public.supplier_payout_periods
    set amount_minor = v_amount,
        item_count = v_count,
        status = case when status = 'approved' then 'ready' else status end,
        approved_at = case when status = 'approved' then null else approved_at end,
        approved_by = case when status = 'approved' then null else approved_by end,
        updated_at = now()
  where id = p_payout_period_id;

  return jsonb_build_object(
    'ok', true,
    'removed', v_removed,
    'amount_minor', v_amount,
    'item_count', v_count,
    'reapproval_required', v_period.status = 'approved'
  );
end;
$$;

revoke all on function public.recalculate_unpaid_payout_period(uuid) from public;
revoke all on function public.recalculate_unpaid_payout_period(uuid) from anon, authenticated;
grant execute on function public.recalculate_unpaid_payout_period(uuid) to service_role;

create or replace function public.approve_supplier_payout_period(
  p_payout_period_id uuid,
  p_actor_id uuid default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.supplier_payout_periods%rowtype;
  v_recalc jsonb;
  v_identity jsonb;
  v_exec boolean := false;
begin
  select coalesce(value_int, 0) = 1 into v_exec
  from public.commercial_runtime_config
  where key = 'payout_execution_enabled';

  select * into v_period
  from public.supplier_payout_periods
  where id = p_payout_period_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'period_not_found');
  end if;
  if lower(v_period.status) = 'approved' and v_period.approved_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'status', 'approved');
  end if;
  if lower(v_period.status) <> 'ready' then
    return jsonb_build_object('ok', false, 'error', 'period_not_ready');
  end if;

  v_recalc := public.recalculate_unpaid_payout_period(p_payout_period_id);
  if coalesce((v_recalc->>'cancelled')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'period_cancelled_after_recalculation', 'recalc', v_recalc);
  end if;

  select * into v_period from public.supplier_payout_periods where id = p_payout_period_id;
  v_identity := public.supplier_payable_connect_account(v_period.supplier_id);

  update public.supplier_payout_periods
    set status = 'approved',
        approved_at = now(),
        approved_by = p_actor_id,
        approval_note = nullif(btrim(coalesce(p_note, '')), ''),
        updated_at = now()
  where id = p_payout_period_id;

  insert into public.financial_audit_log (
    actor_id, action, supplier_id, amount_minor, currency, reason, after_state
  ) values (
    p_actor_id,
    'approve_supplier_payout_period',
    v_period.supplier_id,
    v_period.amount_minor,
    v_period.currency,
    coalesce(nullif(btrim(p_note), ''), 'Owner approved prepared payout period. No money moved.'),
    jsonb_build_object(
      'payout_period_id', p_payout_period_id,
      'payout_execution_enabled', coalesce(v_exec, false),
      'connect_identity', v_identity,
      'executes_transfer', false
    )
  );

  return jsonb_build_object(
    'ok', true,
    'status', 'approved',
    'payout_period_id', p_payout_period_id,
    'amount_minor', v_period.amount_minor,
    'currency', v_period.currency,
    'connect_identity', v_identity,
    'executes_transfer', false,
    'payout_execution_enabled', coalesce(v_exec, false)
  );
end;
$$;

revoke all on function public.approve_supplier_payout_period(uuid, uuid, text) from public;
revoke all on function public.approve_supplier_payout_period(uuid, uuid, text) from anon, authenticated;
grant execute on function public.approve_supplier_payout_period(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Transfer preflight: approved period + authoritative payable identity
-- ---------------------------------------------------------------------------
create or replace function public.supplier_connect_transfer_preflight(
  p_supplier_id uuid,
  p_payout_period_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_period public.supplier_payout_periods%rowtype;
  v_profile public.supplier_profiles%rowtype;
  v_debt bigint := 0;
  v_active_attempt uuid;
  v_reasons text[] := array[]::text[];
  v_exec boolean := false;
  v_identity jsonb;
  v_item_currency text;
begin
  select coalesce(value_int, 0) = 1 into v_exec
  from public.commercial_runtime_config
  where key = 'payout_execution_enabled';
  if not coalesce(v_exec, false) then
    v_reasons := array_append(v_reasons, 'payout_execution_disabled');
  end if;

  select * into v_period from public.supplier_payout_periods where id = p_payout_period_id;
  if not found then
    return jsonb_build_object('ok', false, 'reasons', jsonb_build_array('period_not_found'));
  end if;
  if v_period.supplier_id is distinct from p_supplier_id then
    return jsonb_build_object('ok', false, 'reasons', jsonb_build_array('supplier_mismatch'));
  end if;
  if lower(v_period.status) <> 'approved' then
    v_reasons := array_append(v_reasons, 'period_not_approved');
  end if;
  if coalesce(v_period.connect_lifecycle, 'internal_only') not in ('internal_only', 'failed') then
    v_reasons := array_append(v_reasons, 'lifecycle_not_transferable');
  end if;

  select * into v_profile from public.supplier_profiles where id = p_supplier_id;
  if not found then
    return jsonb_build_object('ok', false, 'reasons', jsonb_build_array('supplier_not_found'));
  end if;

  v_identity := public.supplier_payable_connect_account(p_supplier_id);
  if not coalesce((v_identity->>'ok')::boolean, false) then
    v_reasons := v_reasons || array(
      select jsonb_array_elements_text(coalesce(v_identity->'reasons', '[]'::jsonb))
    );
  end if;
  if coalesce(v_profile.connect_debit_negative_balances, false) then
    v_reasons := array_append(v_reasons, 'debit_negative_balances_forbidden');
  end if;

  select e.currency into v_item_currency
  from public.supplier_earning_items e
  where e.payout_period_id = p_payout_period_id
    and e.status = 'included'
    and upper(trim(e.currency)) is distinct from upper(trim(coalesce(v_period.currency, 'EUR')))
  limit 1;
  if v_item_currency is not null then
    v_reasons := array_append(v_reasons, 'currency_mismatch');
  end if;

  if exists (
    select 1
    from public.supplier_earning_items e
    where e.payout_period_id = p_payout_period_id
      and e.status = 'included'
      and (
        public.booking_blocks_payout_eligibility(e.booking_id)
        or not public.booking_payout_include_allowed(e.booking_id)
      )
  ) then
    v_reasons := array_append(v_reasons, 'included_items_not_eligible');
  end if;

  v_debt := public.supplier_outstanding_recovery_minor(p_supplier_id, v_period.currency);
  if exists (
    select 1 from public.supplier_recovery_obligations o
    where o.supplier_id = p_supplier_id
      and upper(trim(o.currency)) = upper(trim(coalesce(v_period.currency, 'EUR')))
      and o.outstanding_minor > 0
      and o.status not in ('recovered')
  ) then
    -- Debt is netted at prepare. Remaining outstanding after a paid-out refund
    -- still blocks an unrestricted payout of the same currency.
    if coalesce(v_period.amount_minor, 0) > 0 and v_debt > 0 then
      v_reasons := array_append(v_reasons, 'outstanding_recovery_requires_netting');
    end if;
  end if;

  select a.id into v_active_attempt
  from public.supplier_transfer_attempts a
  where a.payout_period_id = p_payout_period_id
    and a.status in ('queued', 'reserved', 'transfer_pending', 'transfer_completed')
  limit 1;
  if v_active_attempt is not null then
    v_reasons := array_append(v_reasons, 'active_transfer_exists');
  end if;
  if coalesce(v_period.amount_minor, 0) <= 0 then
    v_reasons := array_append(v_reasons, 'zero_amount');
  end if;

  return jsonb_build_object(
    'ok', cardinality(v_reasons) = 0,
    'reasons', to_jsonb(v_reasons),
    'supplier_id', p_supplier_id,
    'payout_period_id', p_payout_period_id,
    'amount_minor', coalesce(v_period.amount_minor, 0),
    'currency', upper(trim(coalesce(v_period.currency, 'EUR'))),
    'stripe_connected_account_id', v_profile.stripe_connected_account_id,
    'outstanding_debt_minor', v_debt,
    'scheduled_for', v_period.scheduled_for,
    'connect_identity', v_identity
  );
end;
$$;

revoke all on function public.supplier_connect_transfer_preflight(uuid, uuid) from public;
grant execute on function public.supplier_connect_transfer_preflight(uuid, uuid) to service_role;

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
    and s.stripe_connected_account_id is not null
    and coalesce(s.connect_payouts_enabled, false) = true
    and coalesce(s.connect_onboarding_status, '') = 'complete'
    and coalesce(s.connect_disabled_reason, '') <> 'account_closed'
    and s.connect_account_closed_at is null
    and (p.scheduled_for is null or p.scheduled_for::date <= (p_now at time zone 'utc')::date)
  order by p.scheduled_for nulls first, p.created_at
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

revoke all on function public.list_due_connect_transfer_periods(timestamptz, integer) from public;
revoke all on function public.list_due_connect_transfer_periods(timestamptz, integer) from anon, authenticated;
grant execute on function public.list_due_connect_transfer_periods(timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Recovery obligation helpers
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

  insert into public.supplier_recovery_obligations (
    supplier_id, booking_id, payout_period_id, currency,
    original_minor, recovered_minor, outstanding_minor, status, note
  ) values (
    v_supplier, p_booking_id, v_period, upper(trim(coalesce(v_currency, 'EUR'))),
    v_amount, 0, v_amount, 'outstanding', p_note
  )
  on conflict (booking_id, currency) do update
    set updated_at = now(),
        note = coalesce(excluded.note, public.supplier_recovery_obligations.note)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'obligation_id', v_id, 'already', v_id is null);
end;
$$;

revoke all on function public.upsert_supplier_recovery_obligation(uuid, bigint, text) from public;
revoke all on function public.upsert_supplier_recovery_obligation(uuid, bigint, text) from anon, authenticated;
grant execute on function public.upsert_supplier_recovery_obligation(uuid, bigint, text) to service_role;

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

  -- Recovery is complete only when the connected account is not left negative
  -- after a confirmed reversal, or when later earnings have offset the debt.
  v_recovered := coalesce(p_reversal_confirmed, false) and v_available >= 0;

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

  if v_recovered then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    ) values (
      v_row.supplier_id,
      v_row.booking_id,
      'supplier_recovery',
      public.commercial_minor_to_amount(v_row.original_minor),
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
    'platform_exposure_minor', case when v_available < 0 then abs(v_available) else 0 end
  );
end;
$$;

revoke all on function public.record_recovery_balance_check(uuid, bigint, boolean) from public;
revoke all on function public.record_recovery_balance_check(uuid, bigint, boolean) from anon, authenticated;
grant execute on function public.record_recovery_balance_check(uuid, bigint, boolean) to service_role;

-- Confirm a Stripe reversal without treating it as recovered money.
create or replace function public.confirm_connect_transfer_reversal(
  p_reversal_attempt_id uuid,
  p_stripe_reversal_id text,
  p_amount_minor bigint default null,
  p_outcome text default 'succeeded'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.supplier_transfer_reversal_attempts;
  v_attempt public.supplier_transfer_attempts;
  v_outcome text := lower(coalesce(nullif(btrim(p_outcome), ''), 'succeeded'));
  v_stripe text := nullif(btrim(coalesce(p_stripe_reversal_id, '')), '');
  v_amount bigint;
  v_obligation jsonb;
begin
  select * into v_row
  from public.supplier_transfer_reversal_attempts
  where id = p_reversal_attempt_id
  for update;

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'reversal_attempt_not_found');
  end if;

  if v_row.status = 'succeeded' and v_row.stripe_reversal_id is not null then
    return jsonb_build_object('ok', true, 'already', true, 'recovered', false, 'reversal_confirmed', true);
  end if;

  select * into v_attempt from public.supplier_transfer_attempts where id = v_row.transfer_attempt_id;

  if v_outcome in ('failed', 'unavailable') then
    update public.supplier_transfer_reversal_attempts
      set status = v_outcome,
          error_code = v_outcome,
          error_message = coalesce(error_message, 'Stripe reversal ' || v_outcome),
          updated_at = now()
    where id = v_row.id;

    insert into public.supplier_payout_exceptions (
      supplier_id, payout_period_id, transfer_attempt_id, reason_code, detail, status
    ) values (
      v_row.supplier_id,
      v_row.payout_period_id,
      v_row.transfer_attempt_id,
      'transfer_reversal_' || v_outcome,
      'Reversal attempt ' || v_row.id::text || ' outcome=' || v_outcome,
      'open'
    );

    perform public.upsert_supplier_recovery_obligation(
      v_row.booking_id,
      v_row.amount_minor,
      'Transfer reversal ' || v_outcome || ' — supplier debt remains outstanding'
    );

    return jsonb_build_object('ok', true, 'recovered', false, 'status', v_outcome);
  end if;

  if v_stripe is null then
    return jsonb_build_object('ok', false, 'error', 'stripe_reversal_id_required');
  end if;

  v_amount := coalesce(nullif(p_amount_minor, 0), v_row.amount_minor);

  update public.supplier_transfer_reversal_attempts
    set status = 'succeeded',
        stripe_reversal_id = v_stripe,
        amount_minor = v_amount,
        recovered_confirmed_at = null,
        updated_at = now()
  where id = v_row.id;

  update public.supplier_transfer_attempts
    set status = 'reversed',
        error_code = coalesce(error_code, 'transfer_reversed'),
        error_message = coalesce(error_message, 'Stripe transfer reversal confirmed'),
        updated_at = now()
  where id = v_row.transfer_attempt_id
    and status in ('transfer_completed', 'reversed');

  update public.supplier_payout_periods
    set connect_lifecycle = 'reversed',
        updated_at = now()
  where id = v_row.payout_period_id;

  v_obligation := public.upsert_supplier_recovery_obligation(
    v_row.booking_id,
    v_amount,
    'Stripe reversal confirmed. Recovery stays outstanding until the connected balance is checked.'
  );

  update public.supplier_recovery_obligations
    set status = 'reversal_confirmed',
        reversal_attempt_id = v_row.id,
        transfer_attempt_id = v_row.transfer_attempt_id,
        updated_at = now()
  where booking_id = v_row.booking_id
    and status <> 'recovered';

  insert into public.financial_audit_log (
    action, booking_id, supplier_id, amount_minor, currency, reason, provider_ref, after_state
  ) values (
    'confirm_connect_transfer_reversal',
    v_row.booking_id,
    v_row.supplier_id,
    v_amount,
    coalesce(v_attempt.currency, 'EUR'),
    'Stripe confirmed transfer reversal. Recovery is not settled until connected balance is checked.',
    v_stripe,
    jsonb_build_object(
      'reversal_attempt_id', v_row.id,
      'transfer_attempt_id', v_row.transfer_attempt_id,
      'obligation', v_obligation,
      'recovered', false
    )
  );

  return jsonb_build_object(
    'ok', true,
    'recovered', false,
    'reversal_confirmed', true,
    'obligation', v_obligation
  );
end;
$$;

revoke all on function public.confirm_connect_transfer_reversal(uuid, text, bigint, text) from public;
revoke all on function public.confirm_connect_transfer_reversal(uuid, text, bigint, text) from anon, authenticated;
grant execute on function public.confirm_connect_transfer_reversal(uuid, text, bigint, text) to service_role;

-- Keep recovery debt when a post-payout refund is recorded.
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

  v_source := p_booking_id::text || ':recovery:' || v_delta::text;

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
    'already', v_id is null,
    'obligation', v_obligation
  );
end;
$$;

revoke all on function public.commercial_record_post_payout_recovery(uuid, bigint, text) from public;
grant execute on function public.commercial_record_post_payout_recovery(uuid, bigint, text) to service_role;

-- Recalculate unpaid periods when an earning is unlinked after refund/hold.
create or replace function public.recalculate_unpaid_periods_for_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period uuid;
  v_results jsonb := '[]'::jsonb;
begin
  for v_period in
    select distinct e.payout_period_id
    from public.supplier_earning_items e
    join public.supplier_payout_periods p on p.id = e.payout_period_id
    where e.booking_id = p_booking_id
      and lower(p.status) in ('ready', 'approved', 'drafting')
  loop
    v_results := v_results || jsonb_build_array(public.recalculate_unpaid_payout_period(v_period));
  end loop;
  return jsonb_build_object('ok', true, 'results', v_results);
end;
$$;

revoke all on function public.recalculate_unpaid_periods_for_booking(uuid) from public;
revoke all on function public.recalculate_unpaid_periods_for_booking(uuid) from anon, authenticated;
grant execute on function public.recalculate_unpaid_periods_for_booking(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Overdue tour completion visibility. Duration alone never completes a tour.
-- ---------------------------------------------------------------------------
create or replace function public.list_overdue_tour_completions(p_now timestamptz default now())
returns table (
  booking_id uuid,
  supplier_id uuid,
  public_reference text,
  booking_date date,
  service_fulfillment_status text,
  official_start_at timestamptz,
  expected_completion_at timestamptz,
  hours_overdue numeric
)
language sql
stable
security definer
set search_path = public
as $$
  select
    b.id,
    l.supplier_id,
    b.public_reference,
    b.booking_date,
    b.service_fulfillment_status,
    public.booking_official_start_at(b),
    public.booking_service_completion_at(b),
    round(extract(epoch from (p_now - public.booking_service_completion_at(b))) / 3600.0, 1)
  from public.bookings b
  join public.listings l on l.id = b.listing_id
  where public.booking_is_tour(b.id)
    and lower(coalesce(b.payment_status, '')) in ('paid', 'complete', 'succeeded')
    and lower(coalesce(b.status, '')) not in ('cancelled', 'refunded')
    and lower(coalesce(b.service_fulfillment_status, 'scheduled')) not in ('completed', 'no_show', 'disputed')
    and public.booking_service_completion_at(b) is not null
    and public.booking_service_completion_at(b) <= p_now
  order by public.booking_service_completion_at(b) asc
  limit 500;
$$;

revoke all on function public.list_overdue_tour_completions(timestamptz) from public;
revoke all on function public.list_overdue_tour_completions(timestamptz) from anon, authenticated;
grant execute on function public.list_overdue_tour_completions(timestamptz) to service_role;

create or replace function public.supplier_financial_readiness(p_supplier_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.supplier_profiles%rowtype;
  v_identity jsonb;
  v_debt bigint := 0;
begin
  select * into v_profile from public.supplier_profiles where id = p_supplier_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'supplier_not_found');
  end if;
  v_identity := public.supplier_payable_connect_account(p_supplier_id);
  v_debt := public.supplier_outstanding_recovery_minor(p_supplier_id, coalesce(v_profile.connect_default_currency, 'EUR'));

  return jsonb_build_object(
    'ok', true,
    'supplier_id', p_supplier_id,
    'traverion_application_approved', lower(coalesce(v_profile.verification_status, '')) = 'verified',
    'identity_verification_complete', coalesce(v_profile.connect_details_submitted, false),
    'stripe_onboarding_complete', coalesce(v_profile.connect_onboarding_status, '') = 'complete',
    'bank_details_submitted', coalesce(v_profile.payout_verification_status, '') in ('verified', 'pending')
      or v_profile.payout_iban_last4 is not null,
    'transfers_enabled', coalesce((v_identity->>'ok')::boolean, false),
    'payouts_enabled', coalesce(v_profile.connect_payouts_enabled, false),
    'additional_information_required',
      jsonb_array_length(coalesce(v_profile.connect_requirements_currently_due, '[]'::jsonb)) > 0
      or jsonb_array_length(coalesce(v_profile.connect_requirements_past_due, '[]'::jsonb)) > 0,
    'restricted', coalesce(v_profile.connect_onboarding_status, '') in ('restricted', 'rejected'),
    'account_closed', v_profile.connect_disabled_reason = 'account_closed'
      or v_profile.connect_account_closed_at is not null,
    'financially_ready', coalesce((v_identity->>'ok')::boolean, false)
      and lower(coalesce(v_profile.verification_status, '')) = 'verified',
    'block_reasons', coalesce(v_identity->'reasons', '[]'::jsonb),
    'outstanding_recovery_minor', v_debt,
    'connect', v_identity
  );
end;
$$;

revoke all on function public.supplier_financial_readiness(uuid) from public;
revoke all on function public.supplier_financial_readiness(uuid) from anon, authenticated;
grant execute on function public.supplier_financial_readiness(uuid) to service_role;

comment on function public.approve_supplier_payout_period(uuid, uuid, text) is
  'Owner approval of a prepared payout period. Does not create a Stripe transfer.';
comment on function public.confirm_connect_transfer_reversal(uuid, text, bigint, text) is
  'Records a Stripe reversal id. Does not mark supplier recovery settled.';
