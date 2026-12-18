-- Contact phones are stored and compared as E.164.
-- Finnish numbers match with or without the trunk zero, including +358 (0)…
-- An archived supplier has released its phone, so that row cannot block a new one.
-- The current supplier is excluded from its own availability check.

drop index if exists public.supplier_profiles_contact_phone_norm_unique;
drop index if exists public.consumer_profiles_contact_phone_norm_unique;

create or replace function public.normalize_contact_phone(phone text)
returns text
language plpgsql
immutable
parallel safe
as $$
declare
  t text;
  d text;
begin
  if phone is null then
    return null;
  end if;
  t := btrim(phone);
  if t = '' then
    return null;
  end if;
  d := regexp_replace(t, '\D', '', 'g');
  if d is null or d = '' then
    return null;
  end if;
  if d ~ '^00' then
    d := substring(d from 3);
  end if;
  -- Drop a Finnish trunk zero written inside the country code: 3580… → 358…
  if d ~ '^3580[1-9]' then
    d := '358' || substring(d from 5);
  end if;
  if d ~ '^358' then
    return '+' || d;
  end if;
  if left(t, 1) <> '+' and left(t, 2) <> '00'
     and (d ~ '^04[0-9]\d{7,8}$' or d ~ '^050\d{7,8}$') then
    return '+358' || substring(d from 2);
  end if;
  return '+' || d;
end;
$$;

comment on function public.normalize_contact_phone(text) is
  'E.164-style +digits. Strips 00 and a Finnish trunk zero after 358. Finnish 04x/050 national numbers map to +358.';

create or replace function public.normalize_contact_phone_with_country(phone text, country text)
returns text
language plpgsql
immutable
parallel safe
as $$
declare
  t text := btrim(coalesce(phone, ''));
  d text;
  region text := upper(btrim(coalesce(country, '')));
begin
  if t = '' then
    return null;
  end if;
  d := regexp_replace(t, '\D', '', 'g');
  if d is null or d = '' then
    return null;
  end if;
  if region = 'FI' and left(t, 1) <> '+' and d !~ '^358' and d !~ '^00' then
    if left(d, 1) = '0' then
      d := substring(d from 2);
    end if;
    return public.normalize_contact_phone('+358' || d);
  end if;
  return public.normalize_contact_phone(t);
end;
$$;

comment on function public.normalize_contact_phone_with_country(text, text) is
  'Country-aware E.164. Finnish national numbers match with or without the leading zero.';

revoke all on function public.normalize_contact_phone_with_country(text, text) from public, anon, authenticated;
grant execute on function public.normalize_contact_phone_with_country(text, text) to anon, authenticated, service_role;

create unique index consumer_profiles_contact_phone_norm_unique
  on public.consumer_profiles (public.normalize_contact_phone(contact_phone))
  where contact_phone is not null and btrim(contact_phone) <> '';

create unique index supplier_profiles_contact_phone_norm_unique
  on public.supplier_profiles (public.normalize_contact_phone(contact_phone))
  where archived_at is null
    and contact_phone is not null
    and btrim(contact_phone) <> '';

create or replace function public.is_phone_available_for_signup(phone_input text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  norm text;
begin
  norm := public.normalize_contact_phone(phone_input);
  if norm is null or norm = '' then
    return false;
  end if;
  if exists (
    select 1
    from public.consumer_profiles cp
    where cp.contact_phone is not null
      and btrim(cp.contact_phone) <> ''
      and public.normalize_contact_phone(cp.contact_phone) = norm
  ) then
    return false;
  end if;
  if exists (
    select 1
    from public.supplier_profiles sp
    where sp.archived_at is null
      and sp.contact_phone is not null
      and btrim(sp.contact_phone) <> ''
      and public.normalize_contact_phone(sp.contact_phone) = norm
  ) then
    return false;
  end if;
  return true;
end;
$$;

comment on function public.is_phone_available_for_signup(text) is
  'True when the normalized phone is unused by a traveler or an active supplier. Archived suppliers have released the number.';

revoke all on function public.is_phone_available_for_signup(text) from public;
grant execute on function public.is_phone_available_for_signup(text) to anon, authenticated;

create or replace function public.is_supplier_contact_phone_available(
  phone_input text,
  supplier_id uuid,
  country_code text default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  norm text;
begin
  norm := public.normalize_contact_phone_with_country(phone_input, country_code);
  if norm is null or norm = '' then
    return false;
  end if;
  if exists (
    select 1
    from public.consumer_profiles cp
    where cp.contact_phone is not null
      and btrim(cp.contact_phone) <> ''
      and public.normalize_contact_phone(cp.contact_phone) = norm
  ) then
    return false;
  end if;
  if exists (
    select 1
    from public.supplier_profiles sp
    where sp.archived_at is null
      and sp.id is distinct from supplier_id
      and sp.contact_phone is not null
      and btrim(sp.contact_phone) <> ''
      and public.normalize_contact_phone(sp.contact_phone) = norm
  ) then
    return false;
  end if;
  return true;
end;
$$;

comment on function public.is_supplier_contact_phone_available(text, uuid, text) is
  'True when this supplier may save the phone. Excludes that supplier and archived suppliers. Does not reveal who holds the number.';

revoke all on function public.is_supplier_contact_phone_available(text, uuid, text) from public, anon, authenticated;
grant execute on function public.is_supplier_contact_phone_available(text, uuid, text) to authenticated, service_role;
