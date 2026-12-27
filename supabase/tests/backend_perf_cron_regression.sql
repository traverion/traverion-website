-- Executable checks for the onboarding launcher and the cron stall cursor.
-- Runs only against the throwaway database created by the regression test.

\set ON_ERROR_STOP on

create or replace function public.expect(name text, cond boolean, detail text)
returns void
language plpgsql
as $$
begin
  insert into public.regression_results (check_name, ok, detail)
  values (name, coalesce(cond, false), detail);
  if not coalesce(cond, false) then
    raise exception 'FAIL %: %', name, detail;
  end if;
end;
$$;

create or replace function public.http_count()
returns integer
language sql
as $$
  select count(*)::integer from net.http_log
$$;

create or replace function public.advisory_held()
returns integer
language sql
as $$
  select count(*)::integer
  from pg_locks
  where locktype = 'advisory'
    and pid = pg_backend_pid()
$$;

-- The 32-bit counter has wrapped when the next transaction id is in epoch 1.
-- A raw numeric compare treats every small new-epoch id as older than that horizon.
do $$
begin
  perform public.expect(
    'previous-epoch xid precedes the new epoch horizon',
    internal.xid_precedes_snapshot_xmin('4294967290'::xid, '4294967300'::xid8, '4294967306'::xid8),
    'epoch 0 xid 4294967290 is older than epoch 1 xid 4'
  );
  perform public.expect(
    'current-epoch xid does not look ancient after wrap',
    not internal.xid_precedes_snapshot_xmin('8'::xid, '4294967300'::xid8, '4294967306'::xid8),
    'epoch 1 xid 8 is newer than horizon xid 4; a numeric compare of 8 would say it is older'
  );
  perform public.expect(
    'current-epoch xid older than the horizon is safe',
    internal.xid_precedes_snapshot_xmin('3'::xid, '4294967300'::xid8, '4294967306'::xid8),
    'epoch 1 xid 3 precedes epoch 1 xid 4'
  );
  perform public.expect(
    'xid equal to the horizon is not yet safe',
    not internal.xid_precedes_snapshot_xmin('4'::xid, '4294967300'::xid8, '4294967306'::xid8),
    'the oldest open transaction is not in the past'
  );
  perform public.expect(
    'same-epoch xid before the horizon is safe',
    internal.xid_precedes_snapshot_xmin('50'::xid, '100'::xid8, '120'::xid8),
    '50 precedes 100'
  );
  perform public.expect(
    'same-epoch xid after the horizon is not safe',
    not internal.xid_precedes_snapshot_xmin('110'::xid, '100'::xid8, '120'::xid8),
    '110 does not precede 100'
  );
end;
$$;

create or replace procedure public.reset_launch()
language plpgsql
as $$
begin
  delete from net.http_log;
  update net.http_control set fail = false;
  delete from public.supplier_onboarding_jobs;
  delete from public.live_custom_onboarding_allowlist;
  delete from public.supplier_profiles;
  delete from internal.worker_leases;
  update vault.decrypted_secrets
  set decrypted_secret = repeat('s', 32)
  where name = 'email_delivery_cron_secret';
end;
$$;

do $$
declare
  request_id bigint;
  supplier uuid := '11111111-1111-4111-8111-111111111111';
begin
  call public.reset_launch();
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('idle returns before http', request_id = 0 and public.http_count() = 0 and public.advisory_held() = 0,
    'request=' || request_id || ' http=' || public.http_count() || ' locks=' || public.advisory_held());

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at, attempts)
  values (supplier, 'queued', now(), null, 0);
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('due queued job launches once and does not change the job',
    request_id = 42
      and public.http_count() = 1
      and (select timeout_milliseconds from net.http_log) = 120000
      and (select body from net.http_log) = '{"limit":5}'::jsonb
      and (select status from public.supplier_onboarding_jobs) = 'queued'
      and (select attempts from public.supplier_onboarding_jobs) = 0
      and public.advisory_held() = 0,
    'request=' || request_id || ' http=' || public.http_count());

  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('a second tick still sees the unclaimed job',
    request_id = 42 and public.http_count() = 2 and (select attempts from public.supplier_onboarding_jobs) = 0,
    'http=' || public.http_count());

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at)
  values (supplier, 'retry', now() + interval '10 minutes', null);
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('future retry waits', request_id = 0 and public.http_count() = 0, 'http=' || public.http_count());

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at)
  values (supplier, 'retry', now() - interval '1 second', null);
  perform public.expect('due retry launches', internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at)
  values (supplier, 'waiting', now(), now() - interval '1 minute');
  perform public.expect('recently locked waiting job is not claimable', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at)
  values (supplier, 'waiting', now(), now() - interval '4 minutes');
  perform public.expect('stale locked waiting job is claimable', internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at)
  values (supplier, 'running', now(), now());
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('fresh running job does not relaunch', request_id = 0 and public.http_count() = 0, 'http=' || public.http_count());

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at, attempts)
  values (supplier, 'running', now(), null, 3);
  perform public.expect('running job with no lock time is left to the worker predicate',
    not internal.onboarding_launch_required() and (select attempts from public.supplier_onboarding_jobs) = 3,
    'attempts stay');

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at, locked_at, attempts)
  values (supplier, 'running', now(), now() - interval '4 minutes', 2);
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('stale running job launches crash recovery without changing the row',
    request_id = 42
      and public.http_count() = 1
      and (select timeout_milliseconds from net.http_log) = 120000
      and (select status from public.supplier_onboarding_jobs) = 'running'
      and (select attempts from public.supplier_onboarding_jobs) = 2
      and public.advisory_held() = 0,
    'request=' || request_id);

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'action_required', now());
  perform public.expect('action required is not launcher work', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'succeeded', now());
  perform public.expect('succeeded job is not launcher work', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
  values (supplier, now(), null, null, 'pending');
  perform public.expect('pending profile without allowlist is not backfill', not internal.onboarding_launch_required(), 'predicate');

  insert into public.live_custom_onboarding_allowlist (supplier_id) values (supplier);
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('allowlisted pending profile without a job launches backfill',
    request_id = 42
      and public.http_count() = 1
      and (select verification_status from public.supplier_profiles) = 'pending'
      and (select stripe_connected_account_id from public.supplier_profiles) is null
      and public.advisory_held() = 0,
    'request=' || request_id);

  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'succeeded', now() + interval '1 day');
  perform public.expect('profile with any job row is not backfill', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
  values (supplier, now(), null, now(), 'pending');
  insert into public.live_custom_onboarding_allowlist (supplier_id) values (supplier);
  perform public.expect('archived profile is not backfill', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
  values (supplier, now(), 'acct_test', null, 'pending');
  insert into public.live_custom_onboarding_allowlist (supplier_id) values (supplier);
  perform public.expect('profile that already has a recipient is not backfill', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
  values (supplier, now(), null, null, 'verified');
  insert into public.live_custom_onboarding_allowlist (supplier_id) values (supplier);
  perform public.expect('verified profile is not backfill', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
  values (supplier, null, null, null, 'pending');
  insert into public.live_custom_onboarding_allowlist (supplier_id) values (supplier);
  perform public.expect('profile that was not submitted is not backfill', not internal.onboarding_launch_required(), 'predicate');

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'queued', now());
  insert into internal.worker_leases (name, locked_until)
  values ('process-supplier-onboarding', now() + interval '1 minute');
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('held lease skips vault and http',
    request_id = 0 and public.http_count() = 0 and public.advisory_held() = 0,
    'request=' || request_id || ' http=' || public.http_count());

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'queued', now());
  update vault.decrypted_secrets set decrypted_secret = 'short' where name = 'email_delivery_cron_secret';
  begin
    perform internal.invoke_process_supplier_onboarding();
    perform public.expect('missing secret raises', false, 'no exception');
  exception
    when others then
      perform public.expect('missing secret releases the advisory lock',
        public.advisory_held() = 0 and public.http_count() = 0,
        'locks=' || public.advisory_held() || ' http=' || public.http_count() || ' err=' || sqlerrm);
  end;

  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'queued', now());
  update net.http_control set fail = true;
  begin
    perform internal.invoke_process_supplier_onboarding();
    perform public.expect('http failure raises', false, 'no exception');
  exception
    when others then
      perform public.expect('http failure releases the advisory lock',
        public.advisory_held() = 0,
        'locks=' || public.advisory_held() || ' err=' || sqlerrm);
  end;
end;
$$;

do $$
declare
  eligible uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  picked uuid[];
  oldest uuid[];
  i integer;
  id uuid;
begin
  call public.reset_launch();
  for i in 1..12 loop
    id := ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
    insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
    values (id, now() - interval '3 hours' + make_interval(mins => i), null, null, 'pending');
  end loop;
  insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
  values (eligible, now() - interval '1 minute', null, null, 'pending');
  insert into public.live_custom_onboarding_allowlist (supplier_id) values (eligible);
  select coalesce(array_agg(t.supplier_id), '{}') into picked
  from public.supplier_onboarding_backfill_ids(10) as t(supplier_id);
  perform public.expect(
    'allowlisted profile is selected ahead of ineligible rows',
    picked = array[eligible] and internal.onboarding_launch_required(),
    'picked=' || picked::text
  );

  call public.reset_launch();
  for i in 1..15 loop
    id := ('bbbbbbbb-bbbb-4bbb-8bbb-' || lpad(i::text, 12, '0'))::uuid;
    insert into public.supplier_profiles (id, verification_submitted_at, stripe_connected_account_id, archived_at, verification_status)
    values (id, now() - make_interval(mins => 40 - i), null, null, 'pending');
    insert into public.live_custom_onboarding_allowlist (supplier_id) values (id);
  end loop;
  select coalesce(array_agg(first_ten.supplier_id order by first_ten.supplier_id), '{}') into oldest
  from (
    select p.id as supplier_id
    from public.supplier_profiles p
    order by p.verification_submitted_at, p.id
    limit 10
  ) first_ten;
  select coalesce(array_agg(t.supplier_id order by t.supplier_id), '{}') into picked
  from public.supplier_onboarding_backfill_ids(10) as t(supplier_id);
  perform public.expect(
    'the oldest eligible profiles fill the batch',
    picked = oldest and cardinality(picked) = 10,
    'picked=' || picked::text
  );

  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  select picked_id, 'succeeded', now() + interval '1 day'
  from unnest(picked) as picked_id;
  select coalesce(array_agg(t.supplier_id order by t.supplier_id), '{}') into picked
  from public.supplier_onboarding_backfill_ids(10) as t(supplier_id);
  perform public.expect(
    'profiles behind the first batch are selected next',
    cardinality(picked) = 5
      and not picked && oldest
      and internal.onboarding_launch_required(),
    'picked=' || picked::text
  );
end;
$$;

select dblink_connect('locker', format('host=127.0.0.1 port=%s dbname=%s user=postgres', :'port', :'dbname'));
select locked from dblink('locker', $$select pg_try_advisory_lock(hashtext('process-supplier-onboarding'))$$) as t(locked boolean);

do $$
declare
  request_id bigint;
  supplier uuid := '22222222-2222-4222-8222-222222222222';
begin
  call public.reset_launch();
  insert into public.supplier_onboarding_jobs (supplier_id, status, next_attempt_at)
  values (supplier, 'queued', now());
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('second session does not launch while the advisory lock is held',
    request_id = 0 and public.http_count() = 0 and public.advisory_held() = 0,
    'request=' || request_id || ' http=' || public.http_count());
end;
$$;

select unlocked from dblink('locker', $$select pg_advisory_unlock(hashtext('process-supplier-onboarding'))$$) as t(unlocked boolean);

do $$
declare
  request_id bigint;
begin
  request_id := internal.invoke_process_supplier_onboarding();
  perform public.expect('launch proceeds after the other session unlocks',
    request_id = 42 and public.http_count() = 1 and (select timeout_milliseconds from net.http_log) = 120000,
    'request=' || request_id || ' http=' || public.http_count());
end;
$$;

select dblink_disconnect('locker');

-- Retention touches only terminal cron history.
insert into cron.job_run_details (runid, jobid, status, start_time, end_time) values
  (1, 4, 'succeeded', now() - interval '9 days', now() - interval '8 days'),
  (2, 4, 'succeeded', now() - interval '2 days', now() - interval '1 day'),
  (3, 4, 'failed', now() - interval '40 days', now() - interval '31 days'),
  (4, 4, 'failed', now() - interval '2 days', now() - interval '1 day'),
  (5, 4, 'connecting', null, null),
  (6, 4, 'running', now(), null),
  (7, 4, 'failed', null, null);

do $$
declare
  removed integer;
begin
  removed := internal.prune_cron_job_run_details(2000);
  perform public.expect('prune removes only old succeeded and old failed runs',
    removed = 2
      and not exists (select 1 from cron.job_run_details where runid in (1, 3))
      and exists (select 1 from cron.job_run_details where runid = 2 and status = 'succeeded')
      and exists (select 1 from cron.job_run_details where runid = 4 and status = 'failed')
      and exists (select 1 from cron.job_run_details where runid = 5 and status = 'connecting')
      and exists (select 1 from cron.job_run_details where runid = 6 and status = 'running')
      and exists (select 1 from cron.job_run_details where runid = 7 and status = 'failed')
      and (select count(*) from public.financial_audit_log) = 1
      and (select count(*) from public.stripe_webhook_events) = 1,
    'removed=' || removed);
end;
$$;

truncate cron.job_run_details;
truncate internal.cron_stalled_launch_watch;
update internal.cron_stall_scan_cursor set last_runid = 0;

insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
values (6, 4, 'connecting', null, null);

do $$
declare
  n integer;
  cursor bigint;
begin
  n := internal.sync_cron_stalled_launches();
  select last_runid into cursor from internal.cron_stall_scan_cursor;
  perform public.expect('new stall is recorded and the cursor can pass it',
    n = 1 and cursor >= 6 and exists (select 1 from internal.cron_stalled_launch_watch where runid = 6),
    'count=' || n || ' cursor=' || cursor);
end;
$$;

update cron.job_run_details
set status = 'failed', start_time = now(), end_time = now()
where runid = 6;

do $$
declare
  n integer;
begin
  n := internal.sync_cron_stalled_launches();
  perform public.expect('a stall that later fails clears the alert',
    n = 0 and not exists (select 1 from internal.cron_stalled_launch_watch where runid = 6),
    'count=' || n);
end;
$$;

truncate cron.job_run_details;
truncate internal.cron_stalled_launch_watch;
update internal.cron_stall_scan_cursor set last_runid = 0;

insert into cron.job_run_details (runid, jobid, status, start_time, end_time) values
  (1, 4, 'running', now(), null),
  (2, 4, 'connecting', null, null);

do $$
declare
  n integer;
  cursor bigint;
begin
  n := internal.sync_cron_stalled_launches();
  select last_runid into cursor from internal.cron_stall_scan_cursor;
  perform public.expect('an in-progress run does not hide a newer stall',
    n = 1 and cursor < 1 and exists (select 1 from internal.cron_stalled_launch_watch where runid = 2),
    'count=' || n || ' cursor=' || cursor);
end;
$$;

update cron.job_run_details
set status = 'connecting', start_time = null, end_time = null
where runid = 1;

do $$
declare
  n integer;
begin
  n := internal.sync_cron_stalled_launches();
  perform public.expect('a run that becomes a stall while the cursor is still behind it is detected',
    n = 2
      and exists (select 1 from internal.cron_stalled_launch_watch where runid = 1)
      and exists (select 1 from internal.cron_stalled_launch_watch where runid = 2),
    'count=' || n);
end;
$$;

truncate cron.job_run_details;
truncate internal.cron_stalled_launch_watch;
update internal.cron_stall_scan_cursor set last_runid = 100;
insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
values (100, 4, 'succeeded', now(), now());

select dblink_connect('gap', format('host=127.0.0.1 port=%s dbname=%s user=postgres', :'port', :'dbname'));
select dblink_exec('gap', 'begin');
select dblink_exec('gap', $$insert into cron.job_run_details (runid, jobid, status, start_time, end_time) values (101, 4, 'connecting', null, null)$$);
insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
values (102, 4, 'succeeded', now(), now());

do $$
declare
  n integer;
  cursor bigint;
begin
  n := internal.sync_cron_stalled_launches();
  select last_runid into cursor from internal.cron_stall_scan_cursor;
  perform public.expect('an open older run stops the cursor',
    cursor < 101 and not exists (select 1 from internal.cron_stalled_launch_watch where runid = 101),
    'count=' || n || ' cursor=' || cursor);
end;
$$;

select dblink_exec('gap', 'commit');

do $$
declare
  n integer;
  cursor bigint;
begin
  n := internal.sync_cron_stalled_launches();
  select last_runid into cursor from internal.cron_stall_scan_cursor;
  perform public.expect('the committed older stall is detected after the open transaction ends',
    n >= 1 and cursor >= 101 and exists (select 1 from internal.cron_stalled_launch_watch where runid = 101),
    'count=' || n || ' cursor=' || cursor);
end;
$$;

select dblink_exec('gap', 'begin');
select dblink_exec('gap', $$insert into cron.job_run_details (runid, jobid, status) values (201, 4, 'connecting')$$);
select dblink_exec('gap', 'rollback');
insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
values (202, 4, 'succeeded', now(), now());
update internal.cron_stall_scan_cursor set last_runid = 200;

do $$
declare
  cursor bigint;
begin
  perform internal.sync_cron_stalled_launches();
  select last_runid into cursor from internal.cron_stall_scan_cursor;
  perform public.expect('a rolled-back run id does not pin the cursor',
    cursor >= 202 and not exists (select 1 from internal.cron_stalled_launch_watch where runid = 201),
    'cursor=' || cursor);
end;
$$;

insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
values (203, 4, 'connecting', null, null);

do $$
declare
  n integer;
begin
  n := internal.sync_cron_stalled_launches();
  perform public.expect('work after a skipped gap is still detected',
    exists (select 1 from internal.cron_stalled_launch_watch where runid = 203),
    'count=' || n);
end;
$$;

select dblink_disconnect('gap');

truncate cron.job_run_details;
truncate internal.cron_stalled_launch_watch;
update internal.cron_stall_scan_cursor set last_runid = 999;

insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
select g, 4, 'succeeded', now() - interval '1 minute', now() - interval '1 minute'
from generate_series(1000, 20999) g;

insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
values (21000, 4, 'connecting', null, null);

do $$
declare
  started timestamptz := clock_timestamp();
  n integer;
  cursor bigint;
  elapsed_ms numeric;
begin
  n := internal.sync_cron_stalled_launches();
  elapsed_ms := extract(epoch from clock_timestamp() - started) * 1000;
  select last_runid into cursor from internal.cron_stall_scan_cursor;
  perform public.expect('prolonged downtime still reports the stall',
    exists (select 1 from internal.cron_stalled_launch_watch where runid = 21000) and n >= 1,
    'count=' || n || ' cursor=' || cursor || ' ms=' || round(elapsed_ms));
  perform public.expect('prolonged downtime advances the cursor through examined rows',
    cursor >= 21000,
    'cursor=' || cursor || ' ms=' || round(elapsed_ms));
  perform public.expect('twenty thousand unexamined runs are scanned in under 2 seconds',
    elapsed_ms < 2000,
    'ms=' || round(elapsed_ms));
end;
$$;

-- The stall at 21000 stays for the restart check.
select check_name, ok, detail from public.regression_results order by check_name;
