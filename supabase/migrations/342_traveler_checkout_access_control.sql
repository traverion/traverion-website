-- Phase 7A.13: server-side traveler checkout access independent of listing publication.
-- Modes: 0 closed, 1 restricted, 2 public.
-- Default closed. Does not change payout gates, hold hours, commission, or transfers.
-- Does not unpublish listings. Webhook paid-promotion remains independent of this gate.

insert into public.commercial_runtime_config (key, value_int, note)
values (
  'traveler_checkout_mode',
  0,
  '7A.13: 0=closed, 1=restricted authorized travelers, 2=public. Independent of listing publication.'
)
on conflict (key) do update
  set note = excluded.note,
      updated_at = now();

create table if not exists public.traveler_checkout_allowlist (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  note text,
  created_at timestamptz not null default now()
);

alter table public.traveler_checkout_allowlist enable row level security;

revoke all on table public.traveler_checkout_allowlist from public, anon, authenticated;
grant select, insert, update, delete on table public.traveler_checkout_allowlist to service_role;

create or replace function public.traveler_checkout_mode()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select value_int from public.commercial_runtime_config where key = 'traveler_checkout_mode'),
    0
  );
$$;

create or replace function public.traveler_checkout_allowed(p_user_id uuid, p_email text default null)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mode integer;
begin
  v_mode := public.traveler_checkout_mode();
  if v_mode = 2 then
    return true;
  end if;
  if v_mode <> 1 then
    return false;
  end if;
  if p_user_id is null then
    return false;
  end if;
  return exists (
    select 1
    from public.traveler_checkout_allowlist a
    where a.user_id = p_user_id
       or (
         p_email is not null
         and length(trim(p_email)) > 0
         and lower(trim(a.email)) = lower(trim(p_email))
       )
  );
end;
$$;

revoke all on function public.traveler_checkout_mode() from public, anon, authenticated;
revoke all on function public.traveler_checkout_allowed(uuid, text) from public, anon, authenticated;
grant execute on function public.traveler_checkout_mode() to service_role;
grant execute on function public.traveler_checkout_allowed(uuid, text) to service_role;

comment on function public.traveler_checkout_mode() is
  'Returns traveler checkout mode: 0 closed, 1 restricted, 2 public. Missing config fails closed.';
comment on function public.traveler_checkout_allowed(uuid, text) is
  'True only when checkout is public, or restricted and the traveler is on the allowlist. Closed always returns false.';
