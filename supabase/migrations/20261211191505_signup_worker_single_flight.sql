-- Partner signup calls Auth, which needs a database connection. The onboarding
-- scheduler was starting a new worker every minute while an earlier run was
-- still open. One stalled run held work until the edge isolate was killed at
-- 150s, and the scheduler statement itself ran for 14–26s. Auth then could
-- not start POST /auth/v1/signup before the browser aborted it.
-- A short lease lets a new run exit immediately. The scheduler statement
-- cannot sit open for more than 3 seconds.

create table if not exists internal.worker_leases (
  name text primary key,
  locked_until timestamptz not null default '-infinity'::timestamptz,
  owner uuid
);

revoke all on table internal.worker_leases from public, anon, authenticated;

create or replace function public.claim_background_worker(p_name text, p_seconds integer)
returns uuid
language plpgsql
security definer
set search_path = internal, public
as $$
declare
  claimed uuid;
begin
  if p_name is null or p_name !~ '^[a-z0-9-]{3,64}$' then
    raise exception 'invalid worker name';
  end if;
  if p_seconds is null or p_seconds < 15 or p_seconds > 90 then
    raise exception 'lease seconds out of range';
  end if;

  insert into internal.worker_leases (name, locked_until)
  values (p_name, '-infinity'::timestamptz)
  on conflict (name) do nothing;

  update internal.worker_leases
  set locked_until = now() + make_interval(secs => p_seconds),
      owner = gen_random_uuid()
  where name = p_name
    and locked_until <= now()
  returning owner into claimed;

  return claimed;
end;
$$;

comment on function public.claim_background_worker(text, integer) is
  'Claims a short background-worker lease. Returns the owner id, or null when another run is still inside its lease.';

revoke all on function public.claim_background_worker(text, integer) from public, anon, authenticated;
grant execute on function public.claim_background_worker(text, integer) to service_role;

create or replace function public.release_background_worker(p_name text, p_owner uuid)
returns void
language plpgsql
security definer
set search_path = internal, public
as $$
begin
  if p_name is null or p_owner is null then
    return;
  end if;
  update internal.worker_leases
  set locked_until = now()
  where name = p_name
    and owner = p_owner;
end;
$$;

comment on function public.release_background_worker(text, uuid) is
  'Ends a background-worker lease only for the run that claimed it.';

revoke all on function public.release_background_worker(text, uuid) from public, anon, authenticated;
grant execute on function public.release_background_worker(text, uuid) to service_role;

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
  perform set_config('statement_timeout', '3000', true);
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
    timeout_milliseconds := 8000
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
