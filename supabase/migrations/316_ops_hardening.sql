-- Operational hardening. Does not enable payouts, transfers, live account
-- creation, public onboarding, or rental checkout.
-- Orphan team rows are archived only when the login and the supplier profile
-- are both gone. They are not reassigned.

create schema if not exists internal;
revoke all on schema internal from public, anon, authenticated;
grant usage on schema internal to postgres;

create table if not exists public.supplier_team_orphan_archive (
  id bigint generated always as identity primary key,
  supplier_id text not null,
  user_id text not null,
  role text not null,
  label text,
  membership_created_at timestamptz,
  archived_at timestamptz not null default now(),
  reason text not null,
  unique (supplier_id, user_id)
);

alter table public.supplier_team_orphan_archive enable row level security;
revoke all on public.supplier_team_orphan_archive from public, anon, authenticated;

comment on table public.supplier_team_orphan_archive is
  'Historical team rows whose login and supplier profile are both gone. Retained for review. Not a reassignment.';

create or replace function internal.archive_dangling_supplier_team_members()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  removed integer := 0;
begin
  with doomed as (
    select stm.supplier_id, stm.user_id, stm.role, stm.label, stm.created_at
    from public.supplier_team_members stm
    where stm.supplier_id = stm.user_id
      and stm.role = 'owner'
      and not exists (
        select 1 from auth.users u where u.id::text = stm.user_id
      )
      and not exists (
        select 1 from public.supplier_profiles p where p.id::text = stm.supplier_id
      )
  ),
  archived as (
    insert into public.supplier_team_orphan_archive (
      supplier_id, user_id, role, label, membership_created_at, reason
    )
    select
      supplier_id,
      user_id,
      role,
      label,
      created_at,
      'auth_user_and_supplier_profile_missing'
    from doomed
    on conflict (supplier_id, user_id) do nothing
    returning supplier_id, user_id
  )
  delete from public.supplier_team_members stm
  using doomed d
  where stm.supplier_id = d.supplier_id
    and stm.user_id = d.user_id;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function internal.archive_dangling_supplier_team_members() from public, anon, authenticated;
grant execute on function internal.archive_dangling_supplier_team_members() to postgres;

create or replace function public.supplier_team_member_must_reference_live_login()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not exists (select 1 from auth.users u where u.id::text = new.user_id) then
    raise exception 'team member login does not exist';
  end if;
  if new.supplier_id is distinct from new.user_id
     and not exists (
       select 1 from public.supplier_profiles p where p.id::text = new.supplier_id
     ) then
    raise exception 'supplier profile is required before adding another team member';
  end if;
  return new;
end;
$$;

drop trigger if exists supplier_team_member_live_login on public.supplier_team_members;
create trigger supplier_team_member_live_login
  before insert or update on public.supplier_team_members
  for each row
  execute function public.supplier_team_member_must_reference_live_login();

create or replace function public.supplier_onboarding_field_gaps(p_supplier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean := false;
  missing text[] := array[]::text[];
  profile public.supplier_profiles%rowtype;
begin
  if auth.uid() is not null then
    allowed := public.is_supplier_account_editor(p_supplier_id)
      or coalesce(public.is_traverion_panel_admin(), false);
  else
    allowed := current_user in ('service_role', 'postgres', 'supabase_admin');
  end if;
  if not allowed then
    raise exception 'not allowed';
  end if;
  select * into profile from public.supplier_profiles where id = p_supplier_id;
  if not found then
    return jsonb_build_object('found', false, 'missing', jsonb_build_array(), 'writes', false);
  end if;
  if nullif(btrim(coalesce(profile.contact_phone, '')), '') is null then
    missing := array_append(missing, 'contact_phone');
  end if;
  if not exists (
    select 1 from public.supplier_identity_private s where s.supplier_id = p_supplier_id
  ) then
    missing := array_append(missing, 'identity_record');
  end if;
  if nullif(btrim(coalesce(profile.payout_iban_last4, '')), '') is null then
    missing := array_append(missing, 'payout_iban_last4');
  end if;
  return jsonb_build_object(
    'found', true,
    'missing', to_jsonb(missing),
    'writes', false
  );
end;
$$;

revoke all on function public.supplier_onboarding_field_gaps(uuid) from public, anon;
grant execute on function public.supplier_onboarding_field_gaps(uuid) to authenticated, service_role;

comment on function public.supplier_onboarding_field_gaps(uuid) is
  'Reports newer onboarding fields that are absent. Does not invent or write phone, identity, or bank details.';

create table if not exists public.ops_health_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  ok boolean not null,
  critical boolean not null,
  report jsonb not null
);

alter table public.ops_health_reports enable row level security;
revoke all on public.ops_health_reports from public, anon, authenticated;
grant select on public.ops_health_reports to service_role;

create or replace function internal.collect_ops_health()
returns jsonb
language plpgsql
security definer
set search_path = public, cron, net
as $$
declare
  archived integer := 0;
  connecting_n integer := 0;
  email_job_count integer := 0;
  email_job_active boolean := true;
  sending_stuck integer := 0;
  email_failed integer := 0;
  webhook_failed integer := 0;
  webhook_stuck integer := 0;
  transfer_failed integer := 0;
  prepare_failed integer := 0;
  gate_open integer := 0;
  db_bytes bigint := 0;
  reasons text[] := array[]::text[];
  critical boolean := false;
  report jsonb;
  admin_email text;
  alert_key text;
begin
  archived := internal.archive_dangling_supplier_team_members();

  if to_regclass('cron.job_run_details') is not null then
    execute $q$
      select count(*)
      from cron.job_run_details
      where status = 'connecting'
        and start_time is null
    $q$ into connecting_n;
  end if;

  if to_regclass('cron.job') is not null then
    execute $q$
      select count(*), coalesce(bool_or(active), false)
      from cron.job
      where jobname = 'deliver-transactional-email'
    $q$ into email_job_count, email_job_active;
    if email_job_count = 0 then
      email_job_active := true;
    end if;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'transactional_email_log'
      and column_name = 'locked_at'
  ) then
    execute $q$
      select count(*)
      from public.transactional_email_log
      where status = 'sending'
        and locked_at is not null
        and locked_at < now() - interval '10 minutes'
    $q$ into sending_stuck;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'transactional_email_log'
      and column_name = 'updated_at'
  ) then
    execute $q$
      select count(*)
      from public.transactional_email_log
      where status = 'failed'
        and updated_at > now() - interval '30 minutes'
    $q$ into email_failed;
  else
    execute $q$
      select count(*)
      from public.transactional_email_log
      where status = 'failed'
        and created_at > now() - interval '30 minutes'
    $q$ into email_failed;
  end if;

  select count(*) into webhook_failed
  from public.stripe_webhook_events
  where status = 'failed'
    and received_at > now() - interval '30 minutes';

  select count(*) into webhook_stuck
  from public.stripe_webhook_events
  where status = 'received'
    and processed_at is null
    and received_at < now() - interval '15 minutes';

  if to_regclass('public.supplier_transfer_attempts') is not null then
    select count(*) into transfer_failed
    from public.supplier_transfer_attempts
    where status = 'transfer_failed'
      and updated_at > now() - interval '24 hours';
  end if;

  if to_regclass('public.supplier_payout_prepare_runs') is not null then
    select count(*) into prepare_failed
    from public.supplier_payout_prepare_runs
    where ok = false
      and created_at > now() - interval '24 hours';
  end if;

  select count(*) into gate_open
  from public.commercial_runtime_config
  where key in (
    'live_custom_onboarding_enabled',
    'supplier_onboarding_mode',
    'payout_execution_enabled',
    'stripe_connect_transfers_enabled',
    'payout_auto_prepare_enabled',
    'payout_pilot_prepare_enabled'
  )
    and coalesce(value_int, 0) <> 0;

  select pg_database_size(current_database()) into db_bytes;

  if connecting_n > 0 then
    reasons := array_append(reasons, 'cron_launch_stalled');
  end if;
  if not email_job_active then
    reasons := array_append(reasons, 'email_worker_inactive');
  end if;
  if sending_stuck > 0 then
    reasons := array_append(reasons, 'email_delivery_stuck');
  end if;
  if email_failed >= 5 then
    reasons := array_append(reasons, 'email_delivery_failures');
  end if;
  if webhook_failed >= 3 then
    reasons := array_append(reasons, 'payment_webhook_failures');
  end if;
  if webhook_stuck > 0 then
    reasons := array_append(reasons, 'payment_webhook_stuck');
  end if;
  if transfer_failed > 0 then
    reasons := array_append(reasons, 'financial_transfer_failed');
  end if;
  if prepare_failed > 0 then
    reasons := array_append(reasons, 'financial_prepare_failed');
  end if;
  if gate_open > 0 then
    reasons := array_append(reasons, 'financial_gate_opened');
  end if;

  critical := cardinality(reasons) > 0;
  report := jsonb_build_object(
    'reasons', to_jsonb(reasons),
    'archived_dangling_team_rows', archived,
    'email_job_active', email_job_active,
    'sending_stuck', sending_stuck,
    'email_failed_30m', email_failed,
    'webhook_failed_30m', webhook_failed,
    'webhook_stuck', webhook_stuck,
    'transfer_failed_24h', transfer_failed,
    'prepare_failed_24h', prepare_failed,
    'gates_open', gate_open,
    'database_bytes', db_bytes,
    'money_movement', false
  );

  insert into public.ops_health_reports (ok, critical, report)
  values (not critical, critical, report);

  if critical then
    begin
      select email into admin_email from public.admin limit 1;
    exception
      when undefined_table or undefined_column then
        admin_email := null;
    end;
    alert_key := 'ops-critical:' || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24');
    if admin_email is not null and not exists (
      select 1 from public.transactional_email_log where idempotency_key = alert_key
    ) then
      insert into public.transactional_email_log (
        idempotency_key, channel, template_key, recipient_email,
        entity_type, entity_id, status, payload, next_attempt_at
      ) values (
        alert_key,
        'staff',
        'ops_critical',
        admin_email,
        'ops_health',
        alert_key,
        'queued',
        jsonb_build_object(
          'from', 'Traverion <no-reply@traverion.com>',
          'to', jsonb_build_array(admin_email),
          'subject', 'Traverion production health needs attention',
          'text', 'A production health check found: ' || array_to_string(reasons, ', ') || '. No financial gate was changed.',
          'html', '<p>A production health check found: ' || array_to_string(reasons, ', ') || '.</p><p>No financial gate was changed.</p>'
        ),
        now()
      );
    end if;
  end if;

  return report;
end;
$$;

revoke all on function internal.collect_ops_health() from public, anon, authenticated;
grant execute on function internal.collect_ops_health() to postgres;

create or replace function internal.invoke_deliver_transactional_email()
returns bigint
language plpgsql
security definer
set search_path = internal, vault, net, extensions
as $$
declare
  request_id bigint;
  worker_secret text;
begin
  perform set_config('statement_timeout', '8000', true);
  select decrypted_secret into worker_secret
  from vault.decrypted_secrets
  where name = 'email_delivery_cron_secret'
  limit 1;
  if worker_secret is null or length(worker_secret) < 32 then
    raise exception 'email delivery worker secret is not configured';
  end if;
  select net.http_post(
    url := 'https://xcopqllkulxfkpunetbc.supabase.co/functions/v1/deliver-transactional-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || worker_secret
    ),
    body := '{"limit":20}'::jsonb,
    timeout_milliseconds := 8000
  ) into request_id;
  return request_id;
end;
$$;

revoke all on function internal.invoke_deliver_transactional_email() from public, anon, authenticated;
grant execute on function internal.invoke_deliver_transactional_email() to postgres;

do $$
begin
  begin
    if to_regclass('cron.job_run_details') is not null then
      update cron.job_run_details
      set status = 'failed',
          return_message = 'cleared stalled launch with no start time',
          end_time = now()
      where status = 'connecting'
        and start_time is null;
    end if;
  exception
    when insufficient_privilege or undefined_table then
      null;
  end;
  begin
    if to_regclass('cron.job') is not null
       and exists (select 1 from cron.job where jobname = 'deliver-transactional-email') then
      perform cron.unschedule('deliver-transactional-email');
      perform cron.schedule(
        'deliver-transactional-email',
        '*/5 * * * *',
        'select internal.invoke_deliver_transactional_email()'
      );
    end if;
    if to_regclass('cron.job') is not null
       and exists (select 1 from cron.job where jobname = 'ops-health-collect') then
      perform cron.unschedule('ops-health-collect');
    end if;
    if to_regclass('cron.job') is not null then
      perform cron.schedule(
        'ops-health-collect',
        '*/5 * * * *',
        'select internal.collect_ops_health()'
      );
    end if;
  exception
    when insufficient_privilege or undefined_table then
      null;
  end;
end $$;

select internal.archive_dangling_supplier_team_members();
select internal.collect_ops_health();
