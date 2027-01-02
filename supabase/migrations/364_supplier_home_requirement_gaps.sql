-- Home completeness must follow Stripe bank readiness, not a legacy last-four column.
-- Accounts v2 stores the payout bank on Stripe. A missing payout_iban_last4 is not
-- a supplier task when the connected account can already receive payouts.

create or replace function public.supplier_onboarding_field_gaps(p_supplier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean := false;
  missing text[] := array[]::text[];
  profile public.supplier_profiles%rowtype;
  due jsonb;
  bank_due boolean := false;
  bank_configured boolean := false;
begin
  if auth.uid() is not null then
    allowed := public.is_supplier_account_editor(p_supplier_id)
      or coalesce(public.is_traverion_panel_admin(), false);
  else
    allowed := current_user in ('service_role', 'postgres', 'supabase_admin');
  end if;
  if not allowed then
    raise exception 'not allowed';
  end if;
  select * into profile from public.supplier_profiles where id = p_supplier_id;
  if not found then
    return jsonb_build_object('found', false, 'missing', jsonb_build_array(), 'writes', false);
  end if;
  if nullif(btrim(coalesce(profile.contact_phone, '')), '') is null then
    missing := array_append(missing, 'contact_phone');
  end if;
  if not exists (
    select 1 from public.supplier_identity_private s where s.supplier_id = p_supplier_id
  ) and coalesce(profile.connect_details_submitted, false) is not true
    and coalesce(profile.connect_payouts_enabled, false) is not true then
    missing := array_append(missing, 'identity_record');
  end if;

  due := coalesce(profile.connect_requirements_currently_due, '[]'::jsonb)
    || coalesce(profile.connect_requirements_past_due, '[]'::jsonb);
  bank_due := exists (
    select 1
    from jsonb_array_elements_text(due) as requirement
    where requirement ~* 'external_account|bank_account'
  );
  bank_configured :=
    not bank_due
    and (
      nullif(btrim(coalesce(profile.payout_iban_last4, '')), '') is not null
      or coalesce(profile.connect_payouts_enabled, false) is true
      or (
        nullif(btrim(coalesce(profile.stripe_connected_account_id, '')), '') is not null
        and lower(coalesce(profile.connect_onboarding_status, '')) = 'complete'
        and coalesce(profile.connect_details_submitted, false) is true
      )
      or lower(coalesce(profile.payout_verification_status, '')) in ('verified', 'pending')
    );
  if not bank_configured then
    missing := array_append(missing, 'payout_iban_last4');
  end if;
  return jsonb_build_object(
    'found', true,
    'missing', to_jsonb(missing),
    'writes', false
  );
end;
$$;

revoke all on function public.supplier_onboarding_field_gaps(uuid) from public, anon;
grant execute on function public.supplier_onboarding_field_gaps(uuid) to authenticated, service_role;

comment on function public.supplier_onboarding_field_gaps(uuid) is
  'Reports onboarding fields that still need supplier attention. A missing last-four is ignored when Stripe already has the bank account.';
