-- Canonical booking money. Historical capture stays on original_amount_paid.
-- amount_paid is net collected. refunded_amount is the cumulative Stripe refund.
-- Paid rows with a null amount_paid are left untouched.

alter table public.bookings
  add column if not exists original_amount_paid numeric,
  add column if not exists refunded_amount numeric;

comment on column public.bookings.original_amount_paid is
  'Immutable amount captured at payment. Refunds do not rewrite this value.';
comment on column public.bookings.refunded_amount is
  'Cumulative amount refunded by Stripe. Zero when nothing has been refunded.';
comment on column public.bookings.amount_paid is
  'Net collected amount still held after refunds. Zero after a full refund.';

update public.bookings
set original_amount_paid = amount_paid
where original_amount_paid is null
  and amount_paid is not null;

update public.bookings
set refunded_amount = case
  when lower(trim(coalesce(payment_status, ''))) = 'refunded' then coalesce(original_amount_paid, amount_paid, 0)
  when original_amount_paid is not null and amount_paid is not null and original_amount_paid > amount_paid
    then original_amount_paid - amount_paid
  else 0
end
where refunded_amount is null
  and amount_paid is not null;

create or replace function public.bookings_preserve_original_amount()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.original_amount_paid is null and new.amount_paid is not null then
      new.original_amount_paid := new.amount_paid;
    end if;
    if new.refunded_amount is null and new.amount_paid is not null then
      new.refunded_amount := 0;
    end if;
    return new;
  end if;

  if old.original_amount_paid is not null then
    new.original_amount_paid := old.original_amount_paid;
  elsif new.amount_paid is not null and new.original_amount_paid is null then
    new.original_amount_paid := new.amount_paid;
  end if;

  if new.refunded_amount is null then
    new.refunded_amount := coalesce(old.refunded_amount, 0);
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_preserve_original_amount on public.bookings;
create trigger bookings_preserve_original_amount
before insert or update on public.bookings
for each row
execute function public.bookings_preserve_original_amount();

create or replace function public.bookings_protect_payment_fields()
returns trigger
language plpgsql
as $$
declare
  v_role text := coalesce(auth.role(), '');
  v_paid boolean;
  v_bypass_cancel_guard boolean;
begin
  if tg_op <> 'UPDATE' then
    return new;
  end if;
  if v_role in ('service_role', '') then
    return new;
  end if;

  new.payment_status := old.payment_status;
  new.amount_paid := old.amount_paid;
  new.original_amount_paid := old.original_amount_paid;
  new.refunded_amount := old.refunded_amount;
  new.checkout_session_id := old.checkout_session_id;
  new.payment_intent_id := old.payment_intent_id;
  new.paid_at := old.paid_at;
  new.total_amount := old.total_amount;
  new.currency := old.currency;
  new.listing_id := old.listing_id;
  new.guest_user_id := old.guest_user_id;
  new.guest_email := old.guest_email;
  new.guest_name := old.guest_name;
  new.purchase_snapshot := old.purchase_snapshot;
  new.guest_breakdown := old.guest_breakdown;
  new.booking_number := old.booking_number;
  new.public_reference := old.public_reference;
  new.applied_discount_id := old.applied_discount_id;
  new.approval_status := old.approval_status;
  new.approval_expires_at := old.approval_expires_at;
  new.approval_decided_at := old.approval_decided_at;
  new.approval_decided_by := old.approval_decided_by;
  new.checkout_attempt_key := old.checkout_attempt_key;

  new.booking_date := old.booking_date;
  new.check_out := old.check_out;
  new.nights := old.nights;
  new.nightly_amount := old.nightly_amount;
  new.cleaning_fee := old.cleaning_fee;
  new.booking_option_id := old.booking_option_id;
  new.guests := old.guests;
  new.hold_expires_at := old.hold_expires_at;

  v_paid := lower(trim(coalesce(old.payment_status, ''))) in ('paid', 'authorized');

  v_bypass_cancel_guard :=
    coalesce(current_setting('app.bypass_booking_cancellation_guard', true), '') = 'true';
  if v_paid and not v_bypass_cancel_guard
    and (
      lower(trim(coalesce(old.status, ''))) = 'cancelled'
      or lower(trim(coalesce(new.status, ''))) = 'cancelled'
    )
  then
    new.status := old.status;
    new.cancelled_at := old.cancelled_at;
    new.cancellation_reason := old.cancellation_reason;
    new.refund_choice := old.refund_choice;
  end if;

  return new;
end;
$$;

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
  where id = p_booking_id
  for update;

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

create or replace function public.claim_refund_instruction_for_execution(
  p_idempotency_key text,
  p_stale_after_seconds int default 120
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.booking_refund_instructions%rowtype;
  v_stale interval := make_interval(secs => greatest(30, coalesce(p_stale_after_seconds, 120)));
begin
  select * into v_row
  from public.booking_refund_instructions
  where idempotency_key = nullif(btrim(coalesce(p_idempotency_key, '')), '');

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'instruction_not_found');
  end if;

  -- Serialize every refund claim for one booking before locking the instruction.
  perform 1 from public.bookings where id = v_row.booking_id for update;

  select * into v_row
  from public.booking_refund_instructions
  where id = v_row.id
  for update;

  if v_row.status = 'succeeded' then
    return jsonb_build_object(
      'ok', true,
      'already', true,
      'id', v_row.id,
      'status', v_row.status,
      'stripe_refund_id', v_row.stripe_refund_id,
      'amount_minor', v_row.amount_minor,
      'currency', v_row.currency,
      'booking_id', v_row.booking_id
    );
  end if;

  if v_row.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'instruction_cancelled');
  end if;

  if v_row.status = 'processing'
     and nullif(trim(coalesce(v_row.stripe_refund_id, '')), '') is null
     and v_row.updated_at < now() - v_stale
  then
    update public.booking_refund_instructions
      set status = 'ready', updated_at = now(), provider_error = 'reclaimed_stale_processing'
      where id = v_row.id;
    v_row.status := 'ready';
  end if;

  if v_row.status = 'processing' and nullif(trim(coalesce(v_row.stripe_refund_id, '')), '') is not null then
    return jsonb_build_object(
      'ok', true,
      'already', true,
      'id', v_row.id,
      'status', 'submitted',
      'stripe_refund_id', v_row.stripe_refund_id,
      'amount_minor', v_row.amount_minor,
      'currency', v_row.currency,
      'booking_id', v_row.booking_id
    );
  end if;

  if exists (
    select 1
    from public.booking_refund_instructions other
    where other.booking_id = v_row.booking_id
      and other.id <> v_row.id
      and other.status = 'processing'
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_claimable', 'status', 'processing');
  end if;

  if v_row.status not in ('ready', 'failed') then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_claimable',
      'status', v_row.status,
      'id', v_row.id,
      'stripe_refund_id', v_row.stripe_refund_id
    );
  end if;

  update public.booking_refund_instructions
    set
      status = 'processing',
      updated_at = now(),
      provider_error = null
    where id = v_row.id
      and status in ('ready', 'failed')
  returning * into v_row;

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'claim_race');
  end if;

  update public.bookings
    set
      auto_refund_status = 'processing',
      auto_refund_error = null,
      auto_refund_updated_at = now()
    where id = v_row.booking_id
      and lower(trim(coalesce(payment_status, ''))) <> 'refunded';

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'status', 'processing',
    'amount_minor', v_row.amount_minor,
    'currency', v_row.currency,
    'booking_id', v_row.booking_id,
    'idempotency_key', v_row.idempotency_key
  );
end;
$$;

revoke all on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) from public;
revoke all on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) from anon, authenticated;
grant execute on function public.prepare_refund_instruction(uuid, text, bigint, text, uuid, text) to service_role;

revoke all on function public.claim_refund_instruction_for_execution(text, int) from public;
revoke all on function public.claim_refund_instruction_for_execution(text, int) from anon, authenticated;
grant execute on function public.claim_refund_instruction_for_execution(text, int) to service_role;
