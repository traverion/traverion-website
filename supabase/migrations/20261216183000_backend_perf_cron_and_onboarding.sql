-- Idle onboarding minutes must not open Vault or call the worker.
-- Health checks must not read the whole cron history.
-- Cron history is operational logging. Succeeded rows are kept for 7 days,
-- failed rows for 30 days, and anything still connecting or running is kept.
-- Rollback: supabase/rollbacks/20261216183000_backend_perf_cron_and_onboarding.sql
-- The rollback stops further deletion. Rows already deleted stay deleted.
-- Does not change supplier records, Stripe recipients, or financial gates.

create index if not exists supplier_onboarding_jobs_due_idx
  on public.supplier_onboarding_jobs (next_attempt_at)
  where status in ('queued', 'retry', 'waiting');

comment on index public.supplier_onboarding_jobs_due_idx is
  'Due onboarding jobs. Same status list as claim_supplier_onboarding_jobs.';

create table if not exists internal.cron_stalled_launch_watch (
  runid bigint primary key,
  jobid bigint,
  noticed_at timestamptz not null default now()
);

revoke all on table internal.cron_stalled_launch_watch from public, anon, authenticated;

comment on table internal.cron_stalled_launch_watch is
  'Cron launches seen with status connecting and no start time. Rechecked by primary key after the scan cursor moves past them.';

-- cron.job_run_details is owned by supabase_admin. This role can read and
-- delete it, and cannot add an index or a trigger. The scan cursor is the
-- last run id examined. It moves only across rows that can no longer appear
-- or change without the watch table noticing.
create table if not exists internal.cron_stall_scan_cursor (
  singleton boolean primary key default true check (singleton),
  last_runid bigint not null,
  updated_at timestamptz not null default now()
);

revoke all on table internal.cron_stall_scan_cursor from public, anon, authenticated;

comment on table internal.cron_stall_scan_cursor is
  'Highest examined cron.job_run_details run id. Never moves backward.';

insert into internal.cron_stall_scan_cursor (singleton, last_runid)
values (true, 0)
on conflict (singleton) do nothing;

create or replace function public.supplier_onboarding_backfill_ids(p_limit integer)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.id
  from public.supplier_profiles p
  where p.verification_submitted_at is not null
    and p.stripe_connected_account_id is null
    and p.archived_at is null
    and p.verification_status = 'pending'
    and exists (
      select 1
      from public.live_custom_onboarding_allowlist a
      where a.supplier_id = p.id
    )
    and not exists (
      select 1
      from public.supplier_onboarding_jobs j
      where j.supplier_id = p.id
    )
  order by p.verification_submitted_at, p.id
  limit least(greatest(coalesce(p_limit, 10), 1), 10);
$$;

comment on function public.supplier_onboarding_backfill_ids(integer) is
  'Allowlisted pending profiles with a saved application, no recipient, and no onboarding job. Eligibility is applied before the limit.';

revoke all on function public.supplier_onboarding_backfill_ids(integer) from public, anon, authenticated;
grant execute on function public.supplier_onboarding_backfill_ids(integer) to postgres, service_role;

create or replace function internal.onboarding_launch_required()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.supplier_onboarding_jobs j
    where j.status in ('queued', 'retry', 'waiting')
      and j.next_attempt_at <= now()
      and (j.locked_at is null or j.locked_at < now() - interval '3 minutes')
  )
  or exists (
    select 1
    from public.supplier_onboarding_jobs j
    where j.status = 'running'
      and j.locked_at < now() - interval '3 minutes'
  )
  or exists (
    select 1
    from public.supplier_onboarding_backfill_ids(1)
  );
$$;

comment on function internal.onboarding_launch_required() is
  'True when the onboarding worker has claimable work, a stale running job, or an allowlisted pending profile with no job. Matches claim_supplier_onboarding_jobs and process-supplier-onboarding.';

revoke all on function internal.onboarding_launch_required() from public, anon, authenticated;
grant execute on function internal.onboarding_launch_required() to postgres;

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

  -- Claimable jobs, stale running jobs, and allowlisted profiles with no job.
  -- Work committed after this check waits for the next minute.
  if not internal.onboarding_launch_required() then
    perform pg_advisory_unlock(hashtext('process-supplier-onboarding'));
    return 0;
  end if;

  select decrypted_secret into worker_secret
  from vault.decrypted_secrets
  where name = 'email_delivery_cron_secret'
  limit 1;
  if worker_secret is null or length(worker_secret) < 32 then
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

create or replace function internal.prune_cron_job_run_details(p_batch integer default 2000)
returns integer
language plpgsql
security definer
set search_path = cron, pg_temp
as $$
declare
  started timestamptz := clock_timestamp();
  batch_size integer := least(greatest(coalesce(p_batch, 2000), 1), 2000);
  removed integer := 0;
  total integer := 0;
  rounds integer := 0;
begin
  if to_regclass('cron.job_run_details') is null then
    return 0;
  end if;
  perform set_config('statement_timeout', '8000', true);
  loop
    exit when rounds >= 5;
    exit when clock_timestamp() > started + interval '2 seconds';
    with oldest as (
      select runid
      from cron.job_run_details
      order by runid
      limit batch_size
    ),
    doomed as (
      select d.runid
      from cron.job_run_details d
      join oldest o on o.runid = d.runid
      where (
        d.status = 'succeeded'
        and d.end_time < now() - interval '7 days'
      ) or (
        d.status = 'failed'
        and d.end_time < now() - interval '30 days'
      )
    )
    delete from cron.job_run_details d
    using doomed
    where d.runid = doomed.runid
      and (
        (d.status = 'succeeded' and d.end_time < now() - interval '7 days')
        or (d.status = 'failed' and d.end_time < now() - interval '30 days')
      );
    get diagnostics removed = row_count;
    rounds := rounds + 1;
    total := total + removed;
    exit when removed = 0;
  end loop;
  return total;
end;
$$;

revoke all on function internal.prune_cron_job_run_details(integer) from public, anon, authenticated;
grant execute on function internal.prune_cron_job_run_details(integer) to postgres;

create or replace function internal.run_ops_housekeeping()
returns jsonb
language plpgsql
security definer
set search_path = internal, public
as $$
declare
  archived integer := 0;
  pruned integer := 0;
begin
  archived := internal.archive_dangling_supplier_team_members();
  pruned := internal.prune_cron_job_run_details(2000);
  return jsonb_build_object(
    'archived_dangling_team_rows', archived,
    'cron_history_rows_removed', pruned,
    'money_movement', false
  );
end;
$$;

revoke all on function internal.run_ops_housekeeping() from public, anon, authenticated;
grant execute on function internal.run_ops_housekeeping() to postgres;

-- Dangling team rows are created only when a login is removed after the
-- membership exists. The live-login trigger already blocks a new row.
-- Once a day is enough. The five-minute health check no longer calls it.
do $$
begin
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job where jobname = 'ops-housekeeping') then
    perform cron.unschedule('ops-housekeeping');
  end if;
  if to_regclass('cron.job') is not null then
    perform cron.schedule(
      'ops-housekeeping',
      '17 3 * * *',
      'select internal.run_ops_housekeeping()'
    );
  end if;
end $$;

-- Rebuild the 64-bit transaction id from a tuple xmin the way Postgres does
-- when the 32-bit counter has wrapped. Numeric comparison of the raw xmin
-- treats a new epoch's small ids as older than the previous epoch.
create or replace function internal.xid_precedes_snapshot_xmin(p_xmin xid, p_horizon xid8, p_next xid8)
returns boolean
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  select
    (
      case
        when p_xmin::text::bigint > (p_next::text::bigint % 4294967296::bigint)
          then greatest((p_next::text::bigint / 4294967296::bigint) - 1, 0::bigint)
        else p_next::text::bigint / 4294967296::bigint
      end
    ) * 4294967296::bigint
    + p_xmin::text::bigint
    < p_horizon::text::bigint
$$;

revoke all on function internal.xid_precedes_snapshot_xmin(xid, xid8, xid8) from public, anon, authenticated;
grant execute on function internal.xid_precedes_snapshot_xmin(xid, xid8, xid8) to postgres;

create or replace function internal.sync_cron_stalled_launches()
returns integer
language plpgsql
security definer
set search_path = internal, cron, pg_temp
as $$
declare
  v_last bigint;
  v_block bigint;
  v_new bigint;
  v_horizon xid8;
  v_next xid8;
  v_count integer := 0;
begin
  perform set_config('statement_timeout', '8000', true);

  insert into internal.cron_stall_scan_cursor (singleton, last_runid)
  values (true, 0)
  on conflict (singleton) do nothing;

  select last_runid into v_last
  from internal.cron_stall_scan_cursor
  where singleton
  for update;

  if to_regclass('cron.job_run_details') is null then
    select count(*) into v_count from internal.cron_stalled_launch_watch;
    return v_count;
  end if;

  -- A row is safe to pass only when its transaction id precedes every
  -- transaction that is still open. The comparison keeps the 32-bit epoch.
  v_horizon := pg_snapshot_xmin(pg_current_snapshot());
  v_next := pg_snapshot_xmax(pg_current_snapshot());

  insert into internal.cron_stalled_launch_watch (runid, jobid)
  select d.runid, d.jobid
  from cron.job_run_details d
  where d.runid > v_last
    and d.status = 'connecting'
    and d.start_time is null
  on conflict (runid) do nothing;

  delete from internal.cron_stalled_launch_watch w
  where not exists (
    select 1
    from cron.job_run_details d
    where d.runid = w.runid
      and d.status = 'connecting'
      and d.start_time is null
  );

  select min(d.runid) into v_block
  from cron.job_run_details d
  where d.runid > v_last
    and not (
      internal.xid_precedes_snapshot_xmin(d.xmin, v_horizon, v_next)
      and (
        (d.status in ('succeeded', 'failed') and d.end_time is not null)
        or (
          d.status = 'connecting'
          and d.start_time is null
          and exists (
            select 1
            from internal.cron_stalled_launch_watch w
            where w.runid = d.runid
          )
        )
      )
    );

  select coalesce(max(d.runid), v_last) into v_new
  from cron.job_run_details d
  where d.runid > v_last
    and (v_block is null or d.runid < v_block)
    and internal.xid_precedes_snapshot_xmin(d.xmin, v_horizon, v_next)
    and (
      (d.status in ('succeeded', 'failed') and d.end_time is not null)
      or (
        d.status = 'connecting'
        and d.start_time is null
        and exists (
          select 1
          from internal.cron_stalled_launch_watch w
          where w.runid = d.runid
        )
      )
    );

  if v_new > v_last then
    update internal.cron_stall_scan_cursor
    set last_runid = v_new,
        updated_at = clock_timestamp()
    where singleton;
  end if;

  select count(*) into v_count from internal.cron_stalled_launch_watch;
  return v_count;
end;
$$;

revoke all on function internal.sync_cron_stalled_launches() from public, anon, authenticated;
grant execute on function internal.sync_cron_stalled_launches() to postgres;

create or replace function internal.collect_ops_health()
returns jsonb
language plpgsql
security definer
set search_path = public, cron, net, internal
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
  connecting_n := internal.sync_cron_stalled_launches();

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
    'dangling_team_archive', 'daily',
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

-- One examination at apply time, using the same cursor rules as the health check.
select internal.sync_cron_stalled_launches();
