-- Allow a legitimate supplier archive when only historical bookings and
-- financial records remain. Upcoming paid customer obligations still block.
-- Returning legal entities reauthorize a retained live Connect account instead
-- of creating a duplicate. Does not enable payout execution or transfers.

create or replace function public.supplier_archive_blockers(p_supplier_id uuid)
returns text
language plpgsql
stable
as $$
begin
  if exists (
    select 1
    from public.listings l
    join public.bookings b on b.listing_id = l.id
    where l.supplier_id = p_supplier_id
      and lower(trim(coalesce(b.status, ''))) is distinct from 'cancelled'
      and lower(trim(coalesce(b.payment_status, ''))) in ('paid', 'complete', 'succeeded')
      and coalesce(b.check_out, b.booking_date) >= (timezone('utc', now()))::date
  ) then
    return 'This supplier has upcoming paid bookings. Archive is blocked while customer obligations remain.';
  end if;
  if exists (
    select 1 from public.booking_financial_holds
    where supplier_id = p_supplier_id and active
  ) then
    return 'This supplier has an active financial hold. Archive is blocked.';
  end if;
  if exists (
    select 1 from public.supplier_payout_exceptions
    where supplier_id = p_supplier_id and status in ('open', 'acknowledged')
  ) then
    return 'This supplier has an open payout exception. Archive is blocked.';
  end if;
  return null;
end;
$$;

comment on function public.supplier_archive_blockers(uuid) is
  'Blocks archive for upcoming paid bookings, active holds, and open payout exceptions. Historical bookings, earnings, and ledger rows stay attached.';

create or replace function public.retained_connect_account_for_reapplication(p_supplier_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reg text;
  v_count integer := 0;
  v_account text;
  v_archived_id uuid;
begin
  if p_supplier_id is null then
    return jsonb_build_object('found', false, 'reason', 'supplier_required');
  end if;

  select nullif(trim(company_registration_number), '')
    into v_reg
  from public.supplier_profiles
  where id = p_supplier_id;

  if v_reg is null then
    return jsonb_build_object('found', false, 'reason', 'registration_number_missing');
  end if;

  select count(*)::integer
    into v_count
  from public.supplier_profiles p
  where p.id <> p_supplier_id
    and p.archived_at is not null
    and nullif(trim(p.company_registration_number), '') = v_reg
    and nullif(trim(p.stripe_connected_account_id), '') is not null
    and p.connect_account_livemode is true
    and coalesce(p.connect_disabled_reason, '') is distinct from 'account_closed'
    and p.connect_account_closed_at is null;

  if v_count = 0 then
    return jsonb_build_object('found', false, 'reason', 'none');
  end if;
  if v_count > 1 then
    return jsonb_build_object('found', false, 'reason', 'ambiguous_retained_account');
  end if;

  select p.id, p.stripe_connected_account_id
    into v_archived_id, v_account
  from public.supplier_profiles p
  where p.id <> p_supplier_id
    and p.archived_at is not null
    and nullif(trim(p.company_registration_number), '') = v_reg
    and nullif(trim(p.stripe_connected_account_id), '') is not null
    and p.connect_account_livemode is true
    and coalesce(p.connect_disabled_reason, '') is distinct from 'account_closed'
    and p.connect_account_closed_at is null;

  return jsonb_build_object(
    'found', true,
    'account_id', v_account,
    'archived_supplier_id', v_archived_id
  );
end;
$$;

revoke all on function public.retained_connect_account_for_reapplication(uuid) from public, anon, authenticated;
grant execute on function public.retained_connect_account_for_reapplication(uuid) to service_role;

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
  v_retained jsonb;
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

  v_retained := public.retained_connect_account_for_reapplication(p_supplier_id);
  if coalesce((v_retained->>'found')::boolean, false) then
    return jsonb_build_object(
      'action', 'reauthorize',
      'account_id', v_retained->>'account_id',
      'archived_supplier_id', v_retained->>'archived_supplier_id'
    );
  end if;
  if v_retained->>'reason' = 'ambiguous_retained_account' then
    return jsonb_build_object('action', 'refuse', 'reason', 'ambiguous_retained_account');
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

create or replace function public.reauthorize_retained_connect_account(p_supplier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.supplier_profiles%rowtype;
  v_retained jsonb;
  v_archived public.supplier_profiles%rowtype;
  v_account text;
begin
  if p_supplier_id is null then
    return jsonb_build_object('ok', false, 'reason', 'supplier_required');
  end if;

  select * into v_profile from public.supplier_profiles where id = p_supplier_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'supplier_not_found');
  end if;
  if v_profile.archived_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'archived');
  end if;
  if nullif(trim(coalesce(v_profile.stripe_connected_account_id, '')), '') is not null then
    return jsonb_build_object('ok', true, 'action', 'reuse', 'account_id', v_profile.stripe_connected_account_id);
  end if;
  if v_profile.verification_submitted_at is null then
    return jsonb_build_object('ok', false, 'reason', 'application_not_submitted');
  end if;

  v_retained := public.retained_connect_account_for_reapplication(p_supplier_id);
  if not coalesce((v_retained->>'found')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', coalesce(v_retained->>'reason', 'none'));
  end if;

  v_account := v_retained->>'account_id';
  select * into v_archived
  from public.supplier_profiles
  where id = (v_retained->>'archived_supplier_id')::uuid
  for update;

  if v_archived.stripe_connected_account_id is distinct from v_account then
    return jsonb_build_object('ok', false, 'reason', 'retained_account_changed');
  end if;

  update public.supplier_profiles
  set
    connect_legacy_account_id = coalesce(connect_legacy_account_id, stripe_connected_account_id),
    stripe_connected_account_id = null,
    connect_create_claimed_at = null,
    updated_at = now()
  where id = v_archived.id;

  update public.supplier_profiles
  set
    stripe_connected_account_id = v_account,
    connect_account_livemode = v_archived.connect_account_livemode,
    connect_account_type = v_archived.connect_account_type,
    connect_onboarding_status = v_archived.connect_onboarding_status,
    connect_payouts_enabled = v_archived.connect_payouts_enabled,
    connect_details_submitted = v_archived.connect_details_submitted,
    connect_disabled_reason = v_archived.connect_disabled_reason,
    connect_requirements_currently_due = v_archived.connect_requirements_currently_due,
    connect_requirements_past_due = v_archived.connect_requirements_past_due,
    stripe_transfers_status = v_archived.stripe_transfers_status,
    connect_country = v_archived.connect_country,
    connect_default_currency = v_archived.connect_default_currency,
    payout_iban_last4 = v_archived.payout_iban_last4,
    connect_last_synced_at = v_archived.connect_last_synced_at,
    connect_create_claimed_at = null,
    updated_at = now()
  where id = p_supplier_id;

  return jsonb_build_object(
    'ok', true,
    'action', 'reauthorize',
    'account_id', v_account,
    'archived_supplier_id', v_archived.id
  );
end;
$$;

revoke all on function public.reauthorize_retained_connect_account(uuid) from public, anon, authenticated;
grant execute on function public.reauthorize_retained_connect_account(uuid) to service_role;

comment on function public.reauthorize_retained_connect_account(uuid) is
  'Moves a retained live Connect account from an archived matching legal entity onto a submitted reapplication. Does not approve the new supplier or copy Traverion verification.';

create table if not exists internal.royal_nordic_reset_backup (
  id uuid primary key default gen_random_uuid(),
  captured_at timestamptz not null default now(),
  label text not null,
  payload jsonb not null
);

revoke all on table internal.royal_nordic_reset_backup from public, anon, authenticated;
grant usage on schema internal to postgres, service_role;
grant select, insert on table internal.royal_nordic_reset_backup to postgres, service_role;

comment on table internal.royal_nordic_reset_backup is
  'Access-controlled Royal Nordic reset backup. Restore archived suppliers with restore_supplier, then republish the listing from the stored listing row. Do not rewrite historical bookings or ledger rows.';
