-- Zero-value settlements are finalized without a bank movement.
-- Manual preparation can target one supplier. The scheduler still calls the global path.
-- Does not change commercial runtime gates.

alter table public.supplier_payout_periods
  drop constraint if exists supplier_payout_periods_status_check;

alter table public.supplier_payout_periods
  add constraint supplier_payout_periods_status_check
  check (status in ('drafting', 'ready', 'processing', 'paid', 'failed', 'cancelled', 'settled_zero'));

drop function if exists public.prepare_due_supplier_payouts(timestamptz);

create or replace function public.prepare_due_supplier_payouts(
  p_now timestamp with time zone default now(),
  p_supplier_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_day integer := extract(day from (v_now at time zone 'UTC'))::integer;
  v_date date := (v_now at time zone 'UTC')::date;
  r record;
  v_terms public.supplier_commercial_terms;
  v_period_id uuid;
  v_existing public.supplier_payout_periods;
  v_amount bigint;
  v_count integer;
  v_created integer := 0;
  v_items integer := 0;
  v_skipped_gate integer := 0;
  v_skipped_threshold integer := 0;
  v_skipped_empty integer := 0;
  v_cancelled_empty integer := 0;
  v_settled_zero integer := 0;
  v_period_key text;
  v_period_start date;
  v_debt bigint;
  v_net bigint;
  v_applied_debt bigint;
  v_threshold_minor bigint;
  v_candidate_gross bigint;
  v_candidate_count integer;
  v_period_was_new boolean;
begin
  if p_supplier_id is not null
     and not exists (select 1 from public.supplier_profiles where id = p_supplier_id) then
    return jsonb_build_object(
      'ok', false,
      'error', 'supplier_not_found',
      'supplier_id', p_supplier_id,
      'stripe_transfer', false
    );
  end if;

  perform pg_advisory_xact_lock(hashtext('prepare_due_supplier_payouts'));
  perform public.refresh_supplier_earning_eligibility(v_now);

  update public.supplier_payout_periods p
    set status = 'cancelled',
        note = coalesce(note || E'\n', '') || 'P4: cancelled empty READY period',
        updated_at = now()
  where p.status = 'ready'
    and coalesce(p.item_count, 0) = 0
    and coalesce(p.amount_minor, 0) = 0
    and coalesce(p.connect_lifecycle, 'internal_only') = 'internal_only'
    and not public.payout_period_has_connect_transfer(p.id)
    and (p_supplier_id is null or p.supplier_id = p_supplier_id);
  get diagnostics v_cancelled_empty = row_count;

  for r in
    select distinct e.supplier_id, e.currency
    from public.supplier_earning_items e
    where e.status = 'eligible'
      and e.amount_minor > 0
      and public.booking_payout_include_allowed(e.booking_id)
      and not public.booking_requires_earning_reversal(e.booking_id)
      and (p_supplier_id is null or e.supplier_id = p_supplier_id)
  loop
    v_terms := public.supplier_active_commercial_terms(r.supplier_id, v_now);
    if v_terms.id is null then
      continue;
    end if;

    if v_terms.payout_cadence = 'monthly' and v_day <> 1 then
      continue;
    end if;
    if v_terms.payout_cadence = 'semimonthly' and v_day not in (1, 15) then
      continue;
    end if;

    if exists (
      select 1 from public.booking_financial_holds h
      where h.supplier_id = r.supplier_id
        and h.active
        and h.reason_code in ('fraud_review', 'verification', 'manual_review')
    ) then
      continue;
    end if;

    v_period_key := to_char(v_date, 'YYYY-MM-DD');
    if v_terms.payout_cadence = 'monthly' then
      v_period_start := (date_trunc('month', v_date) - interval '1 month')::date;
    elsif v_day = 1 then
      v_period_start := (date_trunc('month', v_date) - interval '1 month' + interval '14 days')::date;
    else
      v_period_start := date_trunc('month', v_date)::date;
    end if;

    v_threshold_minor := coalesce(public.supplier_payout_threshold_minor(r.supplier_id), 0);

    select coalesce(sum(e.amount_minor), 0), count(*)::integer
      into v_candidate_gross, v_candidate_count
    from public.supplier_earning_items e
    where e.supplier_id = r.supplier_id
      and e.currency = r.currency
      and e.status = 'eligible'
      and e.amount_minor > 0
      and e.payout_period_id is null
      and e.eligible_at is not null
      and e.eligible_at::date <= v_date
      and e.service_completed_at is not null
      and e.service_completed_at::date <= v_date
      and public.booking_payout_include_allowed(e.booking_id)
      and not public.booking_requires_earning_reversal(e.booking_id);

    select * into v_existing
    from public.supplier_payout_periods
    where supplier_id = r.supplier_id
      and currency = r.currency
      and period_key = v_period_key;

    if coalesce(v_candidate_count, 0) = 0 then
      if v_existing.id is not null
         and v_existing.status = 'ready'
         and coalesce(v_existing.item_count, 0) = 0
         and not public.payout_period_has_connect_transfer(v_existing.id) then
        update public.supplier_payout_periods
          set status = 'cancelled',
              note = coalesce(note || E'\n', '') || 'P4: cancelled empty READY (no candidates)',
              updated_at = now()
        where id = v_existing.id;
        v_cancelled_empty := v_cancelled_empty + 1;
      end if;
      v_skipped_empty := v_skipped_empty + 1;
      continue;
    end if;

    v_debt := public.supplier_outstanding_recovery_minor(r.supplier_id, r.currency);
    v_net := greatest(v_candidate_gross - least(v_debt, v_candidate_gross), 0);

    -- A positive net below the threshold waits. A zero net is finalized
    -- because it moves no money and must consume the recovery debt.
    if (v_existing.id is null or coalesce(v_existing.item_count, 0) = 0)
       and v_threshold_minor > 0
       and v_net > 0
       and v_net < v_threshold_minor then
      v_skipped_threshold := v_skipped_threshold + 1;
      continue;
    end if;

    v_period_was_new := (v_existing.id is null);

    insert into public.supplier_payout_periods (
      supplier_id, currency, cadence, period_key, period_start, period_end,
      scheduled_for, status, amount_minor, item_count,
      threshold_snapshot_minor, threshold_enforced
    ) values (
      r.supplier_id, r.currency, v_terms.payout_cadence, v_period_key,
      v_period_start, v_date, v_date, 'ready', 0, 0,
      case when v_period_was_new then v_threshold_minor else 0 end,
      case when v_period_was_new then (v_threshold_minor > 0) else false end
    )
    on conflict (supplier_id, currency, period_key) do update
      set updated_at = now(),
          status = case
            when public.supplier_payout_periods.status = 'cancelled'
              and coalesce(public.supplier_payout_periods.item_count, 0) = 0
              and not public.payout_period_has_connect_transfer(public.supplier_payout_periods.id)
            then 'ready'
            else public.supplier_payout_periods.status
          end,
          threshold_snapshot_minor = public.supplier_payout_periods.threshold_snapshot_minor,
          threshold_enforced = public.supplier_payout_periods.threshold_enforced
    returning id into v_period_id;

    update public.supplier_payout_periods
      set threshold_snapshot_minor = v_threshold_minor,
          threshold_enforced = (v_threshold_minor > 0)
    where id = v_period_id
      and coalesce(item_count, 0) = 0
      and coalesce(threshold_snapshot_minor, 0) = 0
      and status = 'ready';

    with candidates as (
      select e.id
      from public.supplier_earning_items e
      where e.supplier_id = r.supplier_id
        and e.currency = r.currency
        and e.status = 'eligible'
        and e.amount_minor > 0
        and e.payout_period_id is null
        and e.eligible_at is not null
        and e.eligible_at::date <= v_date
        and e.service_completed_at is not null
        and e.service_completed_at::date <= v_date
        and public.booking_payout_include_allowed(e.booking_id)
        and not public.booking_requires_earning_reversal(e.booking_id)
      for update skip locked
    ),
    moved as (
      update public.supplier_earning_items e
        set status = 'included',
            payout_period_id = v_period_id,
            updated_at = now()
      where e.id in (select id from candidates)
      returning e.id, e.booking_id, e.amount_minor
    )
    insert into public.supplier_payout_period_items (period_id, earning_item_id, booking_id, amount_minor)
    select v_period_id, m.id, m.booking_id, m.amount_minor
    from moved m
    on conflict (earning_item_id) do nothing;

    select count(*)::int into v_skipped_gate
    from public.supplier_earning_items e
    where e.supplier_id = r.supplier_id
      and e.currency = r.currency
      and e.status = 'eligible'
      and not public.booking_payout_include_allowed(e.booking_id);

    select coalesce(sum(amount_minor), 0), count(*)::integer
      into v_amount, v_count
    from public.supplier_payout_period_items
    where period_id = v_period_id;

    if coalesce(v_count, 0) = 0 then
      update public.supplier_payout_periods
        set status = 'cancelled',
            amount_minor = 0,
            item_count = 0,
            note = coalesce(note || E'\n', '') || 'P4: cancelled empty READY after allocate',
            updated_at = now()
      where id = v_period_id
        and status = 'ready'
        and not public.payout_period_has_connect_transfer(v_period_id);
      v_skipped_empty := v_skipped_empty + 1;
      continue;
    end if;

    v_debt := public.supplier_outstanding_recovery_minor(r.supplier_id, r.currency);
    v_applied_debt := least(v_debt, v_amount);
    v_net := greatest(v_amount - v_applied_debt, 0);

    if v_net = 0 then
      update public.supplier_payout_periods
        set status = 'settled_zero',
            amount_minor = 0,
            item_count = v_count,
            paid_at = v_now,
            paid_via = 'recovery_offset',
            updated_at = now(),
            note = coalesce(note || E'\n', '') ||
              'Zero settlement: recovery offset ' || v_applied_debt::text ||
              ' minor equals period gross ' || v_amount::text ||
              '. No money movement.'
      where id = v_period_id
        and status in ('ready', 'drafting');
      v_settled_zero := v_settled_zero + 1;
    else
      update public.supplier_payout_periods
        set amount_minor = v_net,
            item_count = v_count,
            updated_at = now(),
            note = case
              when v_applied_debt > 0 then
                coalesce(note || E'\n', '') ||
                'Phase 5: applied recovery debt ' || v_applied_debt::text ||
                ' minor against period gross ' || v_amount::text ||
                ' → net ' || v_net::text
              else note
            end
      where id = v_period_id;
    end if;

    v_items := v_items + v_count;
    v_created := v_created + 1;

    if v_applied_debt > 0 then
      insert into public.supplier_ledger_entries (
        supplier_id, booking_id, kind, amount, currency, reason, source_id, policy_id
      ) values (
        r.supplier_id,
        null,
        'supplier_recovery',
        public.commercial_minor_to_amount(v_applied_debt),
        r.currency,
        'Recovery debt applied to payout period (reduces net payable; never negative payout)',
        'payout-debt-apply:' || v_period_id::text,
        'traverion_phase5_debt_v1'
      )
      on conflict (kind, source_id) do nothing;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'supplier_id', p_supplier_id,
    'scoped', p_supplier_id is not null,
    'periods_touched', v_created,
    'items_included', v_items,
    'settled_zero_periods', v_settled_zero,
    'eligible_skipped_unready_gate', coalesce(v_skipped_gate, 0),
    'skipped_below_threshold', v_skipped_threshold,
    'skipped_empty', v_skipped_empty,
    'cancelled_empty_ready', v_cancelled_empty,
    'stripe_transfer', false,
    'money_movement', false,
    'note', 'Supplier scope optional. Zero nets are settled without a transfer.'
  );
end;
$function$;

revoke all on function public.prepare_due_supplier_payouts(timestamptz, uuid) from public;
revoke all on function public.prepare_due_supplier_payouts(timestamptz, uuid) from anon, authenticated;
grant execute on function public.prepare_due_supplier_payouts(timestamptz, uuid) to service_role;

comment on function public.prepare_due_supplier_payouts(timestamptz, uuid) is
  'Prepares READY periods. Null supplier prepares everyone (scheduler). A supplier id prepares only that supplier. A zero net becomes settled_zero and never a transfer.';

create or replace function public.mark_payout_period_bank_paid(
  p_period_id uuid,
  p_payment_reference text,
  p_paid_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.supplier_payout_periods;
  v_ref text := nullif(btrim(coalesce(p_payment_reference, '')), '');
  v_earn_id uuid;
begin
  if v_ref is null then
    return jsonb_build_object('ok', false, 'error', 'payment_reference_required');
  end if;

  select * into v_period from public.supplier_payout_periods where id = p_period_id for update;
  if v_period.id is null then
    return jsonb_build_object('ok', false, 'error', 'period_not_found');
  end if;

  if v_period.status = 'settled_zero' then
    return jsonb_build_object(
      'ok', false,
      'error', 'zero_settlement_no_money',
      'money_movement', false
    );
  end if;

  if v_period.status = 'paid' and v_period.paid_at is not null then
    update public.supplier_earning_items
      set status = 'paid', updated_at = now()
    where payout_period_id = p_period_id and status = 'included';
    return jsonb_build_object('ok', true, 'already', true);
  end if;

  if not exists (
    select 1 from public.supplier_earnings se
    where se.supplier_id = v_period.supplier_id
      and se.period_start is not distinct from v_period.period_start
      and se.period_end is not distinct from v_period.period_end
      and se.currency = v_period.currency
      and se.status = 'paid'
      and se.note like 'Connect bank payout%'
  ) then
    insert into public.supplier_earnings (
      supplier_id, period_start, period_end, amount, currency, status, note, recorded_by
    ) values (
      v_period.supplier_id,
      v_period.period_start,
      v_period.period_end,
      public.commercial_minor_to_amount(v_period.amount_minor),
      v_period.currency,
      'paid',
      'Connect bank payout ' || left(v_ref, 120),
      null
    )
    returning id into v_earn_id;
  end if;

  update public.supplier_earning_items
    set status = 'paid', updated_at = now()
  where payout_period_id = p_period_id and status = 'included';

  update public.supplier_payout_periods
    set status = 'paid',
        paid_at = coalesce(p_paid_at, now()),
        paid_via = 'stripe_connect_payout',
        connect_lifecycle = 'bank_payout_paid',
        note = coalesce(note, v_ref),
        updated_at = now()
  where id = p_period_id;

  return jsonb_build_object('ok', true, 'period_id', p_period_id, 'supplier_earnings_id', v_earn_id);
end;
$$;

revoke all on function public.mark_payout_period_bank_paid(uuid, text, timestamptz) from public;
revoke all on function public.mark_payout_period_bank_paid(uuid, text, timestamptz) from anon, authenticated;
grant execute on function public.mark_payout_period_bank_paid(uuid, text, timestamptz) to service_role;

create or replace function public.supplier_period_earnings(
  p_supplier_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_currency text default 'EUR'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cur text := upper(trim(coalesce(p_currency, 'EUR')));
  v_amt bigint := 0;
  v_count integer := 0;
  v_debt bigint;
  v_offset bigint := 0;
begin
  if p_supplier_id is null or p_from is null or p_to is null or p_from >= p_to then
    return jsonb_build_object('ok', false, 'error', 'invalid_range');
  end if;

  if coalesce(auth.role(), '') = 'authenticated'
     and not public.is_supplier_account_side(p_supplier_id)
     and not public.is_traverion_panel_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if coalesce(auth.role(), '') = 'anon' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select coalesce(sum(e.amount_minor), 0), count(*)::integer
    into v_amt, v_count
  from public.supplier_earning_items e
  where e.supplier_id = p_supplier_id
    and upper(trim(coalesce(e.currency, 'EUR'))) = v_cur
    and e.status in ('eligible', 'included', 'paid')
    and e.amount_minor > 0
    and e.service_completed_at is not null
    and e.service_completed_at >= p_from
    and e.service_completed_at < p_to
    and not public.booking_blocks_payout_eligibility(e.booking_id);

  select coalesce(sum(e.amount_minor), 0)
    into v_offset
  from public.supplier_earning_items e
  join public.supplier_payout_periods p on p.id = e.payout_period_id
  where e.supplier_id = p_supplier_id
    and upper(trim(coalesce(e.currency, 'EUR'))) = v_cur
    and e.status = 'included'
    and p.status = 'settled_zero'
    and e.service_completed_at is not null
    and e.service_completed_at >= p_from
    and e.service_completed_at < p_to;

  v_debt := public.supplier_outstanding_recovery_minor(p_supplier_id, v_cur);

  return jsonb_build_object(
    'ok', true,
    'concept', 'period_earnings',
    'currency', v_cur,
    'from', p_from,
    'to', p_to,
    'earning_count', v_count,
    'supplier_net_minor', v_amt,
    'outstanding_recovery_minor', v_debt,
    'settled_zero_minor', v_offset,
    'net_after_debt_minor', greatest(v_amt - v_debt - v_offset, 0),
    'note', 'Completed services in the requested currency. Zero settlements and open recovery debt are not payable.'
  );
end;
$$;

revoke all on function public.supplier_period_earnings(uuid, timestamptz, timestamptz, text) from public;
revoke all on function public.supplier_period_earnings(uuid, timestamptz, timestamptz, text) from anon;
grant execute on function public.supplier_period_earnings(uuid, timestamptz, timestamptz, text) to authenticated, service_role;
