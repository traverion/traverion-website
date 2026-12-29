-- Admin security hardening: invited staff stay inactive, booking messages stay
-- RPC-only, announcement visibility follows recipient eligibility, and
-- accidental anonymous EXECUTE on sensitive SECURITY DEFINER functions is revoked.
-- Does not change financial privileges, payout execution, or refund policy.
--
-- Rollback:
--   restore is_traverion_panel_admin() / admin_staff_role() invited access;
--   restore announcement audience = 'all' visibility;
--   drop policy "No direct message inserts" only if a later policy replaces it.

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
      and s.status = 'active'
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
        and s.status = 'active'
      limit 1
    )
  end;
$$;

revoke all on function public.is_traverion_panel_admin() from public, anon;
revoke all on function public.admin_staff_role() from public, anon;
grant execute on function public.is_traverion_panel_admin() to authenticated;
grant execute on function public.admin_staff_role() to authenticated;

revoke all on table public.booking_messages from public, anon;
revoke insert, update, delete, truncate on table public.booking_messages from authenticated;
grant select on table public.booking_messages to authenticated;

drop policy if exists "No direct message inserts" on public.booking_messages;
create policy "No direct message inserts"
  on public.booking_messages for insert
  with check (false);

drop policy if exists "No direct message updates" on public.booking_messages;
create policy "No direct message updates"
  on public.booking_messages for update
  using (false);

create or replace function public.supplier_account_can_receive_announcements()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.supplier_profiles p
    where public.is_supplier_account_side(p.id)
      and p.archived_at is null
      and p.suspended_at is null
  );
$$;

revoke all on function public.supplier_account_can_receive_announcements() from public, anon;
grant execute on function public.supplier_account_can_receive_announcements() to authenticated;

drop policy if exists supplier_portal_notifications_select_own on public.supplier_portal_notifications;
create policy supplier_portal_notifications_select_own
  on public.supplier_portal_notifications
  for select
  to authenticated
  using (
    status = 'published'
    and (publish_at is null or publish_at <= now())
    and (expires_at is null or expires_at > now())
    and public.supplier_account_can_receive_announcements()
    and (
      (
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
    and public.supplier_account_can_receive_announcements()
    and (
      r.supplier_id is not null
      or (
        n.audience = 'supplier'
        and n.supplier_user_id is not null
        and public.is_supplier_account_side(n.supplier_user_id)
      )
    )
  order by coalesce(n.publish_at, n.created_at) desc;
$$;

revoke all on function public.supplier_list_portal_announcements() from public, anon;
grant execute on function public.supplier_list_portal_announcements() to authenticated;

-- Sensitive SECURITY DEFINER functions must not be callable by anonymous clients.
revoke all on function public._support_case_append_event(uuid, text, uuid, text, text, jsonb) from public, anon;
revoke all on function public.assert_checkout_inventory_capacity_v324(uuid, date, integer, date, uuid, time without time zone, text) from public, anon;
revoke all on function public.booking_traveler_owns(uuid, text) from public, anon;
revoke all on function public.capture_stay_booking_request(uuid, uuid, numeric, text, timestamptz) from public, anon;
revoke all on function public.claim_pending_checkout_booking(uuid, text, text, integer, date, date, text, numeric, text, uuid, text, integer, numeric, numeric, timestamptz, time without time zone) from public, anon;
revoke all on function public.claim_rental_checkout_booking(uuid, text, integer, timestamptz, timestamptz, text, text, uuid, numeric, text, jsonb, text, timestamptz, integer) from public, anon;
revoke all on function public.claim_rental_inventory_hold(uuid, text, integer, timestamptz, timestamptz, text, integer) from public, anon;
revoke all on function public.confirm_rental_checkout_paid(uuid) from public, anon;
revoke all on function public.confirm_rental_inventory_hold(uuid, uuid) from public, anon;
revoke all on function public.expire_stale_checkout_holds(uuid) from public, anon;
revoke all on function public.expire_stale_rental_holds(uuid) from public, anon;
revoke all on function public.expire_stay_booking_requests(integer) from public, anon;
revoke all on function public.is_booking_party(uuid) from public, anon;
revoke all on function public.jwt_verified_email() from public, anon;
revoke all on function public.listing_ops_for_booking_party(uuid[]) from public, anon;
revoke all on function public.mark_booking_messages_read(uuid) from public, anon;
revoke all on function public.open_booking_support_case(uuid, text, text, text) from public, anon;
revoke all on function public.post_booking_message(uuid, text) from public, anon;
revoke all on function public.promote_authorized_checkout_booking(uuid, text, text, numeric, text, timestamptz, jsonb, time without time zone, text) from public, anon;
revoke all on function public.promote_paid_checkout_booking(uuid, text, text, numeric, text, timestamptz, jsonb, time without time zone, text) from public, anon;
revoke all on function public.record_rental_booking_event(uuid, uuid, text, text, uuid, jsonb) from public, anon;
revoke all on function public.release_rental_checkout_booking(uuid, text) from public, anon;
revoke all on function public.release_rental_inventory_hold(uuid, text) from public, anon;
revoke all on function public.release_stay_booking_request(uuid, uuid, text, boolean) from public, anon;
revoke all on function public.respond_booking_support_case(uuid, text) from public, anon;
revoke all on function public.revert_stay_booking_request_accept(uuid) from public, anon;
revoke all on function public.set_rental_ops_status(uuid, text) from public, anon;
revoke all on function public.traveler_confirmation_email_status(uuid) from public, anon;
revoke all on function public.update_guest_booking_special_requests(uuid, text) from public, anon;

grant execute on function public.is_booking_party(uuid) to authenticated;
grant execute on function public.jwt_verified_email() to authenticated;
grant execute on function public.mark_booking_messages_read(uuid) to authenticated;
grant execute on function public.post_booking_message(uuid, text) to authenticated;
grant execute on function public.open_booking_support_case(uuid, text, text, text) to authenticated;
grant execute on function public.respond_booking_support_case(uuid, text) to authenticated;
grant execute on function public.traveler_confirmation_email_status(uuid) to authenticated;
grant execute on function public.update_guest_booking_special_requests(uuid, text) to authenticated;
grant execute on function public.listing_ops_for_booking_party(uuid[]) to authenticated;

comment on function public.is_traverion_panel_admin() is
  'True for the owner or an active employee. Invited, suspended, and revoked staff fail closed.';
comment on function public.supplier_account_can_receive_announcements() is
  'True when the signed-in supplier account is neither archived nor suspended.';
