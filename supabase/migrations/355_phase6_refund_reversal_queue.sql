-- Phase 6 follow-up: refunds after a Connect transfer must keep the payable
-- allocation, record recovery debt, and queue a Stripe reversal.
-- A refund ledger trigger previously treated transferred-but-not-yet-bank-paid
-- earnings as unpaid, cleared payout_period_id, and caused reversal queueing
-- to skip. Live money stays gated.

create or replace function public.booking_has_connect_transfer(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.supplier_earning_items e
    where e.booking_id = p_booking_id
      and public.payout_period_has_connect_transfer(e.payout_period_id)
  )
  or exists (
    select 1
    from public.supplier_payout_period_items pi
    where pi.booking_id = p_booking_id
      and public.payout_period_has_connect_transfer(pi.period_id)
  )
  or exists (
    select 1
    from public.supplier_transfer_allocations a
    join public.supplier_transfer_attempts t on t.id = a.transfer_attempt_id
    where a.booking_id = p_booking_id
      and t.status in ('transfer_completed', 'reversed', 'transfer_pending')
      and t.stripe_transfer_id is not null
  );
$$;

revoke all on function public.booking_has_connect_transfer(uuid) from public;
revoke all on function public.booking_has_connect_transfer(uuid) from anon, authenticated;
grant execute on function public.booking_has_connect_transfer(uuid) to service_role;

create or replace function public.queue_connect_transfer_reversal_for_booking(
  p_booking_id uuid,
  p_amount_minor bigint default null,
  p_reason text default 'Post-transfer refund recovery'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.supplier_earning_items;
  v_period_id uuid;
  v_attempt public.supplier_transfer_attempts;
  v_requested bigint;
  v_already bigint;
  v_cap bigint;
  v_amount bigint;
  v_id uuid;
  v_key text;
begin
  select * into v_item
  from public.supplier_earning_items
  where booking_id = p_booking_id;

  if v_item.id is null then
    return jsonb_build_object('ok', false, 'error', 'earning_item_not_found');
  end if;

  v_period_id := v_item.payout_period_id;
  if v_period_id is null then
    select pi.period_id into v_period_id
    from public.supplier_payout_period_items pi
    where pi.booking_id = p_booking_id
    order by pi.created_at desc
    limit 1;
  end if;
  if v_period_id is null then
    select t.payout_period_id into v_period_id
    from public.supplier_transfer_allocations a
    join public.supplier_transfer_attempts t on t.id = a.transfer_attempt_id
    where a.booking_id = p_booking_id
      and t.stripe_transfer_id is not null
    order by t.created_at desc
    limit 1;
  end if;

  select a.* into v_attempt
  from public.supplier_transfer_attempts a
  where a.payout_period_id = v_period_id
    and a.status in ('transfer_completed', 'reversed')
    and a.stripe_transfer_id is not null
  order by a.transferred_at desc nulls last, a.created_at desc
  limit 1;

  if v_attempt.id is null then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_completed_transfer');
  end if;

  v_requested := coalesce(
    nullif(p_amount_minor, 0),
    nullif(v_item.amount_minor, 0),
    (
      select pi.amount_minor
      from public.supplier_payout_period_items pi
      where pi.earning_item_id = v_item.id
      limit 1
    ),
    0
  );

  if v_requested <= 0 then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'zero_amount');
  end if;

  select coalesce(sum(r.amount_minor), 0) into v_already
  from public.supplier_transfer_reversal_attempts r
  where r.transfer_attempt_id = v_attempt.id
    and r.status in ('queued', 'pending', 'succeeded');

  v_cap := greatest(v_attempt.amount_minor - v_already, 0);
  v_amount := least(v_requested, v_cap);

  if v_amount <= 0 then
    return jsonb_build_object(
      'ok', true,
      'skipped', true,
      'reason', 'reversal_cap_exhausted',
      'transfer_attempt_id', v_attempt.id,
      'already_queued_or_done_minor', v_already
    );
  end if;

  v_key := 'booking:' || p_booking_id::text
        || ':attempt:' || v_attempt.id::text
        || ':amt:' || v_amount::text;

  insert into public.supplier_transfer_reversal_attempts (
    transfer_attempt_id, payout_period_id, supplier_id, booking_id, earning_item_id,
    amount_minor, status, idempotency_key, reason
  ) values (
    v_attempt.id, v_attempt.payout_period_id, v_attempt.supplier_id, p_booking_id, v_item.id,
    v_amount, 'queued', v_key, coalesce(nullif(btrim(p_reason), ''), 'Post-transfer refund recovery')
  )
  on conflict (idempotency_key) do update
    set updated_at = now()
  returning id into v_id;

  insert into public.financial_audit_log (
    action, booking_id, supplier_id, amount_minor, currency, reason, provider_ref, after_state
  ) values (
    'queue_connect_transfer_reversal',
    p_booking_id,
    v_attempt.supplier_id,
    v_amount,
    v_attempt.currency,
    'Queued Stripe Connect transfer reversal (not recovered until Stripe confirms)',
    v_attempt.stripe_transfer_id,
    jsonb_build_object(
      'reversal_attempt_id', v_id,
      'transfer_attempt_id', v_attempt.id,
      'idempotency_key', v_key
    )
  );

  return jsonb_build_object(
    'ok', true,
    'reversal_attempt_id', v_id,
    'transfer_attempt_id', v_attempt.id,
    'amount_minor', v_amount,
    'idempotency_key', v_key,
    'recovered', false
  );
end;
$$;

revoke all on function public.queue_connect_transfer_reversal_for_booking(uuid, bigint, text) from public;
revoke all on function public.queue_connect_transfer_reversal_for_booking(uuid, bigint, text) from anon, authenticated;
grant execute on function public.queue_connect_transfer_reversal_for_booking(uuid, bigint, text) to service_role;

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
  v_transferred boolean := false;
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

    v_transferred := coalesce(public.booking_has_connect_transfer(new.booking_id), false);

    if (v_item_status = 'paid' or v_transferred) and coalesce(v_amount_minor, 0) > 0 then
      perform public.commercial_record_post_payout_recovery(
        new.booking_id,
        v_amount_minor,
        case
          when v_transferred then 'Refund after Connect transfer — recovery debt + reversal queue'
          else 'Cancel/refund after supplier payout recorded'
        end
      );
      if v_transferred then
        perform public.queue_connect_transfer_reversal_for_booking(
          new.booking_id,
          v_amount_minor,
          'Refund after Connect transfer'
        );
      end if;
      update public.supplier_earning_items
        set status = 'reversed', amount_minor = 0, updated_at = now()
      where booking_id = new.booking_id and status <> 'reversed';
    else
      perform public.commercial_unlink_earning_from_unpaid_periods(new.booking_id);
      update public.supplier_earning_items
        set status = 'reversed', amount_minor = 0, payout_period_id = null, updated_at = now()
      where booking_id = new.booking_id
        and status <> 'reversed'
        and not public.booking_has_connect_transfer(new.booking_id);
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
  v_queue_amount bigint;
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

  v_transferred := coalesce(public.booking_has_connect_transfer(p_booking_id), false)
    or coalesce(public.payout_period_has_connect_transfer(v_period_id), false);

  v_queue_amount := coalesce(
    nullif(v_amount_minor, 0),
    (
      select pi.amount_minor
      from public.supplier_payout_period_items pi
      where pi.booking_id = p_booking_id
      limit 1
    ),
    0
  );

  if (v_item_status = 'paid' or v_transferred) and v_queue_amount > 0 then
    v_recovery := public.commercial_record_post_payout_recovery(
      p_booking_id,
      v_queue_amount,
      case
        when v_transferred then 'Refund after Connect transfer — recovery debt + reversal queue'
        else 'Full refund after supplier payout recorded'
      end
    );
    if v_transferred then
      v_reversal := public.queue_connect_transfer_reversal_for_booking(
        p_booking_id,
        v_queue_amount,
        'Refund after Connect transfer'
      );
    end if;
    update public.supplier_earning_items
      set status = 'reversed',
          amount_minor = 0,
          updated_at = now()
    where booking_id = p_booking_id and status <> 'reversed';
  elsif v_transferred then
    v_reversal := public.queue_connect_transfer_reversal_for_booking(
      p_booking_id,
      null,
      'Refund after Connect transfer'
    );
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

revoke all on function public.reverse_paid_booking_earnings(uuid) from public;
revoke all on function public.reverse_paid_booking_earnings(uuid) from anon, authenticated;
grant execute on function public.reverse_paid_booking_earnings(uuid) to service_role;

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
  v_reversal jsonb;
  v_period_id uuid;
  v_ref text;
  v_supplier uuid;
  v_reason text;
  v_transferred boolean := false;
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
  v_transferred := coalesce(public.booking_has_connect_transfer(p_booking_id), false);

  if (v_item_status = 'paid' or v_transferred) and v_delta > 0 then
    v_recovery := public.commercial_record_post_payout_recovery(
      p_booking_id,
      v_delta,
      case
        when v_transferred then 'Partial refund after Connect transfer'
        else 'Partial refund after supplier payout recorded'
      end
    );
    if v_transferred then
      v_reversal := public.queue_connect_transfer_reversal_for_booking(
        p_booking_id,
        v_delta,
        'Partial refund after Connect transfer'
      );
    end if;
    update public.supplier_earning_items
      set amount_minor = v_supp_minor,
          status = case when v_supp_minor = 0 then 'reversed' else v_item_status end,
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
        where p.id = v_period_id and p.status in ('drafting', 'ready', 'approved', 'processing');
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
    'reversal_queue', v_reversal,
    'item_status', v_item_status,
    'was_transferred', v_transferred
  );
end;
$$;

revoke all on function public.shrink_paid_booking_earnings(uuid, numeric, text, text) from public;
grant execute on function public.shrink_paid_booking_earnings(uuid, numeric, text, text) to service_role;
