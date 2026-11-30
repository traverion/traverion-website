-- Service-role reader for the onboarding fields Stripe must receive.
-- Authenticated clients keep using read_supplier_sensitive_profile.
-- This function never writes and is not granted to browser roles.

create or replace function public.read_supplier_submission_secrets(p_supplier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, internal, extensions
as $$
declare
  v_key text;
  v_row public.supplier_identity_private%rowtype;
  v_dob text;
  v_iban text;
  v_owners jsonb := '[]'::jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'forbidden:' || coalesce(auth.role(), 'none');
  end if;
  if p_supplier_id is null then
    raise exception using errcode = '22023', message = 'supplier required';
  end if;
  select * into v_row
  from public.supplier_identity_private
  where supplier_id = p_supplier_id;
  if not found then
    return jsonb_build_object(
      'representative_date_of_birth', null,
      'owners', '[]'::jsonb,
      'iban', null
    );
  end if;
  v_key := internal.supplier_pii_key();
  if v_key is null then
    raise exception using errcode = '42501', message = 'encryption key unavailable';
  end if;
  if v_row.representative_dob_enc is not null and v_key is not null then
    v_dob := extensions.pgp_sym_decrypt(v_row.representative_dob_enc, v_key);
  else
    v_dob := v_row.representative_date_of_birth::text;
  end if;
  if v_row.owners_enc is not null and v_key is not null then
    v_owners := extensions.pgp_sym_decrypt(v_row.owners_enc, v_key)::jsonb;
  elsif v_row.owners is not null then
    v_owners := v_row.owners;
  end if;
  if v_row.iban_enc is not null and v_key is not null then
    v_iban := extensions.pgp_sym_decrypt(v_row.iban_enc, v_key);
  end if;
  return jsonb_build_object(
    'representative_date_of_birth', v_dob,
    'owners', coalesce(v_owners, '[]'::jsonb),
    'iban', v_iban
  );
end;
$$;

revoke all on function public.read_supplier_submission_secrets(uuid) from public, anon, authenticated;
grant execute on function public.read_supplier_submission_secrets(uuid) to service_role;
