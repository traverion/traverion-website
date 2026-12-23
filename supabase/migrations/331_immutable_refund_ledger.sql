-- Immutable financial journal: refunds append adjustments.
-- Original booking_earnings and platform_commission amounts stay unchanged.
-- Missing commercial snapshots are not reconstructed.

create or replace function public.ledger_booking_supplier_remaining(p_booking_id uuid)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce((
    select e.amount
    from public.supplier_ledger_entries e
    where e.booking_id = p_booking_id and e.kind = 'booking_earnings'
    limit 1
  ), 0)
  + coalesce((
    select sum(a.amount)
    from public.supplier_ledger_entries a
    where a.booking_id = p_booking_id
      and a.kind = 'adjustment'
      and a.source_id like '%:supplier'
  ), 0)
  + coalesce((
    select sum(r.amount)
    from public.supplier_ledger_entries r
    where r.booking_id = p_booking_id and r.kind = 'refund'
  ), 0);
$$;

create or replace function public.ledger_booking_commission_remaining(p_booking_id uuid)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce((
    select e.amount
    from public.supplier_ledger_entries e
    where e.booking_id = p_booking_id and e.kind = 'platform_commission'
    limit 1
  ), 0)
  + coalesce((
    select sum(a.amount)
    from public.supplier_ledger_entries a
    where a.booking_id = p_booking_id
      and a.kind = 'adjustment'
      and (
        a.source_id like '%:commission'
        or a.source_id like '%:commission_rev'
      )
  ), 0);
$$;

revoke all on function public.ledger_booking_supplier_remaining(uuid) from public;
revoke all on function public.ledger_booking_commission_remaining(uuid) from public;
grant execute on function public.ledger_booking_supplier_remaining(uuid) to service_role;
grant execute on function public.ledger_booking_commission_remaining(uuid) to service_role;

-- Cancel paths historically reversed the original earnings row. After partial
-- refunds that row stays original, so the reversal must use the running remainder.
create or replace function public.trg_refund_uses_running_supplier_remainder()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remain numeric;
begin
  if new.kind = 'refund' and new.booking_id is not null then
    v_remain := public.ledger_booking_supplier_remaining(new.booking_id);
    if v_remain < 0 then
      v_remain := 0;
    end if;
    new.amount := - v_remain;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_refund_uses_running_supplier_remainder on public.supplier_ledger_entries;
create trigger trg_refund_uses_running_supplier_remainder
before insert on public.supplier_ledger_entries
for each row
execute function public.trg_refund_uses_running_supplier_remainder();

create or replace function public.trg_reverse_platform_commission_on_earnings_refund()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_status text;
  v_amount_minor bigint;
  v_comm_remain numeric;
begin
  if new.kind = 'refund' and new.booking_id is not null then
    v_comm_remain := public.ledger_booking_commission_remaining(new.booking_id);
    if v_comm_remain > 0 then
      insert into public.supplier_ledger_entries (
        supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
      )
      select
        e.supplier_id, e.booking_id, 'adjustment', - v_comm_remain, e.currency,
        'Platform commission reversal',
        e.booking_id::text || ':commission_rev',
        'traverion_commercial_v1'
      from public.supplier_ledger_entries e
      where e.kind = 'platform_commission' and e.booking_id = new.booking_id
      on conflict (kind, source_id) do nothing;
    end if;

    select status, amount_minor into v_item_status, v_amount_minor
    from public.supplier_earning_items
    where booking_id = new.booking_id;

    if v_item_status = 'paid' and coalesce(v_amount_minor, 0) > 0 then
      perform public.commercial_record_post_payout_recovery(
        new.booking_id,
        v_amount_minor,
        'Cancel/refund after supplier payout recorded'
      );
      update public.supplier_earning_items
        set status = 'reversed', amount_minor = 0, updated_at = now()
      where booking_id = new.booking_id and status <> 'reversed';
    else
      perform public.commercial_unlink_earning_from_unpaid_periods(new.booking_id);
      update public.supplier_earning_items
        set status = 'reversed', amount_minor = 0, payout_period_id = null, updated_at = now()
      where booking_id = new.booking_id and status <> 'reversed';
    end if;

    update public.booking_commercial_snapshots
      set remaining_gross_minor = 0,
          remaining_commission_minor = 0,
          remaining_supplier_minor = 0,
          remaining_platform_minor = 0,
          updated_at = now()
    where booking_id = new.booking_id;
  end if;
  return new;
end;
$$;

drop function if exists public.shrink_paid_booking_earnings(uuid, numeric);

create or replace function public.shrink_paid_booking_earnings(
  p_booking_id uuid,
  p_remaining numeric,
  p_refund_ref text default null,
  p_payment_intent_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bps integer;
  v_currency text;
  v_remain_minor bigint;
  v_comm_minor bigint;
  v_supp_minor bigint;
  v_before_supp numeric;
  v_before_comm numeric;
  v_run_supp numeric;
  v_run_comm numeric;
  v_supp_delta numeric;
  v_comm_delta numeric;
  v_item_status text;
  v_before_item_minor bigint;
  v_delta bigint;
  v_recovery jsonb;
  v_period_id uuid;
  v_ref text;
  v_supplier uuid;
  v_reason text;
begin
  if p_booking_id is null then
    return jsonb_build_object('ok', false, 'error', 'booking_required');
  end if;
  if p_remaining is null or not (p_remaining >= 0) or not (p_remaining = p_remaining) then
    return jsonb_build_object('ok', false, 'error', 'remaining_invalid');
  end if;

  perform 1 from public.bookings where id = p_booking_id for update;

  v_remain_minor := public.commercial_amount_to_minor(p_remaining);

  select commission_bps, currency, supplier_id
    into v_bps, v_currency, v_supplier
  from public.booking_commercial_snapshots
  where booking_id = p_booking_id;

  if v_bps is null then
    return jsonb_build_object(
      'ok', true,
      'shrunk', false,
      'reason', 'missing_commercial_snapshot',
      'fabricated', false
    );
  end if;

  select commission_minor, supplier_minor
    into v_comm_minor, v_supp_minor
  from public.commercial_split_minor(v_remain_minor, v_bps);

  select amount into v_before_supp
  from public.supplier_ledger_entries
  where kind = 'booking_earnings' and booking_id = p_booking_id;

  select amount into v_before_comm
  from public.supplier_ledger_entries
  where kind = 'platform_commission' and booking_id = p_booking_id;

  if v_before_supp is null then
    return jsonb_build_object('ok', true, 'shrunk', false, 'reason', 'no_earnings');
  end if;

  v_run_supp := public.ledger_booking_supplier_remaining(p_booking_id);
  v_run_comm := public.ledger_booking_commission_remaining(p_booking_id);
  v_supp_delta := round(v_run_supp - public.commercial_minor_to_amount(v_supp_minor), 2);
  v_comm_delta := round(v_run_comm - public.commercial_minor_to_amount(v_comm_minor), 2);

  v_ref := nullif(btrim(coalesce(p_refund_ref, '')), '');
  if v_ref is null then
    v_ref := 'remain:' || v_remain_minor::text;
  end if;

  v_reason := 'Refund adjustment'
    || ' booking=' || p_booking_id::text
    || ' refund=' || v_ref
    || case
         when nullif(btrim(coalesce(p_payment_intent_id, '')), '') is null then ''
         else ' payment=' || btrim(p_payment_intent_id)
       end;

  if v_supp_delta > 0 then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    ) values (
      v_supplier, p_booking_id, 'adjustment', - v_supp_delta,
      upper(trim(coalesce(v_currency, 'EUR'))),
      v_reason || ' supplier',
      p_booking_id::text || ':' || v_ref || ':supplier',
      'traverion_commercial_v1'
    )
    on conflict (kind, source_id) do nothing;
  end if;

  if v_comm_delta > 0 then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    ) values (
      v_supplier, p_booking_id, 'adjustment', - v_comm_delta,
      upper(trim(coalesce(v_currency, 'EUR'))),
      v_reason || ' commission',
      p_booking_id::text || ':' || v_ref || ':commission',
      'traverion_commercial_v1'
    )
    on conflict (kind, source_id) do nothing;
  end if;

  select status, amount_minor, payout_period_id
    into v_item_status, v_before_item_minor, v_period_id
  from public.supplier_earning_items
  where booking_id = p_booking_id;

  update public.booking_commercial_snapshots
    set remaining_gross_minor = v_remain_minor,
        remaining_commission_minor = v_comm_minor,
        remaining_supplier_minor = v_supp_minor,
        remaining_platform_minor = v_comm_minor,
        updated_at = now()
  where booking_id = p_booking_id;

  v_delta := greatest(coalesce(v_before_item_minor, 0) - coalesce(v_supp_minor, 0), 0);

  if v_item_status = 'paid' and v_delta > 0 then
    v_recovery := public.commercial_record_post_payout_recovery(
      p_booking_id,
      v_delta,
      'Partial refund after supplier payout recorded'
    );
    update public.supplier_earning_items
      set amount_minor = v_supp_minor,
          status = case when v_supp_minor = 0 then 'reversed' else 'paid' end,
          updated_at = now()
    where booking_id = p_booking_id;
  elsif v_item_status = 'included' then
    if v_supp_minor = 0 then
      perform public.commercial_unlink_earning_from_unpaid_periods(p_booking_id);
      update public.supplier_earning_items
        set amount_minor = 0, status = 'reversed', payout_period_id = null, updated_at = now()
      where booking_id = p_booking_id;
    else
      update public.supplier_earning_items
        set amount_minor = v_supp_minor, updated_at = now()
      where booking_id = p_booking_id;
      update public.supplier_payout_period_items pi
        set amount_minor = v_supp_minor
      where pi.earning_item_id = (
        select id from public.supplier_earning_items where booking_id = p_booking_id
      );
      if v_period_id is not null then
        update public.supplier_payout_periods p
          set amount_minor = coalesce((
                select sum(i.amount_minor) from public.supplier_payout_period_items i where i.period_id = p.id
              ), 0),
              item_count = coalesce((
                select count(*)::integer from public.supplier_payout_period_items i where i.period_id = p.id
              ), 0),
              updated_at = now()
        where p.id = v_period_id and p.status in ('drafting', 'ready', 'processing');
      end if;
    end if;
  else
    update public.supplier_earning_items
      set amount_minor = v_supp_minor,
          status = case
            when v_supp_minor = 0 then 'reversed'
            when public.booking_blocks_payout_eligibility(p_booking_id) then 'pending'
            else status
          end,
          updated_at = now()
    where booking_id = p_booking_id
      and status not in ('reversed', 'paid');
  end if;

  return jsonb_build_object(
    'ok', true,
    'shrunk', v_supp_delta > 0 or v_comm_delta > 0,
    'appended', true,
    'remaining_gross_minor', v_remain_minor,
    'commission_minor', v_comm_minor,
    'supplier_minor', v_supp_minor,
    'original_supplier', v_before_supp,
    'original_commission', v_before_comm,
    'supplier_delta', v_supp_delta,
    'commission_delta', v_comm_delta,
    'refund_ref', v_ref,
    'recovery', v_recovery,
    'item_status', v_item_status
  );
end;
$$;

revoke all on function public.shrink_paid_booking_earnings(uuid, numeric, text, text) from public;
grant execute on function public.shrink_paid_booking_earnings(uuid, numeric, text, text) to service_role;

comment on function public.shrink_paid_booking_earnings(uuid, numeric, text, text) is
  'Append refund adjustments. Original capture and commission journal amounts stay unchanged. Replay is idempotent on refund reference.';

create or replace function public.reverse_paid_booking_earnings(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_refund_id uuid;
  v_comm_rev_id uuid;
  v_item_status text;
  v_amount_minor bigint;
  v_period_id uuid;
  v_recovery jsonb;
  v_reversal jsonb;
  v_transferred boolean := false;
  v_remain numeric;
begin
  perform 1 from public.bookings where id = p_booking_id for update;

  select status, amount_minor, payout_period_id
    into v_item_status, v_amount_minor, v_period_id
  from public.supplier_earning_items
  where booking_id = p_booking_id;

  v_remain := public.ledger_booking_supplier_remaining(p_booking_id);

  insert into public.supplier_ledger_entries (
    supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
  )
  select
    e.supplier_id, e.booking_id, 'refund', - abs(v_remain), e.currency,
    'Earnings reversal booking=' || p_booking_id::text, e.booking_id::text, 'traverion_commercial_v1'
  from public.supplier_ledger_entries e
  where e.kind = 'booking_earnings' and e.booking_id = p_booking_id
  on conflict (kind, source_id) do nothing
  returning id into v_refund_id;

  -- Commission reversal is posted by the refund trigger from the running remainder.
  select id into v_comm_rev_id
  from public.supplier_ledger_entries
  where kind = 'adjustment'
    and source_id = p_booking_id::text || ':commission_rev';

  v_transferred := coalesce(public.payout_period_has_connect_transfer(v_period_id), false);

  if (v_item_status = 'paid' or v_transferred) and coalesce(v_amount_minor, 0) > 0 then
    v_recovery := public.commercial_record_post_payout_recovery(
      p_booking_id,
      v_amount_minor,
      case
        when v_transferred then 'Refund after Connect transfer — recovery debt + reversal queue'
        else 'Full refund after supplier payout recorded'
      end
    );
    if v_transferred then
      v_reversal := public.queue_connect_transfer_reversal_for_booking(
        p_booking_id,
        v_amount_minor,
        'Refund after Connect transfer'
      );
    end if;
    update public.supplier_earning_items
      set status = 'reversed',
          amount_minor = 0,
          updated_at = now()
    where booking_id = p_booking_id and status <> 'reversed';
  else
    perform public.commercial_unlink_earning_from_unpaid_periods(p_booking_id);
    update public.supplier_earning_items
      set status = 'reversed',
          amount_minor = 0,
          payout_period_id = null,
          updated_at = now()
    where booking_id = p_booking_id and status <> 'reversed';
  end if;

  update public.booking_commercial_snapshots
    set remaining_gross_minor = 0,
        remaining_commission_minor = 0,
        remaining_supplier_minor = 0,
        remaining_platform_minor = 0,
        updated_at = now()
  where booking_id = p_booking_id;

  return jsonb_build_object(
    'ok', true,
    'refund_id', v_refund_id,
    'commission_reversal_id', v_comm_rev_id,
    'recovery', v_recovery,
    'reversal_queue', v_reversal,
    'was_paid', v_item_status = 'paid',
    'was_transferred', v_transferred,
    'remaining_reversed', v_remain
  );
end;
$$;

-- A compensation refund does not cancel the reservation. A confirmed refunded
-- booking still occupies inventory until the booking itself is cancelled.
create or replace function public.booking_occupies_inventory(
  p_status text,
  p_payment_status text,
  p_hold_expires_at timestamptz,
  p_created_at timestamptz
) returns boolean
language sql
stable
as $$
  select case
    when lower(trim(coalesce(p_status, ''))) = 'cancelled' then false
    when lower(trim(coalesce(p_payment_status, 'pending'))) in ('paid', 'complete', 'succeeded', 'refunded') then true
    when lower(trim(coalesce(p_payment_status, 'pending'))) = 'authorized' then
      case
        when p_hold_expires_at is not null then p_hold_expires_at > now()
        else coalesce(p_created_at, now()) > now() - interval '24 hours'
      end
    when lower(trim(coalesce(p_payment_status, 'pending'))) = 'pending' then
      p_hold_expires_at is not null and p_hold_expires_at > now()
    else false
  end;
$$;

comment on function public.booking_occupies_inventory(text, text, timestamptz, timestamptz) is
  'Cancelled bookings release seats. Paid and compensation-refunded confirmed bookings occupy. Pending holds occupy only while live.';

create or replace function public.bookings_protect_refunded_status()
returns trigger
language plpgsql
as $$
DECLARE
  v_role text := coalesce(auth.role(), '');
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF v_role IN ('service_role', '') THEN
    RETURN NEW;
  END IF;
  IF lower(trim(coalesce(OLD.payment_status, ''))) = 'refunded' THEN
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
       OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
       OR NEW.start_time IS DISTINCT FROM OLD.start_time
       OR NEW.pickup_time IS DISTINCT FROM OLD.pickup_time THEN
      RAISE EXCEPTION 'This booking is already refunded.';
    END IF;
    -- Closing the reservation is allowed. A refund does not by itself cancel it.
    IF NEW.status IS DISTINCT FROM OLD.status
       AND lower(trim(coalesce(NEW.status, ''))) <> 'cancelled' THEN
      RAISE EXCEPTION 'This booking is already refunded.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_booking_as_traveler(p_booking_id uuid, p_refund_choice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_jwt_email text := coalesce(public.jwt_verified_email(), '');
  v_booking public.bookings%rowtype;
  v_listing public.listings%rowtype;
  v_supplier uuid;
  v_body text;
  v_choice text := lower(trim(coalesce(p_refund_choice, '')));
  v_pay text;
  v_collected boolean;
  v_tz text;
  v_start_local timestamp;
  v_tour_start timestamptz;
  v_within_free_window boolean;
  v_hm text;
  v_hh int;
  v_mm int;
  v_is_stay boolean;
  v_closed_requests int := 0;
  v_preset text;
  v_policy text;
  v_free_hours int;
  v_hours_raw jsonb;
  v_refund_prep jsonb;
  v_deadline_error text;
  v_rental_decision jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;

  if v_choice not in ('full_refund', 'no_refund') then
    return jsonb_build_object('ok', false, 'error', 'Invalid refund choice.');
  end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if v_booking.id is null then
    return jsonb_build_object('ok', false, 'error', 'This booking is not available.');
  end if;

  if not public.booking_traveler_owns(v_booking.guest_user_id, v_booking.guest_email) then
    return jsonb_build_object('ok', false, 'error', 'Only the traveler on this booking can cancel.');
  end if;

  v_pay := lower(trim(coalesce(v_booking.payment_status, '')));
  -- Compensation refund does not cancel the reservation.

  if v_pay = 'authorized' then
    return jsonb_build_object(
      'ok', false,
      'error', 'Withdraw this stay request to release the payment authorization. Do not cancel while authorized.'
    );
  end if;

  if lower(trim(coalesce(v_booking.status, ''))) = 'cancelled' then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  v_collected := v_pay in ('paid', 'complete', 'succeeded');
  if not v_collected then
    v_choice := 'no_refund';
  end if;

  if v_collected and v_booking.booking_date is not null then
    select * into v_listing from public.listings where id = v_booking.listing_id;

    if public.booking_is_rental(v_booking) then
      v_rental_decision := public.rental_traveler_cancel_decision(v_booking);
      if coalesce((v_rental_decision->>'within_window')::boolean, false) is not true then
        return jsonb_build_object(
          'ok', false,
          'error', coalesce(
            v_rental_decision->>'error',
            'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.'
          ),
          'code', 'deadline_passed',
          'self_cancel_available', false
        );
      end if;
    else

    v_tz := nullif(trim(coalesce(v_booking.purchase_snapshot->>'departureTimezone', '')), '');
    if v_tz is null and v_listing.id is not null then
      v_tz := nullif(trim(coalesce(v_listing.listing_extras->>'departureTimezone', '')), '');
    end if;
    if v_tz is null or v_tz = '' then
      v_tz := 'Europe/Helsinki';
    end if;

    v_is_stay := public.booking_is_stay_night(v_booking);

    if v_is_stay then
      v_hm := nullif(trim(coalesce(v_booking.purchase_snapshot->>'checkInTime', '')), '');
      if v_hm is null then
        v_hm := '16:00';
      end if;
    else
      v_hm := nullif(trim(coalesce(v_booking.purchase_snapshot->>'cancelReferenceStartHm', '')), '');
      if v_hm is null then
        v_hm := nullif(trim(coalesce(v_booking.purchase_snapshot->>'startTimeHm', '')), '');
      end if;
    end if;

    if v_hm is not null then
      begin
        v_hh := split_part(v_hm, ':', 1)::int;
        v_mm := split_part(v_hm, ':', 2)::int;
      exception when others then
        v_hh := case when v_is_stay then 16 else 0 end;
        v_mm := 0;
      end;
      v_start_local := v_booking.booking_date::timestamp + make_interval(hours => v_hh, mins => v_mm);
    else
      v_start_local :=
        (v_booking.booking_date::timestamp + coalesce(v_booking.start_time, time '00:00'));
    end if;

    begin
      v_tour_start := v_start_local at time zone v_tz;
    exception when others then
      v_tz := 'Europe/Helsinki';
      v_tour_start := v_start_local at time zone v_tz;
    end;

    v_preset := nullif(trim(coalesce(v_booking.purchase_snapshot->>'cancellationPreset', '')), '');
    v_hours_raw := v_booking.purchase_snapshot->'freeCancelHours';
    v_policy := lower(trim(coalesce(v_booking.purchase_snapshot->>'cancellationPolicy', '')));
    v_free_hours := null;

    if v_preset = 'non_refundable' then
      v_free_hours := null;
    elsif v_preset = 'free_24h' then
      v_free_hours := 24;
    elsif v_preset = 'free_48h' then
      v_free_hours := 48;
    elsif v_preset = 'free_7d' then
      v_free_hours := 168;
    elsif v_booking.purchase_snapshot ? 'freeCancelHours' then
      if jsonb_typeof(v_hours_raw) = 'null' then
        v_free_hours := null;
      else
        begin
          v_free_hours := (v_booking.purchase_snapshot->>'freeCancelHours')::int;
          if v_free_hours is not null and v_free_hours <= 0 then
            v_free_hours := null;
          end if;
        exception when others then
          v_free_hours := 24;
        end;
      end if;
    elsif v_policy <> '' then
      if (
        v_policy like '%non-refundable%'
        or v_policy like '%non refundable%'
      ) and v_policy not like '%up to 24%'
        and v_policy not like '%up to 48%'
        and v_policy not like '%up to 7%'
      then
        v_free_hours := null;
      elsif v_policy like '%7 days%' or v_policy like '%168 hour%' or v_policy like '%up to 7 day%' then
        v_free_hours := 168;
      elsif v_policy like '%48 hour%' or v_policy like '%up to 48%' then
        v_free_hours := 48;
      else
        v_free_hours := 24;
      end if;
    else
      v_free_hours := 24;
    end if;

    if v_free_hours is null then
      v_within_free_window := false;
      v_deadline_error :=
        'This booking is non-refundable for guest-initiated cancellations. Contact the operator from Messages to discuss your booking.';
    else
      v_within_free_window := v_tour_start - now() > make_interval(hours => v_free_hours);
      v_deadline_error :=
        'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.';
    end if;

    if not v_within_free_window then
      return jsonb_build_object(
        'ok', false,
        'error', v_deadline_error,
        'code', 'deadline_passed',
        'self_cancel_available', false
      );
    end if;
    end if;
  elsif v_collected and v_booking.booking_date is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'The free-cancellation deadline has passed. Contact the operator from Messages to discuss your booking.',
      'code', 'deadline_passed',
      'self_cancel_available', false
    );
  end if;

  perform set_config('app.bypass_booking_cancellation_guard', 'true', true);

  update public.bookings
    set
      status = 'cancelled',
      cancelled_at = now(),
      refund_choice = v_choice,
      cancellation_origin = 'traveler',
      cancellation_resolution = case
        when not v_collected then null
        when v_choice = 'full_refund' then 'full_refund'
        else null
      end
    where id = v_booking.id
      and lower(trim(coalesce(status, ''))) <> 'cancelled';

  if not found then
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  update public.cancellation_requests
    set
      status = 'resolved',
      responded_at = now(),
      responded_by = v_uid
    where booking_id = v_booking.id
      and status = 'requested';
  get diagnostics v_closed_requests = row_count;

  select l.supplier_id into v_supplier
  from public.listings l
  where l.id = v_booking.listing_id;

  if v_supplier is not null and v_collected and v_choice = 'full_refund' then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    )
    select
      e.supplier_id,
      e.booking_id,
      'refund',
      - abs(e.amount),
      e.currency,
      'Cancelled booking earnings reversal',
      e.booking_id::text,
      'traverion_traveler_self_cancel_v1'
    from public.supplier_ledger_entries e
    where e.kind = 'booking_earnings'
      and e.booking_id = v_booking.id
    on conflict (kind, source_id) do nothing;
  end if;

  v_is_stay := public.booking_is_stay_night(v_booking);
  v_refund_prep := null;
  if v_collected and v_choice = 'full_refund' then
    v_refund_prep := public.ensure_booking_cancel_refund_instruction(
      v_booking.id,
      'traveler_self_cancel_full_refund',
      v_uid
    );
  end if;

  if v_pay = 'refunded' then
    v_body :=
      'Traveler cancelled this booking. The payment was already refunded.';
  elsif not v_collected then
    v_body :=
      'Traveler cancelled an unpaid checkout. No payment was collected.';
  elsif v_choice = 'full_refund' and coalesce((v_refund_prep->>'ok')::boolean, false)
    and coalesce(v_refund_prep->>'skipped', 'false') <> 'true' then
    v_body :=
      'Traveler cancelled this booking. A refund has been queued with Stripe. Status updates when Stripe confirms the refund.';
  elsif v_choice = 'full_refund' then
    v_body :=
      'Traveler cancelled this booking. Status: Refund due until Stripe records a refund.';
  else
    v_body :=
      'Traveler cancelled this booking. No refund applies for this traveler-initiated cancellation.';
  end if;

  if v_closed_requests > 0 then
    v_body := v_body || ' The host cancellation request is closed because the traveler cancelled the booking.';
  end if;

  insert into public.booking_messages (booking_id, sender_role, sender_user_id, body)
  values (v_booking.id, 'system', v_uid, v_body);

  return jsonb_build_object(
    'ok', true,
    'refund_choice', v_choice,
    'unpaid_checkout', (not v_collected) and v_pay <> 'refunded',
    'closed_host_cancel_requests', v_closed_requests,
    'auto_refund_queued', coalesce((v_refund_prep->>'ok')::boolean, false)
      and coalesce(v_refund_prep->>'skipped', 'false') <> 'true',
    'refund_instruction_id', v_refund_prep->>'id'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_supplier_cancellation(p_booking_id uuid, p_reason_code text, p_reason_text text, p_evidence_note text DEFAULT NULL::text, p_policy_snapshot jsonb DEFAULT '{}'::jsonb, p_applied_fee numeric DEFAULT 0, p_fee_currency text DEFAULT 'EUR'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_supplier uuid;
  v_listing_id uuid;
  v_status text;
  v_pay text;
  v_booking_currency text;
  v_code text := upper(trim(coalesce(p_reason_code, '')));
  v_text text := left(trim(coalesce(p_reason_text, '')), 2000);
  v_evidence text := left(trim(coalesce(p_evidence_note, '')), 2000);
  v_id uuid;
  v_allowed text[] := array[
    'FORCE_MAJEURE',
    'UNSAFE_WEATHER',
    'GOVERNMENT_RESTRICTION',
    'SUPPLIER_STAFF_UNAVAILABLE',
    'VEHICLE_OR_EQUIPMENT_FAILURE',
    'OVERBOOKING',
    'MINIMUM_PARTICIPATION_NOT_MET',
    'OPERATIONAL_ERROR',
    'TRAVELER_REQUESTED_DIRECTLY',
    'OTHER'
  ];
  v_fm boolean;
  v_fee numeric := coalesce(p_applied_fee, 0);
  v_booking public.bookings%rowtype;
  v_refund_prep jsonb;
  v_ledger_id uuid;
  v_body text;
  v_resolution text;
  v_official_start timestamptz;
  v_before_start boolean;
  v_is_stay boolean;
  v_needs_choice boolean;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to continue.');
  end if;
  if v_code <> all (v_allowed) then
    return jsonb_build_object('ok', false, 'error', 'Choose a cancellation reason.');
  end if;
  if char_length(v_text) < 12 then
    return jsonb_build_object('ok', false, 'error', 'Explain what happened (at least a short sentence).');
  end if;

  v_fm := v_code in ('FORCE_MAJEURE', 'UNSAFE_WEATHER', 'GOVERNMENT_RESTRICTION');
  if v_fm and char_length(v_text) < 24 then
    return jsonb_build_object('ok', false, 'error', 'Force majeure needs a clear explanation of why the trip cannot run.');
  end if;

  if v_fm then
    v_fee := 0;
  else
    v_fee := 20;
  end if;

  select l.supplier_id, b.listing_id, b.status, lower(trim(coalesce(b.payment_status, ''))),
    upper(trim(coalesce(b.currency, 'EUR')))
    into v_supplier, v_listing_id, v_status, v_pay, v_booking_currency
  from public.bookings b
  join public.listings l on l.id = b.listing_id
  where b.id = p_booking_id;

  if v_listing_id is null or not public.is_listing_supplier_bookings_editor(v_listing_id) then
    return jsonb_build_object('ok', false, 'error', 'You can only cancel bookings for your own listings.');
  end if;
  -- Compensation refund leaves the reservation open until cancelled.
  if lower(trim(coalesce(v_status, ''))) = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'This booking is already cancelled.');
  end if;
  if v_pay not in ('paid', 'complete', 'succeeded', 'refunded') then
    return jsonb_build_object('ok', false, 'error', 'Only paid bookings can go through this cancellation.');
  end if;

  update public.cancellation_requests
    set status = 'resolved', responded_at = now(), responded_by = v_uid
    where booking_id = p_booking_id and status = 'requested';

  insert into public.cancellation_requests (
    booking_id,
    requested_by,
    requester_user_id,
    reason_code,
    reason_text,
    evidence_note,
    status,
    policy_snapshot,
    applied_fee,
    fee_currency,
    traveler_refund_expectation,
    expires_at,
    responded_at,
    responded_by
  ) values (
    p_booking_id,
    'supplier',
    v_uid,
    v_code,
    v_text,
    nullif(v_evidence, ''),
    'accepted',
    coalesce(p_policy_snapshot, '{}'::jsonb) || jsonb_build_object(
      'server_applied_fee', v_fee,
      'server_force_majeure', v_fm,
      'auto_accept_hours', null,
      'immediate_supplier_cancel', true,
      'client_requested_fee_currency', p_fee_currency
    ),
    v_fee,
    v_booking_currency,
    'full_refund',
    null,
    now(),
    v_uid
  )
  returning id into v_id;

  perform set_config('app.bypass_booking_cancellation_guard', 'true', true);

  select * into v_booking from public.bookings where id = p_booking_id;
  v_is_stay := public.booking_is_stay_night(v_booking);
  v_official_start := public.booking_official_start_at(v_booking);
  -- Strict: before start. Exact start instant and after → auto refund.
  v_before_start := v_official_start is not null and v_official_start > now();
  -- Phase 3: only Tours get pending_customer_choice. Stays always full refund.
  v_needs_choice := (not v_is_stay) and v_before_start;
  v_resolution := case when v_needs_choice then 'pending_customer_choice' else 'full_refund' end;

  update public.bookings
    set
      status = 'cancelled',
      cancelled_at = now(),
      cancellation_reason = v_code,
      refund_choice = 'full_refund',
      cancellation_origin = 'supplier',
      cancellation_resolution = v_resolution
    where id = p_booking_id
      and lower(trim(coalesce(status, ''))) <> 'cancelled';

  if v_pay = 'refunded' then
    v_fee := 0;
  end if;

  if v_fee > 0 and v_supplier is not null then
    insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    ) values (
      v_supplier,
      p_booking_id,
      'cancellation_penalty',
      - abs(v_fee),
      v_booking_currency,
      'Supplier cancellation fee',
      v_id::text,
      coalesce(p_policy_snapshot ->> 'policy_id', 'traverion_supplier_cancel_v1')
    )
    on conflict (kind, source_id) do nothing
    returning id into v_ledger_id;
  end if;

  if v_pay <> 'refunded' then
  insert into public.supplier_ledger_entries (
      supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
    )
    select
      e.supplier_id,
      e.booking_id,
      'refund',
      - abs(e.amount),
      e.currency,
      'Cancelled booking earnings reversal',
      e.booking_id::text,
      coalesce(p_policy_snapshot ->> 'policy_id', 'traverion_supplier_ledger_v1')
    from public.supplier_ledger_entries e
    where e.kind = 'booking_earnings'
      and e.booking_id = p_booking_id
    on conflict (kind, source_id) do nothing;
  end if;

  v_refund_prep := null;
  if v_pay <> 'refunded' and not v_needs_choice then
    v_refund_prep := public.ensure_booking_cancel_refund_instruction(
      p_booking_id,
      case
        when v_is_stay then 'supplier_cancel_stay_full_refund'
        else 'supplier_cancel_after_start_full_refund'
      end,
      v_uid
    );
  end if;

  if v_needs_choice then
    v_body :=
      'Operator cancelled this booking before the scheduled start. Choose a full refund or another available departure in Trips before the original start time. If you do not choose, a full refund begins automatically at that deadline.';
  elsif coalesce((v_refund_prep->>'ok')::boolean, false)
    and coalesce(v_refund_prep->>'skipped', 'false') <> 'true' then
    v_body :=
      'Operator cancelled this booking. A full refund has been queued with Stripe. Status updates when Stripe confirms the refund.';
  else
    v_body :=
      'Operator cancelled this booking. A full refund is due. Status: Refund due until Stripe records a refund.';
  end if;

  insert into public.booking_messages (booking_id, sender_role, sender_user_id, body)
  values (p_booking_id, 'system', v_uid, v_body);

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'applied_fee', v_fee,
    'fee_currency', v_booking_currency,
    'immediate', true,
    'refund_choice', 'full_refund',
    'cancellation_resolution', v_resolution,
    'before_official_start', v_before_start,
    'is_stay', v_is_stay,
    'needs_customer_choice', v_needs_choice,
    'auto_refund_queued', coalesce((v_refund_prep->>'ok')::boolean, false)
      and coalesce(v_refund_prep->>'skipped', 'false') <> 'true',
    'refund_instruction_id', v_refund_prep->>'id',
    'ledger_id', v_ledger_id
  );
end;
$function$;


