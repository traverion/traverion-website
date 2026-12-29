-- Internal Admin notes on a supplier. These notes do not change verification,
-- commission, payouts, or account access.

create table if not exists public.supplier_admin_notes (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.supplier_profiles (id) on delete cascade,
  author_email text not null,
  body text not null check (char_length(trim(body)) >= 3),
  created_at timestamptz not null default now()
);

alter table public.supplier_admin_notes enable row level security;
revoke all on table public.supplier_admin_notes from public, anon, authenticated;
grant select, insert on table public.supplier_admin_notes to service_role;

comment on table public.supplier_admin_notes is
  'Internal Traverion Admin notes. Not visible to suppliers or travelers.';
