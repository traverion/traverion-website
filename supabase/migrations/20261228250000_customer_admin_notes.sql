-- Private Admin notes on a customer. Notes do not change bookings, refunds, or account access.

create table if not exists public.customer_admin_notes (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.consumer_profiles (id) on delete cascade,
  author_email text not null,
  body text not null check (char_length(trim(body)) >= 3),
  created_at timestamptz not null default now()
);

alter table public.customer_admin_notes enable row level security;
revoke all on table public.customer_admin_notes from public, anon, authenticated;
grant select, insert on table public.customer_admin_notes to service_role;

comment on table public.customer_admin_notes is
  'Internal Traverion Admin notes about a customer. Not visible to the customer or supplier.';
