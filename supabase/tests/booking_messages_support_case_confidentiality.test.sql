-- Current booking-message confidentiality:
-- ordinary party messages stay visible to traveler and supplier;
-- support-case system rows stay hidden from both parties;
-- panel admins can still read those rows;
-- direct inserts remain denied.
--
-- Run against a scratch Postgres database:
--   psql -d traverion_messages_confidentiality -f supabase/tests/booking_messages_support_case_confidentiality.test.sql

\set ON_ERROR_STOP on

create schema if not exists auth;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid;
$$;

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'email', coalesce(nullif(current_setting('test.email', true), ''), ''),
    'app_metadata', jsonb_build_object('role', coalesce(nullif(current_setting('test.app_role', true), ''), ''))
  );
$$;

create table if not exists public.admin (
  email text primary key
);

create table if not exists public.admin_staff (
  email text primary key,
  status text not null
);

create or replace function public.jwt_verified_email()
returns text
language sql
stable
as $$
  select lower(trim(coalesce(auth.jwt() ->> 'email', '')));
$$;

create or replace function public.is_traverion_panel_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role'), '') = 'admin'
    and (
      exists (
        select 1 from public.admin a
        where lower(trim(a.email)) = coalesce(public.jwt_verified_email(), '')
      )
      or exists (
        select 1 from public.admin_staff s
        where lower(trim(s.email)) = coalesce(public.jwt_verified_email(), '')
          and s.status = 'active'
      )
    );
$$;

create or replace function public.is_booking_party(p_booking_id uuid)
returns boolean
language sql
stable
as $$
  select auth.uid() in (
    'aaaaaaaa-0000-0000-0000-000000000001'::uuid,
    'aaaaaaaa-0000-0000-0000-000000000003'::uuid
  ) and p_booking_id = 'cccccccc-0000-0000-0000-000000000001'::uuid;
$$;

create or replace function public.is_support_case_system_message(p_role text, p_body text)
returns boolean
language sql
immutable
as $$
  select lower(trim(coalesce(p_role, ''))) = 'system'
    and (
      coalesce(p_body, '') ilike 'Traveler opened support case%'
      or coalesce(p_body, '') ilike '%opened support case SC-%'
    );
$$;

create table public.booking_messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null,
  sender_role text not null,
  sender_user_id uuid,
  body text not null
);

alter table public.booking_messages enable row level security;

create policy "Booking parties can read messages"
  on public.booking_messages for select
  using (
    public.is_traverion_panel_admin()
    or (
      public.is_booking_party(booking_id)
      and not public.is_support_case_system_message(sender_role, body)
    )
  );

create policy "No direct message inserts"
  on public.booking_messages for insert
  with check (false);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'test_actor') then
    create role test_actor login;
  end if;
end
$$;

grant usage on schema public, auth to authenticated, test_actor;
grant select, insert on public.booking_messages to authenticated, test_actor;
grant execute on function public.is_booking_party(uuid) to authenticated, test_actor;
grant execute on function public.is_support_case_system_message(text, text) to authenticated, test_actor;
grant execute on function public.is_traverion_panel_admin() to authenticated, test_actor;
grant execute on function public.jwt_verified_email() to authenticated, test_actor;
grant authenticated to test_actor;

insert into public.admin (email) values ('owner@example.com');
insert into public.booking_messages (booking_id, sender_role, sender_user_id, body) values
  ('cccccccc-0000-0000-0000-000000000001', 'traveler', 'aaaaaaaa-0000-0000-0000-000000000003', 'Hi, question about pickup.'),
  ('cccccccc-0000-0000-0000-000000000001', 'supplier', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sure, happy to help.'),
  ('cccccccc-0000-0000-0000-000000000001', 'system', null, 'Traveler opened support case SC-TEST (other).');

do $$
declare
  v_n int;
begin
  set session authorization test_actor;

  perform set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000003', false);
  perform set_config('test.email', 'traveler@example.com', false);
  perform set_config('test.app_role', '', false);
  select count(*) into v_n from public.booking_messages;
  if v_n <> 2 then raise exception 'traveler should see 2 ordinary messages, saw %', v_n; end if;
  if exists (select 1 from public.booking_messages where sender_role = 'system') then
    raise exception 'traveler should not see support-case system messages';
  end if;

  perform set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000001', false);
  perform set_config('test.email', 'supplier@example.com', false);
  select count(*) into v_n from public.booking_messages;
  if v_n <> 2 then raise exception 'supplier should see 2 ordinary messages, saw %', v_n; end if;
  if exists (select 1 from public.booking_messages where body ilike '%support case%') then
    raise exception 'supplier should not see support-case system messages';
  end if;

  perform set_config('test.uid', 'aaaaaaaa-0000-0000-0000-000000000099', false);
  perform set_config('test.email', 'owner@example.com', false);
  perform set_config('test.app_role', 'admin', false);
  select count(*) into v_n from public.booking_messages;
  if v_n <> 3 then raise exception 'panel admin should see ordinary and support-case messages, saw %', v_n; end if;

  perform set_config('test.app_role', '', false);
  select count(*) into v_n from public.booking_messages;
  if v_n <> 0 then raise exception 'owner email without admin JWT must not read admin messages, saw %', v_n; end if;

  reset session authorization;
  raise notice 'booking message confidentiality cases passed';
end $$;
