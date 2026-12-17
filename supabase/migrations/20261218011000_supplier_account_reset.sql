-- Supplier payout-account reset audit and the safety checks the reset action
-- must pass before Stripe closure. Does not change payout gates or supplier rows.

create table if not exists public.supplier_account_reset_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  supplier_id uuid not null references public.supplier_profiles (id) on delete restrict,
  stripe_account_id text not null,
  actor_id uuid,
  phase text not null,
  reason text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint supplier_account_reset_events_phase_len check (char_length(phase) between 1 and 40),
  constraint supplier_account_reset_events_reason_len check (reason is null or char_length(reason) <= 500)
);

create index if not exists supplier_account_reset_events_supplier_idx
  on public.supplier_account_reset_events (supplier_id, created_at desc);

alter table public.supplier_account_reset_events enable row level security;
revoke all on table public.supplier_account_reset_events from public, anon, authenticated;
grant select, insert on table public.supplier_account_reset_events to service_role;

comment on table public.supplier_account_reset_events is
  'Append-only audit of an administrator payout-account reset. Detail must not contain secrets.';

create or replace function public.supplier_reset_safety(p_supplier_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_blocker text;
begin
  if p_supplier_id is null then
    return jsonb_build_object('archive_blocker', 'supplier_id_required');
  end if;
  v_blocker := public.supplier_archive_blockers(p_supplier_id);
  return jsonb_build_object(
    'archive_blocker', v_blocker,
    'bookings', (
      select count(*)
      from public.listings l
      join public.bookings b on b.listing_id = l.id
      where l.supplier_id = p_supplier_id
    ),
    'transfers', (select count(*) from public.supplier_transfer_attempts where supplier_id = p_supplier_id),
    'bank_payouts', (select count(*) from public.supplier_bank_payout_attempts where supplier_id = p_supplier_id),
    'payout_periods', (select count(*) from public.supplier_payout_periods where supplier_id = p_supplier_id),
    'earning_items', (select count(*) from public.supplier_earning_items where supplier_id = p_supplier_id),
    'ledger_entries', (select count(*) from public.supplier_ledger_entries where supplier_id = p_supplier_id),
    'active_holds', (
      select count(*) from public.booking_financial_holds
      where supplier_id = p_supplier_id and active
    ),
    'open_payout_exceptions', (
      select count(*) from public.supplier_payout_exceptions
      where supplier_id = p_supplier_id and status in ('open', 'acknowledged')
    ),
    'recovery_minor', public.supplier_outstanding_recovery_minor(p_supplier_id, 'EUR')
  );
end;
$$;

revoke all on function public.supplier_reset_safety(uuid) from public, anon, authenticated;
grant execute on function public.supplier_reset_safety(uuid) to service_role;

create or replace function public.supplier_reset_email_in_use(p_email text)
returns boolean
language sql
stable
security definer
set search_path = auth, public
as $$
  select exists (
    select 1
    from auth.users
    where lower(email) = lower(trim(coalesce(p_email, '')))
      and length(trim(coalesce(p_email, ''))) > 3
  );
$$;

revoke all on function public.supplier_reset_email_in_use(text) from public, anon, authenticated;
grant execute on function public.supplier_reset_email_in_use(text) to service_role;

create or replace function public.claim_connect_account_create(p_supplier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
  v_claimed timestamptz;
  v_archived timestamptz;
  v_disabled text;
begin
  if p_supplier_id is null then
    return jsonb_build_object('action', 'refuse', 'reason', 'supplier_required');
  end if;

  select stripe_connected_account_id, connect_create_claimed_at, archived_at, connect_disabled_reason
    into v_id, v_claimed, v_archived, v_disabled
  from public.supplier_profiles
  where id = p_supplier_id
  for update;

  if not found then
    return jsonb_build_object('action', 'refuse', 'reason', 'supplier_not_found');
  end if;

  if v_archived is not null or v_disabled = 'account_closed' then
    return jsonb_build_object(
      'action', 'refuse',
      'reason', case when v_archived is not null then 'archived' else 'account_closed' end
    );
  end if;

  if v_id is not null and length(btrim(v_id)) > 0 then
    return jsonb_build_object('action', 'reuse', 'account_id', v_id);
  end if;

  if v_claimed is not null and v_claimed > now() - interval '2 minutes' then
    return jsonb_build_object('action', 'in_progress');
  end if;

  update public.supplier_profiles
    set connect_create_claimed_at = now()
    where id = p_supplier_id;

  return jsonb_build_object('action', 'create');
end;
$$;

revoke all on function public.claim_connect_account_create(uuid) from public, anon, authenticated;
grant execute on function public.claim_connect_account_create(uuid) to service_role;
