-- Admin-managed destination covers, descriptions, and SEO metadata.
-- Does not change listings, bookings, payments, or supplier data.

create table if not exists public.destination_profiles (
  slug text primary key,
  kind text not null check (kind in ('country', 'region', 'city')),
  label text not null,
  parent_slug text,
  cover_image_url text,
  description text,
  seo_title text,
  seo_description text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create index if not exists destination_profiles_kind_idx
  on public.destination_profiles (kind, label);

create index if not exists destination_profiles_parent_idx
  on public.destination_profiles (parent_slug);

alter table public.destination_profiles enable row level security;

revoke all on table public.destination_profiles from anon, authenticated;
grant select on table public.destination_profiles to anon, authenticated;
grant insert, update, delete on table public.destination_profiles to authenticated;
grant all on table public.destination_profiles to service_role;

drop policy if exists destination_profiles_public_read on public.destination_profiles;
create policy destination_profiles_public_read
  on public.destination_profiles
  for select
  to anon, authenticated
  using (true);

drop policy if exists destination_profiles_admin_insert on public.destination_profiles;
create policy destination_profiles_admin_insert
  on public.destination_profiles
  for insert
  to authenticated
  with check (public.is_traverion_panel_admin());

drop policy if exists destination_profiles_admin_update on public.destination_profiles;
create policy destination_profiles_admin_update
  on public.destination_profiles
  for update
  to authenticated
  using (public.is_traverion_panel_admin())
  with check (public.is_traverion_panel_admin());

drop policy if exists destination_profiles_admin_delete on public.destination_profiles;
create policy destination_profiles_admin_delete
  on public.destination_profiles
  for delete
  to authenticated
  using (public.is_traverion_panel_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'destination-covers',
  'destination-covers',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do nothing;

drop policy if exists "Public read destination covers" on storage.objects;
create policy "Public read destination covers"
  on storage.objects for select
  to public
  using (bucket_id = 'destination-covers');

drop policy if exists "Admin upload destination covers" on storage.objects;
create policy "Admin upload destination covers"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'destination-covers'
    and public.is_traverion_panel_admin()
  );

drop policy if exists "Admin update destination covers" on storage.objects;
create policy "Admin update destination covers"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'destination-covers'
    and public.is_traverion_panel_admin()
  )
  with check (
    bucket_id = 'destination-covers'
    and public.is_traverion_panel_admin()
  );

drop policy if exists "Admin delete destination covers" on storage.objects;
create policy "Admin delete destination covers"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'destination-covers'
    and public.is_traverion_panel_admin()
  );

comment on table public.destination_profiles is
  'Traveler destination covers, descriptions, and SEO. Listing photos remain a fallback only.';
