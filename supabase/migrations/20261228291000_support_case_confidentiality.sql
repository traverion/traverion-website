-- Confidential support cases: traveler + admin only until an authorized
-- admin explicitly requests supplier involvement. Do not post case events
-- into the shared booking conversation. Keep internal audit history,
-- payout-hold protection, and existing refund/settlement policy.

alter table public.booking_support_cases
  add column if not exists supplier_involvement_requested_at timestamptz,
  add column if not exists supplier_request_message text,
  add column if not exists traveler_info_requested_at timestamptz,
  add column if not exists traveler_info_request_message text;

do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.booking_support_cases'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%waiting_operator%'
  loop
    execute format('alter table public.booking_support_cases drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.booking_support_cases
  add constraint booking_support_cases_status_check
  check (status in (
    'submitted',
    'awaiting_review',
    'under_review',
    'waiting_traveler',
    'waiting_operator',
    'escalated',
    'resolved',
    'closed'
  ));

alter table public.booking_support_cases
  drop constraint if exists booking_support_cases_supplier_request_len;
alter table public.booking_support_cases
  add constraint booking_support_cases_supplier_request_len
  check (supplier_request_message is null or char_length(supplier_request_message) <= 4000);

alter table public.booking_support_cases
  drop constraint if exists booking_support_cases_traveler_info_len;
alter table public.booking_support_cases
  add constraint booking_support_cases_traveler_info_len
  check (traveler_info_request_message is null or char_length(traveler_info_request_message) <= 4000);

drop policy if exists booking_support_cases_select on public.booking_support_cases;
create policy booking_support_cases_select on public.booking_support_cases
  for select using (
    public.is_traverion_panel_admin()
    or (
      customer_user_id is not null and customer_user_id = auth.uid()
    )
    or (
      nullif(trim(coalesce(customer_email, '')), '') is not null
      and lower(trim(customer_email)) = lower(trim(coalesce(public.jwt_verified_email(), '')))
    )
  );

drop policy if exists booking_support_case_events_select on public.booking_support_case_events;
create policy booking_support_case_events_select on public.booking_support_case_events
  for select using (
    exists (
      select 1 from public.booking_support_cases c
      where c.id = case_id
        and (
          public.is_traverion_panel_admin()
          or (c.customer_user_id is not null and c.customer_user_id = auth.uid())
          or (
            nullif(trim(coalesce(c.customer_email, '')), '') is not null
            and lower(trim(c.customer_email)) = lower(trim(coalesce(public.jwt_verified_email(), '')))
          )
        )
    )
  );

drop policy if exists booking_support_case_messages_select on public.booking_support_case_messages;
create policy booking_support_case_messages_select on public.booking_support_case_messages
  for select using (
    exists (
      select 1 from public.booking_support_cases c
      where c.id = case_id
        and (
          public.is_traverion_panel_admin()
          or (c.customer_user_id is not null and c.customer_user_id = auth.uid())
          or (
            nullif(trim(coalesce(c.customer_email, '')), '') is not null
            and lower(trim(c.customer_email)) = lower(trim(coalesce(public.jwt_verified_email(), '')))
          )
        )
    )
  );

revoke all on public.booking_support_cases from anon, authenticated;
revoke all on public.booking_support_case_events from anon, authenticated;
revoke all on public.booking_support_case_messages from anon, authenticated;
grant select (
  id, public_reference, booking_id, listing_id, supplier_id,
  reason_code, description, evidence_notes, status, priority,
  reported_at, response_due_at, escalated_at,
  supplier_response, supplier_responded_at,
  resolution_code, resolution_note, resolved_at,
  supplier_involvement_requested_at, supplier_request_message,
  traveler_info_requested_at, traveler_info_request_message,
  created_at, updated_at
) on public.booking_support_cases to authenticated;

create or replace function public.open_booking_support_case(
  p_booking_id uuid,
  p_reason_code text,
  p_description text,
  p_evidence_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings%rowtype;
  v_supplier uuid;
  v_listing uuid;
  v_reason text := lower(trim(coalesce(p_reason_code, '')));
  v_desc text := left(trim(coalesce(p_description, '')), 4000);
  v_evidence text := left(trim(coalesce(p_evidence_notes, '')), 4000);
  v_id uuid;
  v_ref text;
  v_priority text := 'normal';
  v_due timestamptz;
  v_hold jsonb;
  v_hold_id uuid;
  v_existing uuid;
  v_ready_at timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;
  if v_reason not in (
    'operator_no_show', 'not_provided', 'operator_unresponsive', 'refund_problem',
    'pickup_meeting', 'not_as_described', 'safety', 'other'
  ) then
    return jsonb_build_object('ok', false, 'error', 'Choose a valid reason.');
  end if;
  if char_length(v_desc) < 20 then
    return jsonb_build_object('ok', false, 'error', 'Please describe what happened (at least a short paragraph).');
  end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if v_booking.id is null then
    return jsonb_build_object('ok', false, 'error', 'This booking is not available.');
  end if;
  if not public.booking_traveler_owns(v_booking.guest_user_id, v_booking.guest_email) then
    return jsonb_build_object('ok', false, 'error', 'Only the traveler on this booking can open a support case.');
  end if;

  if v_reason in ('operator_no_show', 'not_provided') then
    v_ready_at := public.booking_support_case_service_ready_at(v_booking);
    if v_ready_at is null or now() < v_ready_at then
      return jsonb_build_object(
        'ok', false,
        'error', case
          when v_reason = 'operator_no_show' then
            'Operator did not arrive can be reported after the pickup or departure time, plus a 15-minute wait.'
          else
            'Activity or accommodation not provided can be reported after the pickup, departure, or check-in time, plus a 15-minute wait.'
        end
      );
    end if;
  end if;

  select id into v_existing
  from public.booking_support_cases
  where booking_id = p_booking_id
    and reason_code = v_reason
    and status in ('submitted', 'awaiting_review', 'under_review', 'waiting_traveler', 'waiting_operator', 'escalated')
  limit 1;
  if v_existing is not null then
    select public_reference into v_ref from public.booking_support_cases where id = v_existing;
    return jsonb_build_object(
      'ok', true,
      'already', true,
      'id', v_existing,
      'public_reference', v_ref
    );
  end if;

  select l.supplier_id, l.id into v_supplier, v_listing
  from public.listings l where l.id = v_booking.listing_id;
  if v_supplier is null then
    return jsonb_build_object('ok', false, 'error', 'Listing not found.');
  end if;

  if v_reason = 'safety' then
    v_priority := 'urgent';
    v_due := null;
  elsif v_reason = 'operator_no_show' then
    v_priority := 'high';
    v_due := now() + interval '48 hours';
  else
    v_priority := 'normal';
    v_due := now() + interval '72 hours';
  end if;

  insert into public.booking_support_cases (
    booking_id, listing_id, supplier_id,
    customer_user_id, customer_email,
    reason_code, description, evidence_notes,
    status, priority, reported_at, response_due_at,
    payment_intent_id, amount_paid, currency
  ) values (
    v_booking.id, v_listing, v_supplier,
    coalesce(v_booking.guest_user_id, v_uid), v_booking.guest_email,
    v_reason, v_desc, nullif(v_evidence, ''),
    'awaiting_review', v_priority, now(), v_due,
    v_booking.payment_intent_id, v_booking.amount_paid, v_booking.currency
  )
  returning id, public_reference into v_id, v_ref;

  update public.bookings
    set support_flag = true
    where id = v_booking.id;

  -- Internal payout hold foundation (does NOT escrow Stripe funds).
  v_hold := public.admin_set_booking_financial_hold(
    v_booking.id,
    'customer_support_case',
    'Support case ' || v_ref || ' (' || v_reason || ')',
    v_uid
  );
  if coalesce((v_hold->>'ok')::boolean, false) then
    v_hold_id := nullif(v_hold->>'id', '')::uuid;
    update public.booking_support_cases
      set financial_hold_id = v_hold_id
      where id = v_id;
  end if;

  perform public._support_case_append_event(
    v_id, 'customer', v_uid, 'case_opened', v_desc,
    jsonb_build_object('reason_code', v_reason, 'priority', v_priority, 'hold_id', v_hold_id)
  );

  insert into public.booking_support_case_messages (case_id, sender_role, sender_user_id, body)
  values (v_id, 'system', v_uid,
    'Your support case was submitted. Traverion Support has been notified. Reference ' || v_ref || '.');

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'public_reference', v_ref,
    'status', 'awaiting_review',
    'priority', v_priority,
    'response_due_at', v_due
  );
end;
$$;

revoke all on function public.open_booking_support_case(uuid, text, text, text) from public;
grant execute on function public.open_booking_support_case(uuid, text, text, text) to authenticated;

create or replace function public.respond_booking_support_case(
  p_case_id uuid,
  p_response text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_case public.booking_support_cases%rowtype;
  v_text text := left(trim(coalesce(p_response, '')), 4000);
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;
  if char_length(v_text) < 12 then
    return jsonb_build_object('ok', false, 'error', 'Please provide a short explanation.');
  end if;

  select * into v_case from public.booking_support_cases where id = p_case_id for update;
  if v_case.id is null then
    return jsonb_build_object('ok', false, 'error', 'Case not found.');
  end if;
  if not public.is_listing_supplier_bookings_editor(v_case.listing_id) then
    return jsonb_build_object('ok', false, 'error', 'You can only respond on your own listings.');
  end if;
  if v_case.supplier_involvement_requested_at is null then
    return jsonb_build_object('ok', false, 'error', 'Traverion Support has not asked for a supplier response on this case.');
  end if;
  if v_case.status in ('resolved', 'closed') then
    return jsonb_build_object('ok', false, 'error', 'This case is already closed.');
  end if;

  update public.booking_support_cases
    set
      supplier_response = v_text,
      supplier_responded_at = now(),
      supplier_responded_by = v_uid,
      status = case when status = 'escalated' then 'escalated' else 'under_review' end,
      updated_at = now()
    where id = p_case_id;

  perform public._support_case_append_event(
    p_case_id, 'supplier', v_uid, 'supplier_response', v_text, '{}'::jsonb
  );

  insert into public.booking_support_case_messages (case_id, sender_role, sender_user_id, body)
  values (p_case_id, 'supplier', v_uid, v_text);

  return jsonb_build_object('ok', true, 'id', p_case_id, 'status', 'under_review');
end;
$$;

revoke all on function public.respond_booking_support_case(uuid, text) from public;
grant execute on function public.respond_booking_support_case(uuid, text) to authenticated;

create or replace function public.list_supplier_involved_support_cases()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.reported_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      c.id,
      c.public_reference,
      c.booking_id,
      c.listing_id,
      c.status,
      c.reported_at,
      c.supplier_request_message,
      c.supplier_response,
      c.supplier_responded_at,
      b.public_reference as booking_reference,
      b.booking_date
    from public.booking_support_cases c
    join public.bookings b on b.id = c.booking_id
    where c.supplier_involvement_requested_at is not null
      and c.status in ('waiting_operator', 'under_review', 'escalated')
      and public.is_listing_supplier_bookings_editor(c.listing_id)
    order by c.reported_at desc
    limit 50
  ) x;

  return jsonb_build_object('ok', true, 'items', v_rows);
end;
$$;

revoke all on function public.list_supplier_involved_support_cases() from public;
grant execute on function public.list_supplier_involved_support_cases() to authenticated;

create or replace function public.admin_booking_support_case_action(
  p_case_id uuid,
  p_action text,
  p_note text,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case public.booking_support_cases%rowtype;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_note text := left(trim(coalesce(p_note, '')), 4000);
  v_actor uuid := coalesce(p_actor_id, auth.uid());
  v_due timestamptz;
begin
  if v_actor is null and coalesce(auth.role(), '') is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if coalesce(auth.role(), '') is distinct from 'service_role'
     and not public.is_traverion_panel_admin() then
    return jsonb_build_object('ok', false, 'error', 'admin_required');
  end if;
  if v_action not in ('start_investigation', 'request_traveler_info', 'request_supplier_response') then
    return jsonb_build_object('ok', false, 'error', 'invalid_action');
  end if;

  select * into v_case from public.booking_support_cases where id = p_case_id for update;
  if v_case.id is null then
    return jsonb_build_object('ok', false, 'error', 'case_not_found');
  end if;
  if v_case.status in ('resolved', 'closed') then
    return jsonb_build_object('ok', false, 'error', 'case_closed');
  end if;

  if v_action = 'start_investigation' then
    update public.booking_support_cases
      set status = 'under_review',
          updated_at = now()
      where id = p_case_id;
    perform public._support_case_append_event(
      p_case_id, 'support', v_actor, 'investigation_started',
      nullif(v_note, ''), '{}'::jsonb
    );
    return jsonb_build_object('ok', true, 'id', p_case_id, 'status', 'under_review');
  end if;

  if char_length(v_note) < 12 then
    return jsonb_build_object('ok', false, 'error', 'request_note_required');
  end if;

  if v_action = 'request_traveler_info' then
    update public.booking_support_cases
      set status = 'waiting_traveler',
          traveler_info_requested_at = now(),
          traveler_info_request_message = v_note,
          updated_at = now()
      where id = p_case_id;
    perform public._support_case_append_event(
      p_case_id, 'support', v_actor, 'traveler_info_requested', v_note, '{}'::jsonb
    );
    insert into public.booking_support_case_messages (case_id, sender_role, sender_user_id, body)
    values (p_case_id, 'support', v_actor, v_note);
    return jsonb_build_object('ok', true, 'id', p_case_id, 'status', 'waiting_traveler');
  end if;

  v_due := now() + case
    when v_case.reason_code = 'operator_no_show' then interval '48 hours'
    else interval '72 hours'
  end;

  update public.booking_support_cases
    set status = 'waiting_operator',
        supplier_involvement_requested_at = coalesce(supplier_involvement_requested_at, now()),
        supplier_request_message = v_note,
        response_due_at = v_due,
        updated_at = now()
    where id = p_case_id;
  perform public._support_case_append_event(
    p_case_id, 'support', v_actor, 'supplier_requested', v_note, '{}'::jsonb
  );
  insert into public.booking_support_case_messages (case_id, sender_role, sender_user_id, body)
  values (p_case_id, 'support', v_actor, v_note);

  return jsonb_build_object(
    'ok', true,
    'id', p_case_id,
    'status', 'waiting_operator',
    'supplier_involvement_requested', true
  );
end;
$$;

revoke all on function public.admin_booking_support_case_action(uuid, text, text, uuid) from public;
revoke all on function public.admin_booking_support_case_action(uuid, text, text, uuid) from anon, authenticated;
grant execute on function public.admin_booking_support_case_action(uuid, text, text, uuid) to service_role;

create or replace function public.process_overdue_booking_support_cases(
  p_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(auth.role(), '');
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 100));
  v_row public.booking_support_cases%rowtype;
  v_n int := 0;
  v_ids uuid[] := array[]::uuid[];
begin
  if v_role is distinct from 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'service_role_required');
  end if;

  for v_row in
    select *
    from public.booking_support_cases
    where status = 'waiting_operator'
      and supplier_involvement_requested_at is not null
      and response_due_at is not null
      and response_due_at <= now()
      and reason_code = 'operator_no_show'
      and supplier_responded_at is null
    order by response_due_at asc
    limit v_limit
  loop
    update public.booking_support_cases
      set status = 'escalated',
          escalated_at = now(),
          priority = 'high',
          updated_at = now()
      where id = v_row.id
        and status = 'waiting_operator';

    if found then
      v_n := v_n + 1;
      v_ids := array_append(v_ids, v_row.id);
      perform public._support_case_append_event(
        v_row.id, 'system', null, 'auto_escalated_48h',
        'No supplier response within 48 hours of the requested operator response. Support review required before any refund.',
        jsonb_build_object('response_due_at', v_row.response_due_at)
      );
      insert into public.booking_support_case_messages (case_id, sender_role, sender_user_id, body)
      values (
        v_row.id, 'system', null,
        'This case was escalated automatically after 48 hours without an operator response. A Traverion specialist will review evidence before approving any refund.'
      );
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'escalated', v_n, 'case_ids', to_jsonb(v_ids));
end;
$$;

revoke all on function public.process_overdue_booking_support_cases(integer) from public;
revoke all on function public.process_overdue_booking_support_cases(integer) from anon, authenticated;
grant execute on function public.process_overdue_booking_support_cases(integer) to service_role;

-- Unique open-case index still covers the new in-progress statuses.
drop index if exists public.booking_support_cases_open_reason_uidx;
create unique index if not exists booking_support_cases_open_reason_uidx
  on public.booking_support_cases (booking_id, reason_code)
  where status in (
    'submitted',
    'awaiting_review',
    'under_review',
    'waiting_traveler',
    'waiting_operator',
    'escalated'
  );
