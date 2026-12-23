-- Release negative_balance holds only after recovery debt is fully applied.
-- Unrelated holds stay active. Original ledger amounts are not rewritten.

create or replace function public.release_recovered_negative_balance_holds(p_supplier_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_released integer := 0;
  v_batch integer := 0;
  v_currency text;
  v_debt bigint;
begin
  if p_supplier_id is null then
    return 0;
  end if;

  for v_currency in
    select distinct upper(trim(coalesce(b.currency, 'EUR')))
    from public.booking_financial_holds h
    join public.bookings b on b.id = h.booking_id
    where h.supplier_id = p_supplier_id
      and h.active
      and h.reason_code = 'negative_balance'
  loop
    v_debt := public.supplier_outstanding_recovery_minor(p_supplier_id, v_currency);
    if coalesce(v_debt, 0) > 0 then
      continue;
    end if;

    update public.booking_financial_holds h
      set active = false,
          released_at = now(),
          release_note = 'Recovery debt fully applied; negative_balance hold released'
    from public.bookings b
    where h.booking_id = b.id
      and h.supplier_id = p_supplier_id
      and h.active
      and h.reason_code = 'negative_balance'
      and upper(trim(coalesce(b.currency, 'EUR'))) = v_currency;

    get diagnostics v_batch = row_count;
    v_released := v_released + coalesce(v_batch, 0);
  end loop;

  return v_released;
end;
$$;

revoke all on function public.release_recovered_negative_balance_holds(uuid) from public;
grant execute on function public.release_recovered_negative_balance_holds(uuid) to service_role;

create or replace function public.trg_release_holds_after_recovery_apply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'supplier_recovery'
     and new.amount > 0
     and coalesce(new.source_id, '') like 'payout-debt-apply:%'
     and new.supplier_id is not null then
    perform public.release_recovered_negative_balance_holds(new.supplier_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_release_holds_after_recovery_apply on public.supplier_ledger_entries;
create trigger trg_release_holds_after_recovery_apply
  after insert on public.supplier_ledger_entries
  for each row execute function public.trg_release_holds_after_recovery_apply();

comment on function public.release_recovered_negative_balance_holds(uuid) is
  'Releases negative_balance holds only when that supplier currency has no outstanding recovery debt. Other hold reasons are left unchanged.';
