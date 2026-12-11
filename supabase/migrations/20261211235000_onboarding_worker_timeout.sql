-- Let the onboarding worker finish Stripe work. An 8 second HTTP cutoff
-- aborted provisioning while the admin request was still waiting on it.
-- pg_net records the request id immediately; the timeout applies to that request.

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
