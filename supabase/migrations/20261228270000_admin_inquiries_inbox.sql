-- Admin inquiries inbox fields, private notes, recorded replies, and contact-form protections.
-- Existing inquiry rows keep their current status, message, and contact details.

alter table public.contact_inquiries
  add column if not exists read_at timestamptz,
  add column if not exists assigned_to text,
  add column if not exists awaiting_response boolean not null default false,
  add column if not exists previous_status text,
  add column if not exists client_request_id text,
  add column if not exists spam_reason text;

alter table public.contact_inquiries
  drop constraint if exists contact_inquiries_status_check;
alter table public.contact_inquiries
  add constraint contact_inquiries_status_check
  check (status in ('new', 'resolved', 'spam'));

create unique index if not exists contact_inquiries_client_request_id_uidx
  on public.contact_inquiries (client_request_id)
  where client_request_id is not null;

create index if not exists contact_inquiries_email_created_idx
  on public.contact_inquiries (email, created_at desc);

create index if not exists contact_inquiries_status_created_idx
  on public.contact_inquiries (status, created_at desc);

create table if not exists public.contact_inquiry_notes (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references public.contact_inquiries (id) on delete cascade,
  author_email text not null,
  body text not null check (char_length(trim(body)) >= 3),
  created_at timestamptz not null default now()
);

create table if not exists public.contact_inquiry_replies (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references public.contact_inquiries (id) on delete cascade,
  author_email text not null,
  body text not null check (char_length(trim(body)) >= 2),
  email_status text not null default 'recorded',
  provider_message_id text,
  created_at timestamptz not null default now()
);

alter table public.contact_inquiry_notes enable row level security;
alter table public.contact_inquiry_replies enable row level security;
revoke all on table public.contact_inquiry_notes from public, anon, authenticated;
revoke all on table public.contact_inquiry_replies from public, anon, authenticated;
grant select, insert on table public.contact_inquiry_notes to service_role;
grant select, insert, update on table public.contact_inquiry_replies to service_role;

comment on table public.contact_inquiry_notes is
  'Internal Traverion notes on a contact inquiry. Not visible to the sender.';
comment on table public.contact_inquiry_replies is
  'Employee replies recorded against a contact inquiry.';

create or replace function public.submit_contact_inquiry(
  p_name text,
  p_email text,
  p_phone text,
  p_subject text,
  p_message text,
  p_inquiry_type text default 'general',
  p_booking_reference text default null,
  p_structured_data jsonb default '{}'::jsonb,
  p_upload_session_id uuid default null,
  p_client_request_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := btrim(coalesce(p_email, ''));
  v_email_key text := lower(btrim(coalesce(p_email, '')));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_subject text := btrim(coalesce(p_subject, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_type text := lower(btrim(coalesce(p_inquiry_type, 'general')));
  v_booking text := nullif(btrim(coalesce(p_booking_reference, '')), '');
  v_request text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  v_structured jsonb := coalesce(p_structured_data, '{}'::jsonb);
  v_honeypot text := btrim(coalesce(v_structured->>'hp_token', ''));
  v_prefix text;
  v_ref text;
  v_id uuid;
  v_attempt int;
  v_recent int;
  v_existing record;
  v_status text := 'new';
  v_spam_reason text := null;
begin
  if v_name = '' or char_length(v_name) > 200 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if v_email = '' or char_length(v_email) > 320 or position('@' in v_email) < 2 then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  if v_subject = '' or char_length(v_subject) > 500 then
    raise exception 'invalid_subject' using errcode = '22023';
  end if;
  if v_message = '' or char_length(v_message) > 8000 then
    raise exception 'invalid_message' using errcode = '22023';
  end if;
  if v_type not in ('general', 'booking', 'trip', 'payment', 'partner', 'affiliate', 'content_creator', 'supplier') then
    raise exception 'invalid_inquiry_type' using errcode = '22023';
  end if;
  if v_phone is not null and char_length(v_phone) > 40 then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  if v_booking is not null and char_length(v_booking) > 80 then
    raise exception 'invalid_booking_reference' using errcode = '22023';
  end if;
  if v_request is not null and char_length(v_request) > 80 then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  v_structured := v_structured - 'hp_token';

  if v_request is not null then
    select id, reference_code into v_existing
    from public.contact_inquiries
    where client_request_id = v_request
    limit 1;
    if found then
      return jsonb_build_object('id', v_existing.id, 'reference', v_existing.reference_code, 'duplicate', true);
    end if;
  end if;

  select id, reference_code into v_existing
  from public.contact_inquiries
  where lower(email) = v_email_key
    and subject = v_subject
    and message = v_message
    and created_at > now() - interval '30 minutes'
  order by created_at desc
  limit 1;
  if found then
    return jsonb_build_object('id', v_existing.id, 'reference', v_existing.reference_code, 'duplicate', true);
  end if;

  select count(*) into v_recent
  from public.contact_inquiries
  where lower(email) = v_email_key
    and created_at > now() - interval '1 hour';
  if v_recent >= 5 then
    raise exception 'rate_limited' using errcode = '22023';
  end if;

  if v_honeypot <> '' then
    v_status := 'spam';
    v_spam_reason := 'honeypot';
  end if;

  v_prefix := case v_type
    when 'affiliate' then 'AF'
    when 'content_creator' then 'CR'
    when 'supplier' then 'SP'
    else 'CT'
  end;

  for v_attempt in 1..8 loop
    v_ref := public.communication_reference_code(v_prefix);
    begin
      insert into public.contact_inquiries (
        name,
        email,
        phone,
        subject,
        message,
        inquiry_type,
        status,
        reference_code,
        booking_reference,
        structured_data,
        upload_session_id,
        client_request_id,
        spam_reason
      )
      values (
        v_name,
        v_email,
        v_phone,
        v_subject,
        v_message,
        v_type,
        v_status,
        v_ref,
        v_booking,
        v_structured,
        p_upload_session_id,
        v_request,
        v_spam_reason
      )
      returning id into v_id;
      exit;
    exception
      when unique_violation then
        if v_request is not null then
          select id, reference_code into v_existing
          from public.contact_inquiries
          where client_request_id = v_request
          limit 1;
          if found then
            return jsonb_build_object('id', v_existing.id, 'reference', v_existing.reference_code, 'duplicate', true);
          end if;
        end if;
        if v_attempt = 8 then
          raise;
        end if;
    end;
  end loop;

  return jsonb_build_object('id', v_id, 'reference', v_ref, 'duplicate', false);
end;
$$;

comment on function public.submit_contact_inquiry(text, text, text, text, text, text, text, jsonb, uuid, text) is
  'Contact inquiry insert with rate limiting, duplicate detection, and honeypot filing.';

revoke all on function public.submit_contact_inquiry(text, text, text, text, text, text, text, jsonb, uuid, text) from public;
grant execute on function public.submit_contact_inquiry(text, text, text, text, text, text, text, jsonb, uuid, text) to anon, authenticated;
