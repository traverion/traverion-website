-- Staff roles for Traverion Admin.
-- public.admin remains the single owner row.
-- Employees can operate bookings and support. Owner-only money, payout,
-- production, and diagnostic actions stay on the owner.

create table if not exists public.admin_staff (
  email text primary key,
  role text not null default 'employee' check (role = 'employee'),
  created_at timestamptz not null default now()
);

alter table public.admin_staff enable row level security;
revoke all on table public.admin_staff from public, anon, authenticated;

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
    when exists (
      select 1
      from public.admin_staff s
      where lower(trim(s.email)) = coalesce(public.jwt_verified_email(), '')
    ) then 'employee'
    else null
  end;
$$;

revoke all on function public.admin_staff_role() from public, anon;
grant execute on function public.admin_staff_role() to authenticated;
grant execute on function public.is_traverion_panel_admin() to authenticated;

grant select on table public.booking_messages to authenticated;

drop policy if exists booking_messages_admin_select on public.booking_messages;
create policy booking_messages_admin_select
  on public.booking_messages for select
  to authenticated
  using (public.is_traverion_panel_admin());

comment on table public.admin_staff is
  'Employee Admin accounts. The owner remains the single public.admin row.';
