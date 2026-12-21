-- One live unpaid checkout per traveler attempt.
-- The same attempt key cannot insert a second pending booking.
-- A changed date, party, price, departure or pickup is a different key.
-- Expired and failed rows leave the unique index, so a later attempt can start.

alter table public.bookings
  add column if not exists checkout_attempt_key text;

comment on column public.bookings.checkout_attempt_key is
  'Stable identity of one unpaid checkout attempt. Service role only. Not a client secret.';

create unique index if not exists bookings_one_live_checkout_attempt_uidx
  on public.bookings (guest_user_id, checkout_attempt_key)
  where checkout_attempt_key is not null
    and payment_status = 'pending'
    and status = 'pending';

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

create or replace function public.claim_checkout_attempt(
  p_listing_id uuid,
  p_guest_email text,
  p_guest_name text,
  p_guests integer,
  p_booking_date date,
  p_check_out date,
  p_special_requests text,
  p_total_amount numeric,
  p_currency text,
  p_guest_user_id uuid,
  p_booking_option_id text,
  p_nights integer,
  p_nightly_amount numeric,
  p_cleaning_fee numeric,
  p_hold_expires_at timestamptz,
  p_start_time time,
  p_attempt_key text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := nullif(trim(coalesce(p_attempt_key, '')), '');
  v_existing public.bookings%rowtype;
  v_id uuid;
begin
  if p_guest_user_id is null then
    raise exception 'Guest is required.';
  end if;
  if v_key is null or length(v_key) < 32 then
    raise exception 'Checkout attempt key is required.';
  end if;

  perform public.expire_stale_checkout_holds(p_listing_id);

  select * into v_existing
  from public.bookings b
  where b.guest_user_id = p_guest_user_id
    and b.checkout_attempt_key = v_key
    and b.payment_status = 'pending'
    and b.status = 'pending'
    and (b.hold_expires_at is null or b.hold_expires_at > now())
  order by b.created_at desc
  limit 1;

  if v_existing.id is not null then
    return jsonb_build_object(
      'booking_id', v_existing.id,
      'reused', true,
      'checkout_session_id', v_existing.checkout_session_id,
      'hold_expires_at', v_existing.hold_expires_at
    );
  end if;

  begin
    v_id := public.claim_pending_checkout_booking(
      p_listing_id,
      p_guest_email,
      p_guest_name,
      p_guests,
      p_booking_date,
      p_check_out,
      p_special_requests,
      p_total_amount,
      p_currency,
      p_guest_user_id,
      p_booking_option_id,
      p_nights,
      p_nightly_amount,
      p_cleaning_fee,
      p_hold_expires_at,
      p_start_time
    );

    update public.bookings
    set checkout_attempt_key = v_key
    where id = v_id;

    return jsonb_build_object(
      'booking_id', v_id,
      'reused', false,
      'checkout_session_id', null,
      'hold_expires_at', p_hold_expires_at
    );
  exception
    when unique_violation then
      select * into v_existing
      from public.bookings b
      where b.guest_user_id = p_guest_user_id
        and b.checkout_attempt_key = v_key
        and b.payment_status = 'pending'
        and b.status = 'pending'
      order by b.created_at desc
      limit 1;
      if v_existing.id is null then
        raise;
      end if;
      return jsonb_build_object(
        'booking_id', v_existing.id,
        'reused', true,
        'checkout_session_id', v_existing.checkout_session_id,
        'hold_expires_at', v_existing.hold_expires_at
      );
  end;
end;
$$;

comment on function public.claim_checkout_attempt(
  uuid, text, text, integer, date, date, text, numeric, text, uuid, text, integer, numeric, numeric, timestamptz, time, text
) is
  'Creates one pending checkout for an attempt key, or returns the live pending row for that key. Inventory assert stays inside claim_pending_checkout_booking.';

revoke all on function public.claim_checkout_attempt(
  uuid, text, text, integer, date, date, text, numeric, text, uuid, text, integer, numeric, numeric, timestamptz, time, text
) from public, anon, authenticated;
grant execute on function public.claim_checkout_attempt(
  uuid, text, text, integer, date, date, text, numeric, text, uuid, text, integer, numeric, numeric, timestamptz, time, text
) to service_role;
