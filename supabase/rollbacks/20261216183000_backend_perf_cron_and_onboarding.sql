-- Reverses 20261216183000_backend_perf_cron_and_onboarding.sql.
-- Restores the previous launcher and the five-minute health check.
-- Does not put back cron history rows that the daily prune already deleted.
-- Does not change supplier records, Stripe recipients, or financial gates.

do $$
begin
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job where jobname = 'ops-housekeeping') then
    perform cron.unschedule('ops-housekeeping');
  end if;
end $$;

create or replace function internal.invoke_process_supplier_onboarding()
returns bigint
language plpgsql
security definer
set search_path = internal, vault, net, extensions
as $$
declare
  request_id bigint;
  worker_secret text;
begin
  perform set_config('statement_timeout', '5000', true);
  if not pg_try_advisory_lock(hashtext('process-supplier-onboarding')) then
    return 0;
  end if;

  if exists (
    select 1
    from internal.worker_leases
    where name = 'process-supplier-onboarding'
      and locked_until > now()
  ) then
    perform pg_advisory_unlock(hashtext('process-supplier-onboarding'));
    return 0;
  end if;

  select decrypted_secret into worker_secret
  from vault.decrypted_secrets
  where name = 'email_delivery_cron_secret'
  limit 1;
  if worker_secret is null or length(worker_secret) < 32 then
    perform pg_advisory_unlock(hashtext('process-supplier-onboarding'));
    raise exception 'onboarding worker secret is not configured';
  end if;

  select net.http_post(
    url := 'https://xcopqllkulxfkpunetbc.supabase.co/functions/v1/process-supplier-onboarding',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || worker_secret
    ),
    body := '{"limit":5}'::jsonb,
    timeout_milliseconds := 120000
  ) into request_id;

  perform pg_advisory_unlock(hashtext('process-supplier-onboarding'));
  return request_id;
exception
  when others then
    perform pg_advisory_unlock(hashtext('process-supplier-onboarding'));
    raise;
end;
$$;

revoke all on function internal.invoke_process_supplier_onboarding() from public, anon, authenticated;
grant execute on function internal.invoke_process_supplier_onboarding() to postgres;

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

drop function if exists internal.run_ops_housekeeping();
drop function if exists internal.prune_cron_job_run_details(integer);
drop function if exists internal.sync_cron_stalled_launches();
drop function if exists internal.xid_precedes_snapshot_xmin(xid, xid8, xid8);
drop function if exists internal.onboarding_launch_required();
drop function if exists public.supplier_onboarding_backfill_ids(integer);
drop table if exists internal.cron_stalled_launch_watch;
drop table if exists internal.cron_stall_scan_cursor;
drop index if exists public.supplier_onboarding_jobs_due_idx;
