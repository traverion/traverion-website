-- Phase 6F: owner-configurable platform reserves.
-- External suppliers keep conservative defaults (€500 refund + €1,000 operating).
-- The restricted Royal Nordic live pilot uses separately configured reserves,
-- seeded at €0 / €0. Zero fixed reserves never bypass available balance,
-- outstanding refunds and disputes, other suppliers' unpaid obligations,
-- holds, debt recovery, or owner-only execution.
-- Live money stays gated. Historical bookings are not rewritten.

insert into public.commercial_runtime_config (key, value_int, note)
values
  (
    'platform_refund_reserve_minor',
    50000,
    'EUR cents reserved against refunds before supplier transfers. Conservative default for external suppliers.'
  ),
  (
    'platform_operating_reserve_minor',
    100000,
    'EUR cents operating reserve before supplier transfers. Conservative default for external suppliers.'
  ),
  (
    'live_payout_pilot_refund_reserve_minor',
    0,
    'EUR cents refund reserve for the restricted live payout pilot only. Default 0 for the Royal Nordic launch pilot.'
  ),
  (
    'live_payout_pilot_operating_reserve_minor',
    0,
    'EUR cents operating reserve for the restricted live payout pilot only. Default 0 for the Royal Nordic launch pilot.'
  )
on conflict (key) do nothing;

create or replace function public.platform_reserve_minor(p_key text, p_fallback bigint)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    coalesce(
      (select value_int::bigint from public.commercial_runtime_config where key = p_key),
      p_fallback
    ),
    0
  );
$$;

revoke all on function public.platform_reserve_minor(text, bigint) from public;
revoke all on function public.platform_reserve_minor(text, bigint) from anon, authenticated;
grant execute on function public.platform_reserve_minor(text, bigint) to service_role;

create or replace function public.compute_platform_outstanding_obligations_minor(
  p_currency text,
  p_exclude_payout_period_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cur text := upper(trim(coalesce(p_currency, 'EUR')));
  v_refunds bigint := 0;
  v_disputes bigint := 0;
  v_suppliers bigint := 0;
begin
  select coalesce(sum(
    greatest(
      round(coalesce(b.amount_paid, 0) * 100) - round(coalesce(b.refunded_amount, 0) * 100),
      0
    )
  ), 0)::bigint
    into v_refunds
  from public.bookings b
  where upper(trim(coalesce(b.currency, 'EUR'))) = v_cur
    and lower(trim(coalesce(b.status, ''))) = 'cancelled'
    and lower(trim(coalesce(b.payment_status, ''))) in ('paid', 'partially_refunded')
    and lower(trim(coalesce(b.refund_choice, ''))) <> 'no_refund'
    and lower(trim(coalesce(b.dispute_status, ''))) not in ('open', 'needs_response', 'under_review', 'lost');

  select coalesce(sum(
    coalesce(
      nullif(b.dispute_amount_minor, 0),
      greatest(
        round(coalesce(b.amount_paid, 0) * 100) - round(coalesce(b.refunded_amount, 0) * 100),
        0
      )
    )
  ), 0)::bigint
    into v_disputes
  from public.bookings b
  where upper(trim(coalesce(b.currency, 'EUR'))) = v_cur
    and lower(trim(coalesce(b.dispute_status, ''))) in ('open', 'needs_response', 'under_review');

  select coalesce(sum(e.amount_minor), 0) into v_suppliers
  from public.supplier_earning_items e
  where upper(trim(coalesce(e.currency, 'EUR'))) = v_cur
    and e.status in ('eligible', 'included')
    and e.amount_minor > 0
    and (
      p_exclude_payout_period_id is null
      or e.payout_period_id is distinct from p_exclude_payout_period_id
    );

  return jsonb_build_object(
    'ok', true,
    'currency', v_cur,
    'outstanding_refunds_minor', v_refunds,
    'outstanding_disputes_minor', v_disputes,
    'other_supplier_obligations_minor', v_suppliers,
    'outstanding_obligations_minor', v_refunds + v_disputes + v_suppliers
  );
end;
$$;

revoke all on function public.compute_platform_outstanding_obligations_minor(text, uuid) from public;
revoke all on function public.compute_platform_outstanding_obligations_minor(text, uuid) from anon, authenticated;
grant execute on function public.compute_platform_outstanding_obligations_minor(text, uuid) to service_role;

drop function if exists public.compute_platform_transferable_minor(text, bigint, bigint, bigint);

create or replace function public.compute_platform_transferable_minor(
  p_currency text,
  p_stripe_available_minor bigint,
  p_refund_reserve_minor bigint default null,
  p_operating_reserve_minor bigint default null,
  p_reserve_scope text default 'default',
  p_exclude_payout_period_id uuid default null,
  p_stripe_pending_minor bigint default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cur text := upper(trim(coalesce(p_currency, 'EUR')));
  v_available bigint := greatest(coalesce(p_stripe_available_minor, 0), 0);
  v_pending bigint := greatest(coalesce(p_stripe_pending_minor, 0), 0);
  v_scope text := lower(trim(coalesce(p_reserve_scope, 'default')));
  v_liability bigint := 0;
  v_refund_reserve bigint;
  v_operating bigint;
  v_obligations jsonb;
  v_outstanding bigint;
  v_transferable bigint;
begin
  if v_scope not in ('default', 'live_pilot') then
    v_scope := 'default';
  end if;

  select coalesce(sum(e.amount_minor), 0) into v_liability
  from public.supplier_earning_items e
  where upper(trim(coalesce(e.currency, 'EUR'))) = v_cur
    and e.status in ('eligible', 'included')
    and e.amount_minor > 0;

  if v_scope = 'live_pilot' then
    v_refund_reserve := coalesce(
      p_refund_reserve_minor,
      public.platform_reserve_minor('live_payout_pilot_refund_reserve_minor', 0)
    );
    v_operating := coalesce(
      p_operating_reserve_minor,
      public.platform_reserve_minor('live_payout_pilot_operating_reserve_minor', 0)
    );
  else
    v_refund_reserve := coalesce(
      p_refund_reserve_minor,
      public.platform_reserve_minor('platform_refund_reserve_minor', 50000)
    );
    v_operating := coalesce(
      p_operating_reserve_minor,
      public.platform_reserve_minor('platform_operating_reserve_minor', 100000)
    );
  end if;

  v_refund_reserve := greatest(coalesce(v_refund_reserve, 0), 0);
  v_operating := greatest(coalesce(v_operating, 0), 0);

  v_obligations := public.compute_platform_outstanding_obligations_minor(
    v_cur,
    p_exclude_payout_period_id
  );
  v_outstanding := greatest(coalesce((v_obligations->>'outstanding_obligations_minor')::bigint, 0), 0);

  -- Zero fixed reserves still subtract actual obligations and never exceed available.
  v_transferable := greatest(v_available - v_refund_reserve - v_operating - v_outstanding, 0);
  v_transferable := least(v_transferable, v_available);

  return jsonb_build_object(
    'ok', true,
    'currency', v_cur,
    'reserve_scope', v_scope,
    'stripe_available_minor', v_available,
    'stripe_pending_minor', v_pending,
    'outstanding_supplier_liability_minor', v_liability,
    'outstanding_refunds_minor', coalesce((v_obligations->>'outstanding_refunds_minor')::bigint, 0),
    'outstanding_disputes_minor', coalesce((v_obligations->>'outstanding_disputes_minor')::bigint, 0),
    'other_supplier_obligations_minor', coalesce((v_obligations->>'other_supplier_obligations_minor')::bigint, 0),
    'outstanding_obligations_minor', v_outstanding,
    'reserved_for_refunds_minor', v_refund_reserve,
    'reserved_operating_minor', v_operating,
    'transferable_minor', v_transferable,
    'fully_funded', v_transferable >= v_liability,
    'note', 'Never treat raw Stripe available as fully fundable. Zero fixed reserves still keep actual obligations and available-balance limits.'
  );
end;
$$;

revoke all on function public.compute_platform_transferable_minor(text, bigint, bigint, bigint, text, uuid, bigint) from public;
revoke all on function public.compute_platform_transferable_minor(text, bigint, bigint, bigint, text, uuid, bigint) from anon, authenticated;
grant execute on function public.compute_platform_transferable_minor(text, bigint, bigint, bigint, text, uuid, bigint) to service_role;

create or replace function public.set_platform_reserve_configuration(
  p_refund_reserve_minor bigint,
  p_operating_reserve_minor bigint,
  p_pilot_refund_reserve_minor bigint,
  p_pilot_operating_reserve_minor bigint,
  p_actor_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_refund bigint := greatest(coalesce(p_refund_reserve_minor, -1), -1);
  v_operating bigint := greatest(coalesce(p_operating_reserve_minor, -1), -1);
  v_pilot_refund bigint := greatest(coalesce(p_pilot_refund_reserve_minor, -1), -1);
  v_pilot_operating bigint := greatest(coalesce(p_pilot_operating_reserve_minor, -1), -1);
  v_before jsonb;
begin
  if v_refund < 0 or v_operating < 0 or v_pilot_refund < 0 or v_pilot_operating < 0 then
    return jsonb_build_object('ok', false, 'error', 'reserve_amounts_required');
  end if;
  if v_refund > 100000000 or v_operating > 100000000 or v_pilot_refund > 100000000 or v_pilot_operating > 100000000 then
    return jsonb_build_object('ok', false, 'error', 'reserve_amounts_exceed_limit');
  end if;

  select jsonb_build_object(
    'platform_refund_reserve_minor', public.platform_reserve_minor('platform_refund_reserve_minor', 50000),
    'platform_operating_reserve_minor', public.platform_reserve_minor('platform_operating_reserve_minor', 100000),
    'live_payout_pilot_refund_reserve_minor', public.platform_reserve_minor('live_payout_pilot_refund_reserve_minor', 0),
    'live_payout_pilot_operating_reserve_minor', public.platform_reserve_minor('live_payout_pilot_operating_reserve_minor', 0)
  ) into v_before;

  insert into public.commercial_runtime_config (key, value_int, note, updated_at)
  values
    ('platform_refund_reserve_minor', v_refund::integer, 'EUR cents reserved against refunds before supplier transfers. Conservative default for external suppliers.', now()),
    ('platform_operating_reserve_minor', v_operating::integer, 'EUR cents operating reserve before supplier transfers. Conservative default for external suppliers.', now()),
    ('live_payout_pilot_refund_reserve_minor', v_pilot_refund::integer, 'EUR cents refund reserve for the restricted live payout pilot only.', now()),
    ('live_payout_pilot_operating_reserve_minor', v_pilot_operating::integer, 'EUR cents operating reserve for the restricted live payout pilot only.', now())
  on conflict (key) do update
    set value_int = excluded.value_int,
        note = excluded.note,
        updated_at = now();

  insert into public.financial_audit_log (actor_id, action, reason, before_state, after_state)
  values (
    p_actor_id,
    'platform_reserve_config_set',
    coalesce(p_note, 'Owner updated platform reserve configuration'),
    v_before,
    jsonb_build_object(
      'platform_refund_reserve_minor', v_refund,
      'platform_operating_reserve_minor', v_operating,
      'live_payout_pilot_refund_reserve_minor', v_pilot_refund,
      'live_payout_pilot_operating_reserve_minor', v_pilot_operating
    )
  );

  return jsonb_build_object(
    'ok', true,
    'platform_refund_reserve_minor', v_refund,
    'platform_operating_reserve_minor', v_operating,
    'live_payout_pilot_refund_reserve_minor', v_pilot_refund,
    'live_payout_pilot_operating_reserve_minor', v_pilot_operating
  );
end;
$$;

revoke all on function public.set_platform_reserve_configuration(bigint, bigint, bigint, bigint, uuid, text) from public;
revoke all on function public.set_platform_reserve_configuration(bigint, bigint, bigint, bigint, uuid, text) from anon, authenticated;
grant execute on function public.set_platform_reserve_configuration(bigint, bigint, bigint, bigint, uuid, text) to service_role;
