-- Phase 6 follow-up: release negative_balance holds after connected-balance
-- recovery credits the ledger. A Stripe reversal alone still does not settle
-- recovery or release the hold. Live money stays gated.

create or replace function public.trg_release_holds_after_recovery_apply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'supplier_recovery'
     and new.amount > 0
     and (
       coalesce(new.source_id, '') like 'payout-debt-apply:%'
       or coalesce(new.source_id, '') like 'recovery-balance:%'
     )
     and new.supplier_id is not null then
    perform public.release_recovered_negative_balance_holds(new.supplier_id);
  end if;
  return new;
end;
$$;

-- Holds whose ledger debt is already zero can be released now. Holds with
-- outstanding recovery stay active.
do $$
declare
  v_supplier uuid;
begin
  for v_supplier in
    select distinct supplier_id
    from public.booking_financial_holds
    where active
      and reason_code = 'negative_balance'
      and supplier_id is not null
  loop
    perform public.release_recovered_negative_balance_holds(v_supplier);
  end loop;
end;
$$;
