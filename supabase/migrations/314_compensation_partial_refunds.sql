-- Compensation refunds stay on a confirmed booking. Several partial instructions
-- may be prepared, but their ready, processing, and succeeded amounts cannot
-- exceed the original captured gross. Execution is still a separate Stripe call.

create or replace function public.prepare_refund_instruction(
  p_booking_id uuid,
  p_kind text,
  p_amount_minor bigint default null,
  p_reason text default null,
  p_actor_id uuid default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay text;
  v_status text;
  v_currency text;
  v_amount_paid numeric;
  v_gross_minor bigint;
  v_captured_minor bigint;
  v_open_minor bigint;
  v_committed_minor bigint;
  v_amount_minor bigint;
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_key text;
  v_id uuid;
  v_existing public.booking_refund_instructions;
begin
  select
    lower(trim(coalesce(payment_status, ''))),
    lower(trim(coalesce(status, ''))),
    upper(trim(coalesce(nullif(currency, ''), 'EUR'))),
    amount_paid
  into v_pay, v_status, v_currency, v_amount_paid
  from public.bookings
  where id = p_booking_id;

  if v_pay is null then
    return jsonb_build_object('ok', false, 'error', 'booking_not_found');
  end if;
  if v_pay not in ('paid', 'complete', 'succeeded') then
    return jsonb_build_object('ok', false, 'error', 'not_paid');
  end if;
  if v_kind not in ('full', 'partial', 'remaining') then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;

  v_gross_minor := public.commercial_amount_to_minor(coalesce(v_amount_paid, 0));
  if v_kind in ('full', 'remaining') then
    v_amount_minor := v_gross_minor;
  else
    v_amount_minor := p_amount_minor;
  end if;

  if v_amount_minor is null or v_amount_minor <= 0 then
    return jsonb_build_object('ok', false, 'error', 'amount_required');
  end if;

  select coalesce(sum(amount_minor), 0)::bigint
    into v_open_minor
  from public.booking_refund_instructions
  where booking_id = p_booking_id
    and status in ('ready', 'processing')
    and kind in ('partial', 'remaining', 'full');

  if v_amount_minor + v_open_minor > v_gross_minor then
    return jsonb_build_object(
      'ok', false,
      'error', 'amount_exceeds_collected',
      'open_minor', v_open_minor,
      'collected_minor', v_gross_minor
    );
  end if;

  select gross_minor
    into v_captured_minor
  from public.booking_commercial_snapshots
  where booking_id = p_booking_id;

  if v_captured_minor is not null then
    select coalesce(sum(amount_minor), 0)::bigint
      into v_committed_minor
    from public.booking_refund_instructions
    where booking_id = p_booking_id
      and status in ('ready', 'processing', 'succeeded')
      and kind in ('partial', 'remaining', 'full');
    if v_amount_minor + v_committed_minor > v_captured_minor then
      return jsonb_build_object(
        'ok', false,
        'error', 'amount_exceeds_captured',
        'committed_minor', v_committed_minor,
        'captured_minor', v_captured_minor
      );
    end if;
  elsif v_amount_minor > v_gross_minor then
    return jsonb_build_object('ok', false, 'error', 'amount_exceeds_collected');
  end if;

  v_key := coalesce(
    nullif(btrim(coalesce(p_idempotency_key, '')), ''),
    'refund:' || p_booking_id::text || ':' || v_kind || ':' || v_amount_minor::text
  );

  select * into v_existing from public.booking_refund_instructions where idempotency_key = v_key;
  if v_existing.id is not null then
    return jsonb_build_object('ok', true, 'already', true, 'id', v_existing.id, 'status', v_existing.status);
  end if;

  insert into public.booking_refund_instructions (
    booking_id, idempotency_key, kind, amount_minor, currency, reason, status, created_by, note
  ) values (
    p_booking_id, v_key, v_kind, v_amount_minor, v_currency,
    nullif(btrim(coalesce(p_reason, '')), ''),
    'ready', p_actor_id,
    'Compensation partials execute through execute-booking-refund without cancelling the booking.'
  )
  returning id into v_id;

  insert into public.financial_audit_log (
    actor_id, action, booking_id, amount_minor, currency, reason, after_state
  ) values (
    p_actor_id, 'prepare_refund_instruction', p_booking_id, v_amount_minor, v_currency, p_reason,
    jsonb_build_object('instruction_id', v_id, 'kind', v_kind, 'idempotency_key', v_key, 'booking_status', v_status)
  );

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'status', 'ready',
    'amount_minor', v_amount_minor,
    'currency', v_currency,
    'executes_stripe', false
  );
end;
$$;

revoke all on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) from public;
revoke all on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) from anon, authenticated;
grant execute on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) to service_role;

comment on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) is
  'Queues a refund instruction. Partial amounts plus other open or succeeded refunds cannot exceed the captured gross. Does not call Stripe and does not cancel the booking.';
