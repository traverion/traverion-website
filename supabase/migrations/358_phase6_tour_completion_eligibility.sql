-- Phase 6B–6D follow-up: unattested tours must not inherit duration clocks,
-- and Partner Income must see eligibility timestamps plus fulfillment state.
-- Duration alone never completes a tour. The 48-hour hold still starts at attestation.

create or replace function public.supplier_earning_items_phase5_enrich()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_hold_hours integer;
  v_snap public.booking_commercial_snapshots%rowtype;
  v_pi text;
  v_tour boolean;
  v_attested boolean;
begin
  select * into v_booking from public.bookings where id = new.booking_id;
  if v_booking.id is null then
    return new;
  end if;

  -- Reschedule target reuses PI: reverse any prior active earning on a different booking.
  v_pi := nullif(trim(coalesce(v_booking.payment_intent_id, '')), '');
  if v_pi is not null then
    update public.supplier_earning_items e
      set status = 'reversed',
          amount_minor = 0,
          updated_at = now()
    where e.payment_intent_id = v_pi
      and e.booking_id is distinct from new.booking_id
      and e.id is distinct from new.id
      and e.status is distinct from 'reversed';
  end if;

  select value_int into v_hold_hours
  from public.commercial_runtime_config where key = 'payout_hold_hours';
  v_hold_hours := coalesce(v_hold_hours, 48);

  select * into v_snap from public.booking_commercial_snapshots where booking_id = new.booking_id;

  v_tour := public.booking_is_tour(new.booking_id);
  v_attested := lower(coalesce(v_booking.service_fulfillment_status, '')) = 'completed';

  new.sold_at := coalesce(new.sold_at, v_booking.paid_at, new.created_at);
  new.payment_intent_id := coalesce(new.payment_intent_id, v_pi);

  if v_tour and not v_attested then
    -- Scheduled duration is an operations clock only. It does not complete the tour
    -- and must not seed service_completed_at / eligible_at.
    new.service_completed_at := null;
    new.eligible_at := null;
    new.experience_at := coalesce(new.experience_at, public.booking_official_start_at(v_booking));
  elsif v_tour then
    new.service_completed_at := coalesce(
      new.service_completed_at,
      v_booking.service_fulfilled_at,
      public.booking_service_completion_at(v_booking)
    );
    new.experience_at := coalesce(new.experience_at, new.service_completed_at);
    if new.service_completed_at is not null then
      new.eligible_at := new.service_completed_at + make_interval(hours => v_hold_hours);
    end if;
  else
    new.service_completed_at := coalesce(
      new.service_completed_at,
      public.booking_service_completion_at(v_booking)
    );
    new.experience_at := coalesce(new.experience_at, new.service_completed_at);
    if new.service_completed_at is not null then
      new.eligible_at := new.service_completed_at + make_interval(hours => v_hold_hours);
    end if;
  end if;

  if v_snap.booking_id is not null then
    new.gross_minor := coalesce(new.gross_minor, v_snap.remaining_gross_minor);
    new.commission_minor := coalesce(new.commission_minor, v_snap.remaining_commission_minor);
    new.commission_bps := coalesce(new.commission_bps, v_snap.commission_bps);
  end if;

  -- Never start as eligible if blocked, unattested, or the hold has not elapsed.
  if public.booking_blocks_payout_eligibility(new.booking_id)
     or (v_tour and not v_attested)
     or new.service_completed_at is null
     or new.service_completed_at > now()
     or new.eligible_at is null
     or new.eligible_at > now() then
    new.status := 'pending';
  end if;

  return new;
end;
$$;

comment on function public.supplier_earning_items_phase5_enrich() is
  'Seeds earning clocks. Unattested tours stay pending with null completion clocks; duration alone never completes a tour.';

drop function if exists public.partner_income_history(integer, integer, timestamptz, uuid, uuid, text, date, date, text, text);

create function public.partner_income_history(
  p_limit integer default 20,
  p_offset integer default 0,
  p_not_after timestamptz default null,
  p_not_after_id uuid default null,
  p_listing_id uuid default null,
  p_status text default null,
  p_from date default null,
  p_to date default null,
  p_search text default null,
  p_sort text default 'activity'
)
returns table (
  id uuid,
  listing_id uuid,
  currency text,
  amount_paid numeric,
  booking_date date,
  created_at timestamptz,
  guest_name text,
  public_reference text,
  booking_number bigint,
  purchase_snapshot jsonb,
  status text,
  payment_status text,
  check_out date,
  nights integer,
  refund_choice text,
  listing_title text,
  snap_currency text,
  remaining_gross_minor bigint,
  remaining_commission_minor bigint,
  remaining_supplier_minor bigint,
  commission_bps integer,
  item_currency text,
  item_amount_minor bigint,
  item_status text,
  item_experience_at timestamptz,
  item_sold_at timestamptz,
  item_service_completed_at timestamptz,
  item_eligible_at timestamptz,
  item_gross_minor bigint,
  item_commission_minor bigint,
  item_commission_bps integer,
  service_fulfillment_status text,
  listing_inventory_family text,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with matched as (
    select
      b.id,
      b.listing_id,
      b.currency,
      b.amount_paid,
      b.booking_date,
      b.created_at,
      b.guest_name,
      b.public_reference,
      b.booking_number,
      b.purchase_snapshot,
      b.status,
      b.payment_status,
      b.check_out,
      b.nights,
      b.refund_choice,
      l.title as listing_title,
      s.currency as snap_currency,
      s.remaining_gross_minor,
      s.remaining_commission_minor,
      s.remaining_supplier_minor,
      s.commission_bps,
      i.currency as item_currency,
      i.amount_minor as item_amount_minor,
      i.status as item_status,
      i.experience_at as item_experience_at,
      i.sold_at as item_sold_at,
      i.service_completed_at as item_service_completed_at,
      i.eligible_at as item_eligible_at,
      i.gross_minor as item_gross_minor,
      i.commission_minor as item_commission_minor,
      i.commission_bps as item_commission_bps,
      b.service_fulfillment_status,
      coalesce(nullif(trim(both from l.listing_extras->>'inventoryFamily'), ''), 'tour') as listing_inventory_family,
      coalesce(
        i.service_completed_at::date,
        i.experience_at::date,
        b.booking_date
      ) as activity_day,
      case
        when i.status = 'reversed' then 0
        when s.booking_id is not null then coalesce(s.remaining_supplier_minor, 0)
        when i.booking_id is not null then coalesce(i.amount_minor, 0)
        when coalesce(b.amount_paid, 0) > 0 then round(b.amount_paid * 100)::bigint
        else 0
      end as net_minor
    from public.bookings b
    left join public.listings l on l.id = b.listing_id
    left join lateral (
      select snap.booking_id, snap.currency, snap.remaining_gross_minor, snap.remaining_commission_minor, snap.remaining_supplier_minor, snap.commission_bps
      from public.booking_commercial_snapshots snap
      where snap.booking_id = b.id
      limit 1
    ) s on true
    left join lateral (
      select it.booking_id, it.currency, it.amount_minor, it.status, it.experience_at, it.sold_at, it.service_completed_at, it.eligible_at, it.gross_minor, it.commission_minor, it.commission_bps
      from public.supplier_earning_items it
      where it.booking_id = b.id
      limit 1
    ) i on true
    where (
      (
        lower(coalesce(b.payment_status, '')) in ('paid', 'complete', 'succeeded')
        and coalesce(b.amount_paid, 0) > 0
        and (
          lower(coalesce(b.status, '')) <> 'cancelled'
          or lower(coalesce(b.refund_choice, '')) = 'no_refund'
        )
      )
      or (
        lower(coalesce(b.status, '')) = 'cancelled'
        and lower(coalesce(b.payment_status, '')) in ('paid', 'complete', 'succeeded')
        and (b.refund_choice is null or lower(b.refund_choice) <> 'no_refund')
        and (
          b.dispute_status is null
          or lower(b.dispute_status) not in ('open', 'needs_response', 'under_review', 'lost')
        )
      )
    )
      and (p_listing_id is null or b.listing_id = p_listing_id)
      and (
        p_not_after is null
        or b.created_at < p_not_after
        or (b.created_at = p_not_after and (p_not_after_id is null or b.id <= p_not_after_id))
      )
      and (
        p_status is null
        or p_status = ''
        or p_status = 'all'
        or coalesce(i.status, 'recorded') = p_status
      )
      and (
        p_from is null
        or coalesce(i.service_completed_at::date, i.experience_at::date, b.booking_date) >= p_from
      )
      and (
        p_to is null
        or coalesce(i.service_completed_at::date, i.experience_at::date, b.booking_date) <= p_to
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or b.guest_name ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
        or coalesce(b.public_reference, '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
        or coalesce(b.purchase_snapshot->>'title', '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
        or coalesce(l.title, '') ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
        or b.booking_number::text = btrim(p_search)
      )
  ),
  counted as (
    select count(*)::bigint as total_count from matched
  ),
  page as (
    select *
    from matched
    order by
      case when p_sort = 'earnings' then net_minor end desc nulls last,
      case when p_sort = 'purchase' then created_at end desc nulls last,
      case when coalesce(p_sort, 'activity') = 'activity' then activity_day end desc nulls last,
      id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 200)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select
    page.id,
    page.listing_id,
    page.currency,
    page.amount_paid,
    page.booking_date,
    page.created_at,
    page.guest_name,
    page.public_reference,
    page.booking_number,
    page.purchase_snapshot,
    page.status,
    page.payment_status,
    page.check_out,
    page.nights,
    page.refund_choice,
    page.listing_title,
    page.snap_currency,
    page.remaining_gross_minor,
    page.remaining_commission_minor,
    page.remaining_supplier_minor,
    page.commission_bps,
    page.item_currency,
    page.item_amount_minor,
    page.item_status,
    page.item_experience_at,
    page.item_sold_at,
    page.item_service_completed_at,
    page.item_eligible_at,
    page.item_gross_minor,
    page.item_commission_minor,
    page.item_commission_bps,
    page.service_fulfillment_status,
    page.listing_inventory_family,
    counted.total_count
  from counted
  left join page on true;
$$;

revoke all on function public.partner_income_history(integer, integer, timestamptz, uuid, uuid, text, date, date, text, text) from public, anon;
grant execute on function public.partner_income_history(integer, integer, timestamptz, uuid, uuid, text, date, date, text, text) to authenticated;
