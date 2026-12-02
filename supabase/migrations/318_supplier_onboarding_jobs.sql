-- Durable supplier onboarding jobs. Stripe provisioning runs after the application is saved.
-- Does not enable payout execution, transfers, or public onboarding.

create table if not exists public.supplier_onboarding_jobs (
  supplier_id uuid primary key references public.supplier_profiles (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'retry', 'waiting', 'action_required', 'succeeded')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  agreement_accepted_at timestamptz not null,
  agreement_ip text not null,
  agreement_user_agent text,
  agreement_version text not null,
  supplier_terms_version text not null,
  supplier_terms_accepted_at timestamptz not null,
  verification_email_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.supplier_onboarding_jobs is
  'One onboarding provisioning job per supplier. Acceptance is stored from the supplier request. Stripe work retries here.';

revoke all on table public.supplier_onboarding_jobs from public, anon, authenticated;
grant select, insert, update, delete on table public.supplier_onboarding_jobs to service_role;

alter table public.supplier_onboarding_jobs enable row level security;

create or replace function public.claim_supplier_onboarding_jobs(p_limit integer)
returns setof public.supplier_onboarding_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select j.supplier_id
    from public.supplier_onboarding_jobs j
    where j.status in ('queued', 'retry', 'waiting')
      and j.next_attempt_at <= now()
      and (j.locked_at is null or j.locked_at < now() - interval '3 minutes')
    order by j.next_attempt_at
    limit greatest(1, least(coalesce(p_limit, 5), 10))
    for update skip locked
  )
  update public.supplier_onboarding_jobs j
  set status = 'running',
      locked_at = now(),
      attempts = j.attempts + 1,
      updated_at = now()
  from due
  where j.supplier_id = due.supplier_id
  returning j.*;
end;
$$;

revoke all on function public.claim_supplier_onboarding_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_supplier_onboarding_jobs(integer) to service_role;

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
    timeout_milliseconds := 60000
  ) into request_id;
  return request_id;
end;
$$;

revoke all on function internal.invoke_process_supplier_onboarding() from public, anon, authenticated;
grant execute on function internal.invoke_process_supplier_onboarding() to postgres;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'process-supplier-onboarding') then
    perform cron.unschedule('process-supplier-onboarding');
  end if;
end $$;

select cron.schedule(
  'process-supplier-onboarding',
  '* * * * *',
  $$select internal.invoke_process_supplier_onboarding();$$
);
