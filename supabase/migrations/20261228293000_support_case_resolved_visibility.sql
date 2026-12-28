-- After resolution, traveler and supplier booking surfaces return to normal.
-- Internal resolution notes stay admin-only, including historical cases.
-- Hold release and refund preparation are unchanged.

create or replace function public.booking_support_case_is_open(p_status text)
returns boolean
language sql
immutable
as $$
  select lower(trim(coalesce(p_status, ''))) in (
    'submitted',
    'awaiting_review',
    'under_review',
    'waiting_traveler',
    'waiting_operator',
    'escalated'
  );
$$;

create or replace function public.is_support_case_system_message(p_role text, p_body text)
returns boolean
language sql
immutable
as $$
  select lower(trim(coalesce(p_role, ''))) = 'system'
    and (
      coalesce(p_body, '') ilike 'Traveler opened support case%'
      or coalesce(p_body, '') ilike '%opened support case SC-%'
    );
$$;

revoke all on function public.booking_support_case_is_open(text) from public, anon;
grant execute on function public.booking_support_case_is_open(text) to authenticated, service_role;
revoke all on function public.is_support_case_system_message(text, text) from public, anon;
grant execute on function public.is_support_case_system_message(text, text) to authenticated, service_role;

drop policy if exists booking_support_cases_select on public.booking_support_cases;
create policy booking_support_cases_select on public.booking_support_cases
  for select using (
    public.is_traverion_panel_admin()
    or (
      public.booking_support_case_is_open(status)
      and (
        (customer_user_id is not null and customer_user_id = auth.uid())
        or (
          nullif(trim(coalesce(customer_email, '')), '') is not null
          and lower(trim(customer_email)) = lower(trim(coalesce(public.jwt_verified_email(), '')))
        )
      )
    )
  );

drop policy if exists booking_support_case_events_select on public.booking_support_case_events;
create policy booking_support_case_events_select on public.booking_support_case_events
  for select using (public.is_traverion_panel_admin());

drop policy if exists booking_support_case_messages_select on public.booking_support_case_messages;
create policy booking_support_case_messages_select on public.booking_support_case_messages
  for select using (public.is_traverion_panel_admin());

revoke all on public.booking_support_cases from anon, authenticated;
revoke all on public.booking_support_case_events from anon, authenticated;
revoke all on public.booking_support_case_messages from anon, authenticated;
grant select (
  id, public_reference, booking_id, listing_id, supplier_id,
  reason_code, description, evidence_notes, status, priority,
  reported_at, response_due_at, escalated_at,
  supplier_response, supplier_responded_at,
  supplier_involvement_requested_at, supplier_request_message,
  traveler_info_requested_at, traveler_info_request_message,
  resolution_code, customer_resolution_message, resolved_at,
  created_at, updated_at
) on public.booking_support_cases to authenticated;

drop policy if exists "Booking parties can read messages" on public.booking_messages;
create policy "Booking parties can read messages"
  on public.booking_messages for select
  using (
    public.is_traverion_panel_admin()
    or (
      public.is_booking_party(booking_id)
      and not public.is_support_case_system_message(sender_role, body)
    )
  );

create or replace function public.admin_resolve_booking_support_case(
  p_case_id uuid,
  p_resolution_code text,
  p_resolution_note text,
  p_actor_id uuid default null,
  p_release_hold boolean default true,
  p_supplier_warning boolean default false,
  p_partial_amount_minor bigint default null,
  p_customer_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case public.booking_support_cases%rowtype;
  v_code text := lower(trim(coalesce(p_resolution_code, '')));
  v_note text := left(trim(coalesce(p_resolution_note, '')), 4000);
  v_customer text := left(trim(coalesce(p_customer_message, '')), 4000);
  v_refund jsonb;
  v_release jsonb;
  v_actor uuid := coalesce(p_actor_id, auth.uid());
begin
  if v_actor is null and coalesce(auth.role(), '') is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if coalesce(auth.role(), '') is distinct from 'service_role'
     and not public.is_traverion_panel_admin() then
    return jsonb_build_object('ok', false, 'error', 'admin_required');
  end if;
  if v_code not in (
    'resolved_no_refund', 'full_refund', 'partial_refund', 'escalated_further', 'closed_duplicate'
  ) then
    return jsonb_build_object('ok', false, 'error', 'invalid_resolution');
  end if;
  if char_length(v_note) < 3 then
    return jsonb_build_object('ok', false, 'error', 'resolution_note_required');
  end if;

  select * into v_case from public.booking_support_cases where id = p_case_id for update;
  if v_case.id is null then
    return jsonb_build_object('ok', false, 'error', 'case_not_found');
  end if;
  if v_case.status in ('resolved', 'closed') and v_code <> 'escalated_further' then
    return jsonb_build_object('ok', true, 'already', true, 'id', p_case_id);
  end if;

  if v_code = 'escalated_further' then
    update public.booking_support_cases
      set status = 'escalated',
          escalated_at = coalesce(escalated_at, now()),
          priority = case when priority = 'urgent' then priority else 'high' end,
          internal_note = coalesce(internal_note || E'\n', '') || v_note,
          supplier_warning = supplier_warning or coalesce(p_supplier_warning, false),
          updated_at = now()
      where id = p_case_id;
    perform public._support_case_append_event(
      p_case_id, 'support', v_actor, 'escalated', v_note, '{}'::jsonb
    );
    return jsonb_build_object('ok', true, 'id', p_case_id, 'status', 'escalated');
  end if;

  if char_length(v_customer) < 12 then
    return jsonb_build_object('ok', false, 'error', 'customer_resolution_required');
  end if;

  v_refund := null;
  if v_code = 'full_refund' then
    if lower(trim(coalesce((select status from public.bookings where id = v_case.booking_id), ''))) = 'cancelled' then
      update public.bookings
        set cancellation_resolution = 'full_refund',
            refund_choice = 'full_refund'
        where id = v_case.booking_id
          and lower(trim(coalesce(cancellation_resolution, '')))
            is distinct from 'full_refund';
      v_refund := public.ensure_booking_cancel_refund_instruction(
        v_case.booking_id, 'support_case_full_refund', v_actor
      );
    else
      v_refund := public.prepare_refund_instruction(
        v_case.booking_id, 'full', null, 'support_case_full_refund:' || p_case_id::text,
        v_actor, 'support-case-full:' || p_case_id::text
      );
    end if;
  elsif v_code = 'partial_refund' then
    if p_partial_amount_minor is null or p_partial_amount_minor <= 0 then
      return jsonb_build_object('ok', false, 'error', 'partial_amount_required');
    end if;
    v_refund := public.prepare_refund_instruction(
      v_case.booking_id, 'partial', p_partial_amount_minor,
      'support_case_partial_refund:' || p_case_id::text,
      v_actor, 'support-case-partial:' || p_case_id::text || ':' || p_partial_amount_minor::text
    );
  end if;

  if p_release_hold and v_case.financial_hold_id is not null then
    v_release := public.admin_release_booking_financial_hold(
      v_case.financial_hold_id,
      'Released with case ' || v_case.public_reference || ': ' || v_code,
      v_actor
    );
  end if;

  update public.booking_support_cases
    set
      status = case when v_code = 'closed_duplicate' then 'closed' else 'resolved' end,
      resolution_code = v_code,
      resolution_note = v_note,
      customer_resolution_message = v_customer,
      resolved_at = now(),
      resolved_by = v_actor,
      supplier_warning = supplier_warning or coalesce(p_supplier_warning, false),
      updated_at = now()
    where id = p_case_id;

  if not exists (
    select 1
    from public.booking_support_cases c
    where c.booking_id = v_case.booking_id
      and public.booking_support_case_is_open(c.status)
  ) then
    update public.bookings
      set support_flag = false
      where id = v_case.booking_id;
  end if;

  perform public._support_case_append_event(
    p_case_id, 'support', v_actor, 'resolved', v_note,
    jsonb_build_object(
      'resolution_code', v_code,
      'refund', v_refund,
      'hold_release', v_release,
      'supplier_warning', coalesce(p_supplier_warning, false),
      'customer_message_saved', true
    )
  );

  insert into public.booking_support_case_messages (case_id, sender_role, sender_user_id, body)
  values (p_case_id, 'system', v_actor, v_customer);

  return jsonb_build_object(
    'ok', true,
    'id', p_case_id,
    'status', case when v_code = 'closed_duplicate' then 'closed' else 'resolved' end,
    'resolution_code', v_code,
    'refund_prep', v_refund,
    'hold_release', v_release
  );
end;
$$;

revoke all on function public.admin_resolve_booking_support_case(uuid, text, text, uuid, boolean, boolean, bigint, text) from public;
revoke all on function public.admin_resolve_booking_support_case(uuid, text, text, uuid, boolean, boolean, bigint, text) from anon, authenticated;
grant execute on function public.admin_resolve_booking_support_case(uuid, text, text, uuid, boolean, boolean, bigint, text) to service_role;

-- Historical resolved cases should not keep the booking flagged.
update public.bookings b
  set support_flag = false
  where b.support_flag = true
    and not exists (
      select 1
      from public.booking_support_cases c
      where c.booking_id = b.id
        and public.booking_support_case_is_open(c.status)
    );
