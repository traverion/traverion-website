-- Private dates of birth for the representative and additional owners.
-- The onboarding draft keeps the birth year only. Full dates stay in this table.
-- Access is limited to the supplier account editor. Anonymous clients have no grant.

create table public.supplier_identity_private (
  supplier_id uuid primary key references public.supplier_profiles (id) on delete cascade,
  representative_date_of_birth date,
  owners jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint supplier_identity_private_owners_array check (jsonb_typeof(owners) = 'array')
);

comment on table public.supplier_identity_private is
  'Private representative and beneficial-owner dates of birth. Owner-editor access only. Not part of the public supplier profile.';

alter table public.supplier_identity_private enable row level security;
alter table public.supplier_identity_private force row level security;

revoke all on table public.supplier_identity_private from public, anon, authenticated;
grant select, insert, update on table public.supplier_identity_private to authenticated;
grant all on table public.supplier_identity_private to service_role;

create policy "Editors read own identity secrets"
  on public.supplier_identity_private
  for select
  to authenticated
  using (public.is_supplier_account_editor(supplier_id));

create policy "Editors insert own identity secrets"
  on public.supplier_identity_private
  for insert
  to authenticated
  with check (public.is_supplier_account_editor(supplier_id));

create policy "Editors update own identity secrets"
  on public.supplier_identity_private
  for update
  to authenticated
  using (public.is_supplier_account_editor(supplier_id))
  with check (public.is_supplier_account_editor(supplier_id));
