-- Team permissions, audit history, and production wipe lock.
-- Does not change existing account roles, bookings, or financial records.
--
-- Rollback:
--   drop table if exists public.admin_audit_events;
--   drop table if exists public.admin_staff;
--   restore public.is_traverion_panel_admin() to the owner-only definition;
--   drop function if exists public.admin_staff_role();
--   Do not restore marketplace wipe in production.

create table if not exists public.admin_staff (
  email text primary key,
  display_name text not null default '',
  role text not null default 'operations',
  status text not null default 'invited',
  permissions jsonb not null default '[]'::jsonb,
  use_custom_permissions boolean not null default false,
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.admin_staff add column if not exists display_name text not null default '';
alter table public.admin_staff add column if not exists status text not null default 'invited';
alter table public.admin_staff add column if not exists permissions jsonb not null default '[]'::jsonb;
alter table public.admin_staff add column if not exists use_custom_permissions boolean not null default false;
alter table public.admin_staff add column if not exists invited_at timestamptz;
alter table public.admin_staff add column if not exists updated_at timestamptz not null default now();

alter table public.admin_staff drop constraint if exists admin_staff_role_check;
alter table public.admin_staff drop constraint if exists admin_staff_status_check;
alter table public.admin_staff
  add constraint admin_staff_role_check
  check (role in ('operations', 'support', 'finance', 'content', 'employee'));
alter table public.admin_staff
  add constraint admin_staff_status_check
  check (status in ('invited', 'active', 'suspended', 'revoked'));

alter table public.admin_staff enable row level security;
revoke all on table public.admin_staff from public, anon, authenticated;
grant select, insert, update on table public.admin_staff to service_role;

create table if not exists public.admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_email text not null,
  action text not null,
  target_email text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.admin_audit_events enable row level security;
revoke all on table public.admin_audit_events from public, anon, authenticated;
grant select, insert on table public.admin_audit_events to service_role;

create or replace function public.is_traverion_panel_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin a
    where lower(trim(a.email)) = coalesce(public.jwt_verified_email(), '')
  )
  or exists (
    select 1
    from public.admin_staff s
    where lower(trim(s.email)) = coalesce(public.jwt_verified_email(), '')
      and s.status in ('invited', 'active')
  );
$$;

create or replace function public.admin_staff_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1
      from public.admin a
      where lower(trim(a.email)) = coalesce(public.jwt_verified_email(), '')
    ) then 'owner'
    else (
      select case when s.role = 'employee' then 'operations' else s.role end
      from public.admin_staff s
      where lower(trim(s.email)) = coalesce(public.jwt_verified_email(), '')
        and s.status in ('invited', 'active')
      limit 1
    )
  end;
$$;

revoke all on function public.admin_staff_role() from public, anon;
grant execute on function public.admin_staff_role() to authenticated;
grant execute on function public.is_traverion_panel_admin() to authenticated;

create or replace function public.admin_marketplace_wipe(p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return jsonb_build_object('ok', false, 'error', 'marketplace_wipe_disabled');
end;
$$;

revoke all on function public.admin_marketplace_wipe(text) from public, anon, authenticated;
grant execute on function public.admin_marketplace_wipe(text) to service_role;

comment on table public.admin_staff is
  'Individual employee Admin accounts. The owner remains the single public.admin row and is protected from removal.';
comment on table public.admin_audit_events is
  'Sensitive Admin actions. Used for employee access, permission changes, and account restrictions.';
comment on function public.admin_marketplace_wipe(text) is
  'Disabled. Marketplace wipe is not available.';
comment on function public.admin_staff_role() is
  'Returns the signed-in Admin role. The owner row protects the last owner.';
