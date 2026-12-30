-- Review report workflow on the existing content_reports store.
-- Reporting never hides a review or changes ratings.
-- Internal moderation notes stay in content_report_events and are not supplier-visible.

alter table public.content_reports
  add column if not exists public_reference text,
  add column if not exists supplier_id uuid,
  add column if not exists assigned_admin_id uuid,
  add column if not exists supplier_resolution_message text,
  add column if not exists resolution_action text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.content_reports
  drop constraint if exists content_reports_reason_check;
alter table public.content_reports
  add constraint content_reports_reason_check
  check (reason in (
    'spam',
    'fake',
    'abusive',
    'harassment',
    'irrelevant',
    'other',
    'offensive',
    'personal_info',
    'unrelated',
    'fraudulent',
    'misleading',
    'blackmail',
    'conflict_of_interest'
  ));

alter table public.content_reports
  drop constraint if exists content_reports_status_check;
alter table public.content_reports
  add constraint content_reports_status_check
  check (status in ('open', 'submitted', 'under_review', 'resolved', 'dismissed'));

alter table public.content_reports
  alter column status set default 'submitted';

alter table public.content_reports
  drop constraint if exists content_reports_details_len;
alter table public.content_reports
  add constraint content_reports_details_len
  check (details is null or char_length(details) <= 2000);

alter table public.content_reports
  drop constraint if exists content_reports_supplier_resolution_len;
alter table public.content_reports
  add constraint content_reports_supplier_resolution_len
  check (supplier_resolution_message is null or char_length(supplier_resolution_message) <= 500);

create unique index if not exists content_reports_public_reference_uidx
  on public.content_reports (public_reference)
  where public_reference is not null;

drop index if exists public.content_reports_reporter_target_unique;
create unique index if not exists content_reports_active_reporter_target_uidx
  on public.content_reports (reporter_user_id, target_type, target_id)
  where status in ('open', 'submitted', 'under_review');

create index if not exists content_reports_supplier_created_idx
  on public.content_reports (supplier_id, created_at desc)
  where supplier_id is not null;

create table if not exists public.content_report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.content_reports (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_email text,
  action text not null,
  reason text,
  internal_note text,
  supplier_message text,
  created_at timestamptz not null default now(),
  constraint content_report_events_action_check
    check (action in (
      'submitted',
      'start_investigation',
      'internal_note',
      'request_information',
      'keep_published',
      'hide_review',
      'restore_review',
      'resolve',
      'dismiss'
    )),
  constraint content_report_events_reason_len
    check (reason is null or char_length(reason) <= 2000),
  constraint content_report_events_internal_note_len
    check (internal_note is null or char_length(internal_note) <= 2000),
  constraint content_report_events_supplier_message_len
    check (supplier_message is null or char_length(supplier_message) <= 500)
);

create index if not exists content_report_events_report_created_idx
  on public.content_report_events (report_id, created_at asc);

alter table public.content_report_events enable row level security;
revoke all on table public.content_report_events from anon, authenticated;

comment on table public.content_report_events is
  'Admin moderation history for content reports. Internal notes are never exposed to suppliers or travelers.';

create or replace function public.content_report_is_unresolved(p_status text)
returns boolean
language sql
immutable
as $$
  select lower(btrim(coalesce(p_status, ''))) in ('open', 'submitted', 'under_review');
$$;

create or replace function public.content_report_public_reference()
returns text
language plpgsql
as $$
declare
  v_ref text;
  v_i integer := 0;
begin
  loop
    v_i := v_i + 1;
    v_ref := 'RR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (
      select 1 from public.content_reports where public_reference = v_ref
    );
    if v_i > 12 then
      raise exception 'reference_unavailable' using errcode = '40001';
    end if;
  end loop;
  return v_ref;
end;
$$;

update public.content_reports
set
  public_reference = coalesce(public_reference, public.content_report_public_reference()),
  status = case when status = 'open' then 'submitted' else status end,
  updated_at = coalesce(updated_at, created_at)
where public_reference is null
   or status = 'open';

update public.content_reports cr
set supplier_id = l.supplier_id
from public.reviews r
join public.listings l on l.id = r.listing_id
where cr.target_type = 'review'
  and cr.target_id = r.id
  and cr.supplier_id is null;

create or replace function public.submit_content_report(
  p_target_type text,
  p_target_id uuid,
  p_reason text,
  p_details text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_type text := lower(btrim(coalesce(p_target_type, '')));
  v_reason text := lower(btrim(coalesce(p_reason, '')));
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_id uuid;
  v_visible boolean := false;
  v_supplier uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_target_id is null then
    raise exception 'invalid_target' using errcode = '22023';
  end if;
  if v_type not in ('review', 'listing', 'message', 'supplier') then
    raise exception 'invalid_target_type' using errcode = '22023';
  end if;
  if v_reason not in (
    'spam', 'fake', 'abusive', 'harassment', 'irrelevant', 'other',
    'offensive', 'personal_info', 'unrelated', 'fraudulent',
    'misleading', 'blackmail', 'conflict_of_interest'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if v_details is not null and char_length(v_details) > 2000 then
    raise exception 'invalid_details' using errcode = '22023';
  end if;

  if v_type = 'review' then
    select exists (
      select 1
      from public.reviews r
      join public.listings l on l.id = r.listing_id
      where r.id = p_target_id
        and (
          (r.hidden_at is null and l.status = 'published')
          or public.is_supplier_account_side(l.supplier_id)
        )
    ), (
      select l.supplier_id
      from public.reviews r
      join public.listings l on l.id = r.listing_id
      where r.id = p_target_id
    )
    into v_visible, v_supplier;
  elsif v_type = 'listing' then
    select exists (
      select 1 from public.listings l
      where l.id = p_target_id and l.status = 'published'
    ) into v_visible;
  elsif v_type = 'message' then
    select exists (
      select 1 from public.booking_messages m
      where m.id = p_target_id and public.is_booking_party(m.booking_id)
    ) into v_visible;
  elsif v_type = 'supplier' then
    select exists (
      select 1 from public.supplier_profiles sp where sp.id = p_target_id
    ) into v_visible;
  end if;

  if not v_visible then
    raise exception 'target_not_found' using errcode = 'P0002';
  end if;

  select id into v_id
  from public.content_reports
  where reporter_user_id = v_uid
    and target_type = v_type
    and target_id = p_target_id
    and public.content_report_is_unresolved(status)
  limit 1;

  if v_id is not null then
    update public.content_reports
    set reason = v_reason,
        details = v_details,
        updated_at = now()
    where id = v_id;
    return v_id;
  end if;

  insert into public.content_reports (
    reporter_user_id,
    target_type,
    target_id,
    reason,
    details,
    status,
    public_reference,
    supplier_id
  )
  values (
    v_uid,
    v_type,
    p_target_id,
    v_reason,
    v_details,
    'submitted',
    public.content_report_public_reference(),
    v_supplier
  )
  returning id into v_id;

  insert into public.content_report_events (report_id, actor_user_id, action, reason)
  values (v_id, v_uid, 'submitted', v_reason);

  return v_id;
end;
$$;

drop function if exists public.supplier_report_review(uuid, uuid, text, text);

create or replace function public.supplier_report_review(
  p_supplier_id uuid,
  p_review_id uuid,
  p_reason text,
  p_details text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := lower(btrim(coalesce(p_reason, '')));
  v_details text := btrim(coalesce(p_details, ''));
  v_id uuid;
  v_ref text;
  v_existing uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.supplier_owns_review(p_supplier_id, p_review_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if v_reason not in (
    'misleading', 'unrelated', 'offensive', 'harassment', 'personal_info',
    'spam', 'fraudulent', 'blackmail', 'conflict_of_interest', 'other'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if char_length(v_details) < 20 then
    raise exception 'details_required' using errcode = '22023';
  end if;
  if char_length(v_details) > 500 then
    raise exception 'invalid_details' using errcode = '22023';
  end if;

  select id into v_existing
  from public.content_reports
  where target_type = 'review'
    and target_id = p_review_id
    and reporter_user_id = auth.uid()
    and public.content_report_is_unresolved(status)
  limit 1;

  if v_existing is not null then
    raise exception 'duplicate_report' using errcode = '23505';
  end if;

  insert into public.content_reports (
    reporter_user_id,
    target_type,
    target_id,
    reason,
    details,
    status,
    public_reference,
    supplier_id
  )
  values (
    auth.uid(),
    'review',
    p_review_id,
    v_reason,
    v_details,
    'submitted',
    public.content_report_public_reference(),
    p_supplier_id
  )
  returning id, public_reference into v_id, v_ref;

  insert into public.content_report_events (report_id, actor_user_id, action, reason)
  values (v_id, auth.uid(), 'submitted', v_reason);

  return jsonb_build_object(
    'id', v_id,
    'public_reference', v_ref,
    'status', 'submitted'
  );
exception
  when unique_violation then
    raise exception 'duplicate_report' using errcode = '23505';
end;
$$;

revoke all on function public.supplier_report_review(uuid, uuid, text, text) from public, anon;
grant execute on function public.supplier_report_review(uuid, uuid, text, text) to authenticated;

create or replace function public.supplier_get_review_report(
  p_supplier_id uuid,
  p_review_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.content_reports%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.supplier_owns_review(p_supplier_id, p_review_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select *
  into v_row
  from public.content_reports
  where target_type = 'review'
    and target_id = p_review_id
    and reporter_user_id = auth.uid()
  order by created_at desc
  limit 1;

  if v_row.id is null then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'public_reference', v_row.public_reference,
    'reason', v_row.reason,
    'details', v_row.details,
    'status', case when v_row.status = 'open' then 'submitted' else v_row.status end,
    'created_at', v_row.created_at,
    'resolved_at', v_row.resolved_at,
    'resolution_action', v_row.resolution_action,
    'supplier_resolution_message', v_row.supplier_resolution_message
  );
end;
$$;

revoke all on function public.supplier_get_review_report(uuid, uuid) from public, anon;
grant execute on function public.supplier_get_review_report(uuid, uuid) to authenticated;

drop function if exists public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid);

create or replace function public.supplier_list_reviews(
  p_supplier_id uuid,
  p_listing_id uuid default null,
  p_option_label text default null,
  p_rating integer default null,
  p_reply text default 'all',
  p_comments_only boolean default false,
  p_from date default null,
  p_to date default null,
  p_search text default null,
  p_sort text default 'newest',
  p_limit integer default 20,
  p_offset integer default 0,
  p_highlight_id uuid default null,
  p_unread_only boolean default false,
  p_reported_only boolean default false,
  p_rating_only boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_reply text := lower(btrim(coalesce(p_reply, 'all')));
  v_sort text := lower(btrim(coalesce(p_sort, 'newest')));
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_option text := nullif(btrim(coalesce(p_option_label, '')), '');
  v_total integer := 0;
  v_overview jsonb;
  v_rows jsonb;
  v_listings jsonb;
  v_options jsonb;
  v_highlight_offset integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_supplier_account_side(p_supplier_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if v_reply not in ('all', 'unreplied', 'replied') then
    v_reply := 'all';
  end if;
  if v_sort not in ('newest', 'oldest', 'highest', 'lowest') then
    v_sort := 'newest';
  end if;
  if p_rating is not null and (p_rating < 1 or p_rating > 5) then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;

  with owned as (
    select
      r.id,
      r.listing_id,
      r.user_id,
      case when b.id is not null then r.booking_id else null end as booking_id,
      r.guest_name,
      r.is_anonymous,
      r.rating,
      r.title,
      r.comment,
      r.images,
      r.created_at,
      r.hidden_at,
      l.title as listing_title,
      l.image as listing_image,
      case
        when coalesce(l.listing_extras->>'inventoryFamily', '') = 'stay' then 'stay'
        when coalesce(l.listing_extras->>'inventoryFamily', '') = 'rental' then 'rental'
        else 'tour'
      end as listing_family,
      b.guest_name as booking_guest_name,
      b.public_reference as booking_reference,
      b.booking_date,
      b.guests as booking_guests,
      b.guest_breakdown as booking_guest_breakdown,
      public.review_option_label(b.purchase_snapshot) as option_label,
      rr.id as reply_id,
      rr.reply_text,
      rr.created_at as reply_created_at,
      rr.updated_at as reply_updated_at,
      (rd.review_id is null and r.hidden_at is null) as unread,
      exists (
        select 1 from public.content_reports cr
        where cr.target_type = 'review'
          and cr.target_id = r.id
          and cr.reporter_user_id = auth.uid()
      ) as reported_by_me,
      (
        select cr.public_reference
        from public.content_reports cr
        where cr.target_type = 'review'
          and cr.target_id = r.id
          and cr.reporter_user_id = auth.uid()
        order by cr.created_at desc
        limit 1
      ) as report_reference,
      (
        select case when cr.status = 'open' then 'submitted' else cr.status end
        from public.content_reports cr
        where cr.target_type = 'review'
          and cr.target_id = r.id
          and cr.reporter_user_id = auth.uid()
        order by cr.created_at desc
        limit 1
      ) as report_status
    from public.reviews r
    join public.listings l on l.id = r.listing_id
    left join public.bookings b
      on b.id = r.booking_id
     and b.listing_id = r.listing_id
    left join public.review_replies rr on rr.review_id = r.id
    left join public.supplier_review_reads rd
      on rd.supplier_id = p_supplier_id and rd.review_id = r.id
    where l.supplier_id = p_supplier_id
  ),
  overview_src as (
    select * from owned
  ),
  filtered as (
    select *
    from owned o
    where (p_listing_id is null or o.listing_id = p_listing_id)
      and (v_option is null or o.option_label = v_option)
      and (p_rating is null or o.rating = p_rating)
      and (
        v_reply = 'all'
        or (v_reply = 'unreplied' and public.review_has_written_feedback(o.title, o.comment) and o.reply_id is null)
        or (v_reply = 'replied' and o.reply_id is not null)
      )
      and (not coalesce(p_comments_only, false) or public.review_has_written_feedback(o.title, o.comment))
      and (not coalesce(p_rating_only, false) or not public.review_has_written_feedback(o.title, o.comment))
      and (not coalesce(p_unread_only, false) or o.unread)
      and (not coalesce(p_reported_only, false) or o.reported_by_me)
      and (p_from is null or o.created_at::date >= p_from)
      and (p_to is null or o.created_at::date <= p_to)
      and (
        v_search is null
        or o.comment ilike '%' || v_search || '%'
        or coalesce(o.title, '') ilike '%' || v_search || '%'
        or coalesce(o.booking_reference, '') ilike '%' || v_search || '%'
        or coalesce(o.listing_title, '') ilike '%' || v_search || '%'
        or coalesce(o.guest_name, '') ilike '%' || v_search || '%'
        or coalesce(o.booking_guest_name, '') ilike '%' || v_search || '%'
      )
  ),
  ordered as (
    select
      f.*,
      row_number() over (
        order by
          case when v_sort = 'oldest' then f.created_at end asc,
          case when v_sort = 'highest' then f.rating end desc,
          case when v_sort = 'lowest' then f.rating end asc,
          case when v_sort = 'newest' or v_sort = 'highest' or v_sort = 'lowest' then f.created_at end desc,
          f.id
      ) as rn
    from filtered f
  )
  select
    jsonb_build_object(
      'count', (select count(*) from overview_src),
      'avg', (
        select case
          when count(*) = 0 then null
          else round(avg(rating)::numeric, 1)
        end
        from overview_src
      ),
      'awaiting', (
        select count(*) from overview_src
        where public.review_has_written_feedback(title, comment) and reply_id is null
      ),
      'written', (
        select count(*) from overview_src
        where public.review_has_written_feedback(title, comment)
      ),
      'replied_written', (
        select count(*) from overview_src
        where public.review_has_written_feedback(title, comment) and reply_id is not null
      ),
      'unread', (
        select count(*) from overview_src where unread
      ),
      'dist', jsonb_build_array(
        (select count(*) from overview_src where rating = 1),
        (select count(*) from overview_src where rating = 2),
        (select count(*) from overview_src where rating = 3),
        (select count(*) from overview_src where rating = 4),
        (select count(*) from overview_src where rating = 5)
      )
    ),
    (select count(*)::integer from filtered),
    coalesce((
      select jsonb_agg(to_jsonb(page_row) - 'rn' order by page_row.rn)
      from (
        select * from ordered
        where rn > v_offset and rn <= v_offset + v_limit
      ) page_row
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'image', l.image) order by l.title)
      from public.listings l
      where l.supplier_id = p_supplier_id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(distinct opt order by opt)
      from (
        select option_label as opt from owned where option_label is not null
      ) s
    ), '[]'::jsonb),
    (
      select ((rn - 1) / v_limit) * v_limit
      from ordered
      where p_highlight_id is not null and id = p_highlight_id
      limit 1
    )
  into v_overview, v_total, v_rows, v_listings, v_options, v_highlight_offset;

  if p_highlight_id is not null and coalesce(p_offset, 0) = 0 and v_highlight_offset is not null and v_highlight_offset <> v_offset then
    v_offset := v_highlight_offset;
    with owned as (
      select
        r.id,
        r.listing_id,
        r.user_id,
        case when b.id is not null then r.booking_id else null end as booking_id,
        r.guest_name,
        r.is_anonymous,
        r.rating,
        r.title,
        r.comment,
        r.images,
        r.created_at,
        r.hidden_at,
        l.title as listing_title,
        l.image as listing_image,
        case
          when coalesce(l.listing_extras->>'inventoryFamily', '') = 'stay' then 'stay'
          when coalesce(l.listing_extras->>'inventoryFamily', '') = 'rental' then 'rental'
          else 'tour'
        end as listing_family,
        b.guest_name as booking_guest_name,
        b.public_reference as booking_reference,
        b.booking_date,
        b.guests as booking_guests,
        b.guest_breakdown as booking_guest_breakdown,
        public.review_option_label(b.purchase_snapshot) as option_label,
        rr.id as reply_id,
        rr.reply_text,
        rr.created_at as reply_created_at,
        rr.updated_at as reply_updated_at,
        (rd.review_id is null and r.hidden_at is null) as unread,
        exists (
          select 1 from public.content_reports cr
          where cr.target_type = 'review'
            and cr.target_id = r.id
            and cr.reporter_user_id = auth.uid()
        ) as reported_by_me,
        (
          select cr.public_reference
          from public.content_reports cr
          where cr.target_type = 'review'
            and cr.target_id = r.id
            and cr.reporter_user_id = auth.uid()
          order by cr.created_at desc
          limit 1
        ) as report_reference,
        (
          select case when cr.status = 'open' then 'submitted' else cr.status end
          from public.content_reports cr
          where cr.target_type = 'review'
            and cr.target_id = r.id
            and cr.reporter_user_id = auth.uid()
          order by cr.created_at desc
          limit 1
        ) as report_status
      from public.reviews r
      join public.listings l on l.id = r.listing_id
      left join public.bookings b
        on b.id = r.booking_id
       and b.listing_id = r.listing_id
      left join public.review_replies rr on rr.review_id = r.id
      left join public.supplier_review_reads rd
        on rd.supplier_id = p_supplier_id and rd.review_id = r.id
      where l.supplier_id = p_supplier_id
    ),
    filtered as (
      select *
      from owned o
      where (p_listing_id is null or o.listing_id = p_listing_id)
        and (v_option is null or o.option_label = v_option)
        and (p_rating is null or o.rating = p_rating)
        and (
          v_reply = 'all'
          or (v_reply = 'unreplied' and public.review_has_written_feedback(o.title, o.comment) and o.reply_id is null)
          or (v_reply = 'replied' and o.reply_id is not null)
        )
        and (not coalesce(p_comments_only, false) or public.review_has_written_feedback(o.title, o.comment))
        and (not coalesce(p_rating_only, false) or not public.review_has_written_feedback(o.title, o.comment))
        and (not coalesce(p_unread_only, false) or o.unread)
        and (not coalesce(p_reported_only, false) or o.reported_by_me)
        and (p_from is null or o.created_at::date >= p_from)
        and (p_to is null or o.created_at::date <= p_to)
        and (
          v_search is null
          or o.comment ilike '%' || v_search || '%'
          or coalesce(o.title, '') ilike '%' || v_search || '%'
          or coalesce(o.booking_reference, '') ilike '%' || v_search || '%'
          or coalesce(o.listing_title, '') ilike '%' || v_search || '%'
          or coalesce(o.guest_name, '') ilike '%' || v_search || '%'
          or coalesce(o.booking_guest_name, '') ilike '%' || v_search || '%'
        )
    ),
    ordered as (
      select
        f.*,
        row_number() over (
          order by
            case when v_sort = 'oldest' then f.created_at end asc,
            case when v_sort = 'highest' then f.rating end desc,
            case when v_sort = 'lowest' then f.rating end asc,
            case when v_sort = 'newest' or v_sort = 'highest' or v_sort = 'lowest' then f.created_at end desc,
            f.id
        ) as rn
      from filtered f
    )
    select coalesce((
      select jsonb_agg(to_jsonb(page_row) - 'rn' order by page_row.rn)
      from (
        select * from ordered
        where rn > v_offset and rn <= v_offset + v_limit
      ) page_row
    ), '[]'::jsonb)
    into v_rows;
  end if;

  return jsonb_build_object(
    'overview', v_overview,
    'filtered_count', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'rows', v_rows,
    'listings', v_listings,
    'options', v_options
  );
end;
$$;

revoke all on function public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid, boolean, boolean, boolean) from public, anon;
grant execute on function public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid, boolean, boolean, boolean) to authenticated;

comment on function public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid, boolean, boolean, boolean) is
  'Partner Reviews workspace: ownership-checked listing. Booking references are returned only for bookings on the same listing.';

revoke all on function public.content_report_is_unresolved(text) from public, anon;
revoke all on function public.content_report_public_reference() from public, anon, authenticated;
grant execute on function public.content_report_is_unresolved(text) to authenticated;

create unique index if not exists supplier_activity_notifications_review_report_resolved_uidx
  on public.supplier_activity_notifications (supplier_id, review_id)
  where event_type = 'review_report_resolved' and review_id is not null;
