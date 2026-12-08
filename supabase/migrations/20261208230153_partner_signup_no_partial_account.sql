-- A partner signup that creates an Auth user and then fails must not leave that login behind.
-- Only a brand-new shell with no traveler profile, listings, bookings, payout account, or archive history
-- can be removed. Financial gates and public payout onboarding are unchanged.
-- The onboarding worker also takes a lock so a backed-up cron cannot open a pile of database sessions.

create or replace function public.abandon_incomplete_partner_signup()
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  created timestamptz;
  profile public.supplier_profiles%rowtype;
begin
  if uid is null then
    raise exception using errcode = '28000', message = 'Sign in before removing an unfinished partner signup.';
  end if;

  select u.created_at into created from auth.users u where u.id = uid;
  if created is null then
    return false;
  end if;
  if created < now() - interval '30 minutes' then
    return false;
  end if;
  if exists (select 1 from public.consumer_profiles where id = uid) then
    return false;
  end if;
  if exists (select 1 from public.listings where supplier_id = uid) then
    return false;
  end if;
  if exists (select 1 from public.bookings where guest_user_id = uid) then
    return false;
  end if;

  select * into profile from public.supplier_profiles where id = uid;
  if found then
    if profile.archived_at is not null
      or profile.stripe_connected_account_id is not null
      or profile.verification_submitted_at is not null
      or coalesce(profile.verification_status, 'pending') is distinct from 'pending'
    then
      return false;
    end if;
    if exists (select 1 from public.supplier_archive_events where supplier_id = uid) then
      return false;
    end if;
    delete from public.supplier_commercial_terms where supplier_id = uid;
    delete from public.supplier_profiles where id = uid;
  end if;

  delete from auth.sessions where user_id = uid;
  delete from auth.refresh_tokens where user_id = uid::text;
  delete from auth.identities where user_id = uid;
  delete from auth.users where id = uid;
  return true;
end;
$$;

comment on function public.abandon_incomplete_partner_signup() is
  'Removes the caller only when this login was created in the last 30 minutes and has no traveler, booking, listing, payout, or archive record.';

revoke all on function public.abandon_incomplete_partner_signup() from public, anon;
grant execute on function public.abandon_incomplete_partner_signup() to authenticated;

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
  -- One scheduler session at a time. The HTTP call itself stays asynchronous.
  if not pg_try_advisory_lock(hashtext('process-supplier-onboarding')) then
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
    timeout_milliseconds := 15000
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
