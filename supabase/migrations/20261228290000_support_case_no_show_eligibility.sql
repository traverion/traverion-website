-- Gate time-dependent traveler support reasons until the applicable
-- pickup / departure / check-in instant plus a 15-minute grace period.
-- Description, evidence, payout-hold, and escalation policy stay unchanged.

create or replace function public.booking_support_case_service_ready_at(p_booking public.bookings)
returns timestamptz
language plpgsql
stable
set search_path = public
as $$
declare
  v_tz text;
  v_listing public.listings%rowtype;
  v_hm text;
  v_hh int;
  v_mm int;
  v_local timestamp;
  v_pickup text;
  v_wall text;
  v_ready timestamptz;
begin
  if p_booking.booking_date is null
     and coalesce(p_booking.purchase_snapshot->>'inventoryFamily', '') is distinct from 'rental' then
    return null;
  end if;

  select * into v_listing from public.listings where id = p_booking.listing_id;

  v_tz := nullif(trim(coalesce(p_booking.purchase_snapshot->>'departureTimezone', '')), '');
  if v_tz is null and v_listing.id is not null then
    v_tz := nullif(trim(coalesce(v_listing.listing_extras->>'departureTimezone', '')), '');
  end if;
  if v_tz is null or v_tz = '' then
    v_tz := 'Europe/Helsinki';
  end if;
  begin
    perform timestamp '2000-01-01' at time zone v_tz;
  exception when others then
    v_tz := 'Europe/Helsinki';
  end;

  if coalesce(p_booking.purchase_snapshot->>'inventoryFamily', '') = 'rental' then
    v_pickup := nullif(trim(coalesce(p_booking.purchase_snapshot->>'pickupAt', '')), '');
    if v_pickup is not null then
      begin
        if v_pickup ~ '[Zz]$' or v_pickup ~ '[+-][0-9]{2}:[0-9]{2}$' then
          v_ready := v_pickup::timestamptz;
        else
          v_wall := left(replace(v_pickup, ' ', 'T'), 16);
          v_ready := (v_wall::timestamp) at time zone v_tz;
        end if;
        return v_ready + interval '15 minutes';
      exception when others then
        null;
      end;
    end if;
  end if;

  if p_booking.booking_date is null then
    return null;
  end if;

  if public.booking_is_stay_night(p_booking) then
    v_hm := nullif(trim(coalesce(p_booking.purchase_snapshot->>'checkInTime', '')), '');
    if v_hm is null or v_hm !~ '^\d{2}:\d{2}' then
      v_hm := '16:00';
    end if;
  elsif p_booking.pickup_time is not null then
    v_hm := to_char(p_booking.pickup_time, 'HH24:MI');
  else
    v_hm := nullif(trim(coalesce(p_booking.purchase_snapshot->>'startTimeHm', '')), '');
    if v_hm is null then
      v_hm := nullif(trim(coalesce(p_booking.purchase_snapshot->>'cancelReferenceStartHm', '')), '');
    end if;
    if v_hm is null and p_booking.start_time is not null then
      v_hm := to_char(p_booking.start_time, 'HH24:MI');
    end if;
    if v_hm is null then
      v_hm := '00:00';
    end if;
  end if;

  begin
    v_hh := split_part(v_hm, ':', 1)::int;
    v_mm := split_part(v_hm, ':', 2)::int;
  exception when others then
    v_hh := case when public.booking_is_stay_night(p_booking) then 16 else 0 end;
    v_mm := 0;
  end;

  v_local := p_booking.booking_date::timestamp + make_interval(hours => v_hh, mins => v_mm);
  begin
    v_ready := v_local at time zone v_tz;
  exception when others then
    v_ready := v_local at time zone 'Europe/Helsinki';
  end;
  return v_ready + interval '15 minutes';
end;
$$;

revoke all on function public.booking_support_case_service_ready_at(public.bookings) from public;
revoke all on function public.booking_support_case_service_ready_at(public.bookings) from anon, authenticated;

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
    and status in ('submitted', 'under_review', 'waiting_operator', 'escalated')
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
    v_due := null; -- immediate priority; no mandatory wait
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
    'waiting_operator', v_priority, now(), v_due,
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

  insert into public.booking_messages (booking_id, sender_role, sender_user_id, body)
  values (
    v_booking.id, 'system', v_uid,
    'Traveler opened support case ' || v_ref || ' (' || v_reason || '). Supplier response may be requested.'
  );

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'public_reference', v_ref,
    'status', 'waiting_operator',
    'priority', v_priority,
    'response_due_at', v_due,
    'financial_hold_id', v_hold_id,
    'hold_is_internal_only', true
  );
end;
$$;

revoke all on function public.open_booking_support_case(uuid, text, text, text) from public;
grant execute on function public.open_booking_support_case(uuid, text, text, text) to authenticated;
