-- Traveler contact-form honeypot. Bots that fill the hidden field are stored as
-- spam and stripped of the token. This does not add the admin inquiries inbox.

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
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_subject text := btrim(coalesce(p_subject, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_type text := lower(btrim(coalesce(p_inquiry_type, 'general')));
  v_booking text := nullif(btrim(coalesce(p_booking_reference, '')), '');
  v_structured jsonb := coalesce(p_structured_data, '{}'::jsonb);
  v_honeypot text := btrim(coalesce(v_structured->>'hp_token', ''));
  v_status text := 'new';
  v_prefix text;
  v_ref text;
  v_id uuid;
  v_attempt int;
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

  v_structured := v_structured - 'hp_token';
  if v_honeypot <> '' then
    v_status := 'spam';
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
        upload_session_id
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
        p_upload_session_id
      )
      returning id into v_id;
      exit;
    exception
      when unique_violation then
        if v_attempt = 8 then
          raise;
        end if;
    end;
  end loop;

  return jsonb_build_object('id', v_id, 'reference', v_ref);
end;
$$;

comment on function public.submit_contact_inquiry(text, text, text, text, text, text, text, jsonb, uuid, text) is
  'Contact inquiry insert. A filled honeypot is stored as spam and the token is stripped.';

revoke all on function public.submit_contact_inquiry(text, text, text, text, text, text, text, jsonb, uuid, text) from public;
grant execute on function public.submit_contact_inquiry(text, text, text, text, text, text, text, jsonb, uuid, text) to anon, authenticated;
