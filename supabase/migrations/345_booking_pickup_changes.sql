-- Timestamped traveler pickup changes after checkout.
-- Does not change prices, payments, inventory, commissions, or cancellation terms.
--
-- Rollback: supabase/rollbacks/345_booking_pickup_changes.sql

create table if not exists public.booking_pickup_changes (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  actor_user_id uuid,
  previous_name text,
  previous_address text,
  previous_place_id text,
  new_name text not null,
  new_address text not null,
  new_place_id text not null,
  new_lat double precision not null,
  new_lng double precision not null,
  traveler_notified_at timestamptz,
  supplier_notified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists booking_pickup_changes_booking_created_idx
  on public.booking_pickup_changes (booking_id, created_at desc);

create index if not exists booking_pickup_changes_pending_notify_idx
  on public.booking_pickup_changes (created_at)
  where traveler_notified_at is null or supplier_notified_at is null;

alter table public.booking_pickup_changes enable row level security;
revoke all on table public.booking_pickup_changes from anon, authenticated;
grant select on table public.booking_pickup_changes to authenticated;

drop policy if exists booking_pickup_changes_traveler_select on public.booking_pickup_changes;
create policy booking_pickup_changes_traveler_select
  on public.booking_pickup_changes for select
  to authenticated
  using (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_id
        and (
          b.guest_user_id = auth.uid()
          or (
            b.guest_user_id is null
            and lower(coalesce(b.guest_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
          )
        )
    )
  );

drop policy if exists booking_pickup_changes_supplier_select on public.booking_pickup_changes;
create policy booking_pickup_changes_supplier_select
  on public.booking_pickup_changes for select
  to authenticated
  using (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_id
        and public.is_listing_supplier_side(b.listing_id)
    )
  );

drop policy if exists booking_pickup_changes_admin_select on public.booking_pickup_changes;
create policy booking_pickup_changes_admin_select
  on public.booking_pickup_changes for select
  to authenticated
  using (public.is_traverion_panel_admin());

comment on table public.booking_pickup_changes is
  'Authorized history of traveler pickup location adds and changes after booking.';
