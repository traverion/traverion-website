-- Supplier announcements: scheduling, audience targeting, and per-supplier read/dismiss state.
-- Existing portal notices stay in place and remain visible to their current recipients.

alter table public.supplier_portal_notifications
  add column if not exists status text not null default 'published',
  add column if not exists published_by text,
  add column if not exists publish_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists action_label text,
  add column if not exists action_url text,
  add column if not exists audience_filter jsonb not null default '{}'::jsonb,
  add column if not exists recipient_count integer,
  add column if not exists updated_at timestamptz not null default now();

alter table public.supplier_portal_notifications
  drop constraint if exists supplier_portal_notifications_variant_check;
alter table public.supplier_portal_notifications
  add constraint supplier_portal_notifications_variant_check
  check (variant in ('info', 'success', 'warning', 'urgent', 'maintenance'));

alter table public.supplier_portal_notifications
  drop constraint if exists supplier_portal_notifications_audience_check;
alter table public.supplier_portal_notifications
  add constraint supplier_portal_notifications_audience_check
  check (audience in ('all', 'supplier', 'suppliers', 'country', 'destination', 'verification', 'product_type'));

alter table public.supplier_portal_notifications
  drop constraint if exists supplier_portal_notifications_target_ok;
alter table public.supplier_portal_notifications
  add constraint supplier_portal_notifications_target_ok
  check (
    (audience = 'supplier' and supplier_user_id is not null)
    or (audience <> 'supplier')
  );

alter table public.supplier_portal_notifications
  drop constraint if exists supplier_portal_notifications_status_check;
alter table public.supplier_portal_notifications
  add constraint supplier_portal_notifications_status_check
  check (status in ('draft', 'scheduled', 'published', 'unpublished', 'archived'));

create table if not exists public.supplier_portal_notification_recipients (
  notification_id uuid not null references public.supplier_portal_notifications (id) on delete cascade,
  supplier_id uuid not null references public.supplier_profiles (id) on delete cascade,
  read_at timestamptz,
  dismissed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (notification_id, supplier_id)
);

alter table public.supplier_portal_notification_recipients enable row level security;
revoke all on table public.supplier_portal_notification_recipients from public, anon, authenticated;
grant select, insert, update, delete on table public.supplier_portal_notification_recipients to service_role;

insert into public.supplier_portal_notification_recipients (notification_id, supplier_id)
select n.id, n.supplier_user_id
from public.supplier_portal_notifications n
where n.audience = 'supplier'
  and n.supplier_user_id is not null
  and exists (select 1 from public.supplier_profiles p where p.id = n.supplier_user_id)
on conflict do nothing;

update public.supplier_portal_notifications
set recipient_count = 1,
    publish_at = coalesce(publish_at, created_at),
    status = coalesce(nullif(status, ''), 'published')
where audience = 'supplier'
  and recipient_count is null;

drop policy if exists supplier_portal_notifications_select_own on public.supplier_portal_notifications;
create policy supplier_portal_notifications_select_own
  on public.supplier_portal_notifications
  for select
  to authenticated
  using (
    status = 'published'
    and (publish_at is null or publish_at <= now())
    and (expires_at is null or expires_at > now())
    and (
      audience = 'all'
      or (
        audience = 'supplier'
        and supplier_user_id is not null
        and public.is_supplier_account_side(supplier_user_id)
      )
      or exists (
        select 1
        from public.supplier_portal_notification_recipients r
        where r.notification_id = supplier_portal_notifications.id
          and public.is_supplier_account_side(r.supplier_id)
      )
    )
  );

create or replace function public.supplier_list_portal_announcements()
returns table (
  id uuid,
  title text,
  body text,
  variant text,
  action_label text,
  action_url text,
  created_at timestamptz,
  publish_at timestamptz,
  expires_at timestamptz,
  read_at timestamptz,
  dismissed_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    n.id,
    n.title,
    n.body,
    n.variant,
    n.action_label,
    n.action_url,
    n.created_at,
    n.publish_at,
    n.expires_at,
    r.read_at,
    r.dismissed_at
  from public.supplier_portal_notifications n
  left join public.supplier_portal_notification_recipients r
    on r.notification_id = n.id
   and public.is_supplier_account_side(r.supplier_id)
  where n.status = 'published'
    and (n.publish_at is null or n.publish_at <= now())
    and (n.expires_at is null or n.expires_at > now())
    and (
      r.supplier_id is not null
      or n.audience = 'all'
      or (
        n.audience = 'supplier'
        and n.supplier_user_id is not null
        and public.is_supplier_account_side(n.supplier_user_id)
      )
    )
  order by coalesce(n.publish_at, n.created_at) desc;
$$;

create or replace function public.supplier_mark_portal_announcement(p_notification_id uuid, p_dismiss boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_supplier uuid;
begin
  select r.supplier_id into v_supplier
  from public.supplier_portal_notification_recipients r
  where r.notification_id = p_notification_id
    and public.is_supplier_account_side(r.supplier_id)
  limit 1;

  if v_supplier is null then
    select n.supplier_user_id into v_supplier
    from public.supplier_portal_notifications n
    where n.id = p_notification_id
      and n.audience = 'supplier'
      and n.supplier_user_id is not null
      and public.is_supplier_account_side(n.supplier_user_id);
  end if;

  if v_supplier is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  insert into public.supplier_portal_notification_recipients (notification_id, supplier_id, read_at, dismissed_at)
  values (
    p_notification_id,
    v_supplier,
    now(),
    case when p_dismiss then now() else null end
  )
  on conflict (notification_id, supplier_id) do update
    set read_at = coalesce(public.supplier_portal_notification_recipients.read_at, now()),
        dismissed_at = case
          when p_dismiss then coalesce(public.supplier_portal_notification_recipients.dismissed_at, now())
          else public.supplier_portal_notification_recipients.dismissed_at
        end;
end;
$$;

revoke all on function public.supplier_list_portal_announcements() from public;
revoke all on function public.supplier_mark_portal_announcement(uuid, boolean) from public;
grant execute on function public.supplier_list_portal_announcements() to authenticated;
grant execute on function public.supplier_mark_portal_announcement(uuid, boolean) to authenticated;
