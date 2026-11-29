-- Encrypt new dates of birth and IBANs with a Vault key.
-- Existing supplier_profiles.payout_iban values are not rewritten.
-- Clients cannot select the ciphertext table. They use the two functions below.

create extension if not exists pgcrypto with schema extensions;

alter table public.supplier_identity_private
  add column if not exists representative_dob_enc bytea,
  add column if not exists owners_enc bytea,
  add column if not exists iban_enc bytea;

alter table public.supplier_profiles
  add column if not exists payout_iban_last4 text;

comment on column public.supplier_profiles.payout_iban_last4 is
  'Last four characters of the encrypted payout IBAN. Not the full account number.';

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'supplier_pii_encryption_key') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'supplier_pii_encryption_key',
      'Encrypts supplier dates of birth and IBANs. Never read this secret from the Data API.'
    );
  end if;
end $$;

create or replace function internal.supplier_pii_key()
returns text
language sql
stable
security definer
set search_path = vault
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'supplier_pii_encryption_key'
  limit 1;
$$;

revoke all on function internal.supplier_pii_key() from public, anon, authenticated;

create or replace function public.save_supplier_sensitive_profile(
  p_supplier_id uuid,
  p_patch jsonb
)
returns void
language plpgsql
security definer
set search_path = public, internal, extensions
as $$
declare
  v_key text;
  v_iban text;
  v_dob date;
  v_owners jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception using errcode = '22023', message = 'A profile patch is required.';
  end if;
  if not public.is_supplier_account_editor(p_supplier_id) then
    raise exception using errcode = '42501', message = 'You cannot store these details for this account.';
  end if;
  v_key := internal.supplier_pii_key();
  if v_key is null or length(v_key) < 32 then
    raise exception using errcode = '42501', message = 'Sensitive profile storage is not configured.';
  end if;

  insert into public.supplier_identity_private (supplier_id)
  values (p_supplier_id)
  on conflict (supplier_id) do nothing;

  if p_patch ? 'representative_date_of_birth' then
    if nullif(p_patch->>'representative_date_of_birth', '') is null then
      update public.supplier_identity_private
      set representative_dob_enc = null,
          representative_date_of_birth = null,
          updated_at = now()
      where supplier_id = p_supplier_id;
    else
      v_dob := (p_patch->>'representative_date_of_birth')::date;
      update public.supplier_identity_private
      set representative_dob_enc = extensions.pgp_sym_encrypt(v_dob::text, v_key),
          representative_date_of_birth = null,
          updated_at = now()
      where supplier_id = p_supplier_id;
    end if;
  end if;

  if p_patch ? 'owners' then
    v_owners := coalesce(p_patch->'owners', '[]'::jsonb);
    if jsonb_typeof(v_owners) <> 'array' then
      raise exception using errcode = '22023', message = 'Owner dates must be a list.';
    end if;
    update public.supplier_identity_private
    set owners_enc = extensions.pgp_sym_encrypt(v_owners::text, v_key),
        owners = '[]'::jsonb,
        updated_at = now()
    where supplier_id = p_supplier_id;
  end if;

  if p_patch ? 'iban' then
    if exists (
      select 1
      from public.supplier_profiles
      where id = p_supplier_id
        and (
          payout_verification_status = 'verified'
          or connect_payouts_enabled is true
        )
    ) then
      raise exception using errcode = '42501', message = 'This payout account is already verified.';
    end if;
    v_iban := upper(regexp_replace(coalesce(p_patch->>'iban', ''), '\s+', '', 'g'));
    if v_iban = '' then
      update public.supplier_identity_private
      set iban_enc = null, updated_at = now()
      where supplier_id = p_supplier_id;
      update public.supplier_profiles
      set payout_iban_last4 = null
      where id = p_supplier_id;
    elsif v_iban !~ '^[A-Z]{2}[0-9A-Z]{13,32}$' then
      raise exception using errcode = '22023', message = 'Enter a valid IBAN.';
    else
      update public.supplier_identity_private
      set iban_enc = extensions.pgp_sym_encrypt(v_iban, v_key),
          updated_at = now()
      where supplier_id = p_supplier_id;
      update public.supplier_profiles
      set payout_iban_last4 = right(v_iban, 4),
          payout_iban = null,
          payout_method = 'bank'
      where id = p_supplier_id
        and verification_status is distinct from 'verified';
    end if;
  end if;
end;
$$;

create or replace function public.read_supplier_sensitive_profile(p_supplier_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, internal, extensions
as $$
declare
  v_key text;
  v_row public.supplier_identity_private%rowtype;
  v_profile public.supplier_profiles%rowtype;
  v_owners jsonb := '[]'::jsonb;
  v_dob text;
  v_iban text;
begin
  if not public.is_supplier_account_editor(p_supplier_id) then
    raise exception using errcode = '42501', message = 'You cannot read these details for this account.';
  end if;
  select * into v_row from public.supplier_identity_private where supplier_id = p_supplier_id;
  select * into v_profile from public.supplier_profiles where id = p_supplier_id;
  v_key := internal.supplier_pii_key();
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
  else
    v_iban := nullif(regexp_replace(coalesce(v_profile.payout_iban, ''), '\s+', '', 'g'), '');
  end if;
  return jsonb_build_object(
    'representative_date_of_birth', v_dob,
    'owners', coalesce(v_owners, '[]'::jsonb),
    'iban', v_iban,
    'iban_last4', v_profile.payout_iban_last4
  );
end;
$$;

revoke all on function public.save_supplier_sensitive_profile(uuid, jsonb) from public, anon;
revoke all on function public.read_supplier_sensitive_profile(uuid) from public, anon;
grant execute on function public.save_supplier_sensitive_profile(uuid, jsonb) to authenticated;
grant execute on function public.read_supplier_sensitive_profile(uuid) to authenticated;

revoke all on table public.supplier_identity_private from anon, authenticated;
