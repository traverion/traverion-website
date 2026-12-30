-- Partner Reviews Center: unread state, reply delete, supplier reports,
-- and ownership-checked listing RPCs. Reuses public.reviews / review_replies /
-- content_reports. Does not change rating aggregates or verified-review rules.

-- -----------------------------------------------------------------------------
-- 1. Unread / read state (separate from reply status)
-- -----------------------------------------------------------------------------
create table if not exists public.supplier_review_reads (
  supplier_id uuid not null references auth.users (id) on delete cascade,
  review_id uuid not null references public.reviews (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (supplier_id, review_id)
);

create index if not exists supplier_review_reads_review_id_idx
  on public.supplier_review_reads (review_id);

comment on table public.supplier_review_reads is
  'Partner Reviews unread model. Missing row = unread. Independent of review_replies.';

alter table public.supplier_review_reads enable row level security;

revoke all on table public.supplier_review_reads from anon, authenticated;
grant select on table public.supplier_review_reads to authenticated;

drop policy if exists supplier_review_reads_select_own on public.supplier_review_reads;
create policy supplier_review_reads_select_own
  on public.supplier_review_reads
  for select
  to authenticated
  using (public.is_supplier_account_side(supplier_id));

-- Historical reviews must not flood the new unread badge.
insert into public.supplier_review_reads (supplier_id, review_id, read_at)
select l.supplier_id, r.id, coalesce(r.created_at, now())
from public.reviews r
join public.listings l on l.id = r.listing_id
on conflict (supplier_id, review_id) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Reply sanitization + editor delete
-- -----------------------------------------------------------------------------
alter table public.review_replies
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.sanitize_review_reply_text()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.reply_text := btrim(regexp_replace(coalesce(new.reply_text, ''), '<[^>]*>', '', 'g'));
  if new.reply_text = '' then
    raise exception 'reply_text_required' using errcode = '22023';
  end if;
  if char_length(new.reply_text) > 2000 then
    raise exception 'reply_text_too_long' using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists review_replies_sanitize on public.review_replies;
create trigger review_replies_sanitize
  before insert or update of reply_text on public.review_replies
  for each row
  execute function public.sanitize_review_reply_text();

grant delete on table public.review_replies to authenticated;

drop policy if exists "Suppliers can delete own reply" on public.review_replies;
create policy "Suppliers can delete own reply"
  on public.review_replies
  for delete
  to authenticated
  using (
    public.is_supplier_account_editor(review_replies.supplier_id)
    and exists (
      select 1
      from public.reviews r
      join public.listings l on l.id = r.listing_id
      where r.id = review_replies.review_id
        and l.supplier_id = review_replies.supplier_id
    )
  );

-- -----------------------------------------------------------------------------
-- 3. Content report reasons used by supplier reporting
-- -----------------------------------------------------------------------------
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
    'fraudulent'
  ));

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
    'offensive', 'personal_info', 'unrelated', 'fraudulent'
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
    ) into v_visible;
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

  insert into public.content_reports (
    reporter_user_id,
    target_type,
    target_id,
    reason,
    details,
    status
  )
  values (v_uid, v_type, p_target_id, v_reason, v_details, 'open')
  on conflict (reporter_user_id, target_type, target_id)
  do update set
    reason = excluded.reason,
    details = excluded.details,
    status = case
      when public.content_reports.status = 'open' then 'open'
      else public.content_reports.status
    end
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.submit_content_report(text, uuid, text, text) is
  'Authenticated reporter: create/update own open content report. Listing suppliers may report reviews on their own listings. Reporting never hides a review or changes ratings.';

-- -----------------------------------------------------------------------------
-- 4. Helpers
-- -----------------------------------------------------------------------------
create or replace function public.review_has_written_feedback(p_title text, p_comment text)
returns boolean
language sql
immutable
as $$
  select length(btrim(coalesce(p_title, ''))) > 0
      or length(btrim(coalesce(p_comment, ''))) > 0;
$$;

create or replace function public.review_option_label(p_snapshot jsonb)
returns text
language sql
immutable
as $$
  select nullif(btrim(coalesce(p_snapshot->>'optionLabel', '')), '');
$$;

create or replace function public.supplier_owns_review(p_supplier_id uuid, p_review_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_supplier_account_side(p_supplier_id)
    and exists (
      select 1
      from public.reviews r
      join public.listings l on l.id = r.listing_id
      where r.id = p_review_id
        and l.supplier_id = p_supplier_id
    );
$$;

revoke all on function public.supplier_owns_review(uuid, uuid) from public, anon;
grant execute on function public.supplier_owns_review(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Unread RPCs
-- -----------------------------------------------------------------------------
create or replace function public.supplier_unread_review_count(p_supplier_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_supplier_account_side(p_supplier_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select count(*)::integer into v_count
  from public.reviews r
  join public.listings l on l.id = r.listing_id
  left join public.supplier_review_reads rd
    on rd.supplier_id = p_supplier_id and rd.review_id = r.id
  where l.supplier_id = p_supplier_id
    and r.hidden_at is null
    and rd.review_id is null;

  return coalesce(v_count, 0);
end;
$$;

create or replace function public.supplier_mark_review_read(
  p_supplier_id uuid,
  p_review_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.supplier_owns_review(p_supplier_id, p_review_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  insert into public.supplier_review_reads (supplier_id, review_id, read_at)
  values (p_supplier_id, p_review_id, now())
  on conflict (supplier_id, review_id) do update set read_at = excluded.read_at;
end;
$$;

create or replace function public.supplier_mark_all_reviews_read(p_supplier_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_supplier_account_side(p_supplier_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  insert into public.supplier_review_reads (supplier_id, review_id, read_at)
  select p_supplier_id, r.id, now()
  from public.reviews r
  join public.listings l on l.id = r.listing_id
  left join public.supplier_review_reads rd
    on rd.supplier_id = p_supplier_id and rd.review_id = r.id
  where l.supplier_id = p_supplier_id
    and r.hidden_at is null
    and rd.review_id is null
  on conflict (supplier_id, review_id) do nothing;

  get diagnostics v_count = row_count;
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.supplier_unread_review_count(uuid) from public, anon;
revoke all on function public.supplier_mark_review_read(uuid, uuid) from public, anon;
revoke all on function public.supplier_mark_all_reviews_read(uuid) from public, anon;
grant execute on function public.supplier_unread_review_count(uuid) to authenticated;
grant execute on function public.supplier_mark_review_read(uuid, uuid) to authenticated;
grant execute on function public.supplier_mark_all_reviews_read(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Supplier report (requires explanation; does not hide or change rating)
-- -----------------------------------------------------------------------------
create or replace function public.supplier_report_review(
  p_supplier_id uuid,
  p_review_id uuid,
  p_reason text,
  p_details text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := lower(btrim(coalesce(p_reason, '')));
  v_details text := btrim(coalesce(p_details, ''));
  v_mapped text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.supplier_owns_review(p_supplier_id, p_review_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if v_reason not in ('offensive', 'spam', 'personal_info', 'unrelated', 'fraudulent', 'other') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if char_length(v_details) < 20 then
    raise exception 'details_required' using errcode = '22023';
  end if;
  if char_length(v_details) > 2000 then
    raise exception 'invalid_details' using errcode = '22023';
  end if;

  v_mapped := case v_reason
    when 'offensive' then 'offensive'
    when 'spam' then 'spam'
    when 'personal_info' then 'personal_info'
    when 'unrelated' then 'unrelated'
    when 'fraudulent' then 'fraudulent'
    else 'other'
  end;

  return public.submit_content_report('review', p_review_id, v_mapped, v_details);
end;
$$;

revoke all on function public.supplier_report_review(uuid, uuid, text, text) from public, anon;
grant execute on function public.supplier_report_review(uuid, uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Delete own reply (ownership + editor)
-- -----------------------------------------------------------------------------
create or replace function public.supplier_delete_review_reply(
  p_supplier_id uuid,
  p_review_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_supplier_account_editor(p_supplier_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not public.supplier_owns_review(p_supplier_id, p_review_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  delete from public.review_replies
  where review_id = p_review_id
    and supplier_id = p_supplier_id;
end;
$$;

revoke all on function public.supplier_delete_review_reply(uuid, uuid) from public, anon;
grant execute on function public.supplier_delete_review_reply(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Server-side Reviews workspace listing
-- -----------------------------------------------------------------------------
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
  p_highlight_id uuid default null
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
      r.booking_id,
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
        else 'tour'
      end as listing_family,
      b.guest_name as booking_guest_name,
      b.public_reference as booking_reference,
      b.booking_date,
      b.guests as booking_guests,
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
      ) as reported_by_me
    from public.reviews r
    join public.listings l on l.id = r.listing_id
    left join public.bookings b on b.id = r.booking_id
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

  -- If a highlight is requested and the caller did not pin an offset, jump to that page.
  if p_highlight_id is not null and coalesce(p_offset, 0) = 0 and v_highlight_offset is not null and v_highlight_offset <> v_offset then
    v_offset := v_highlight_offset;
    with owned as (
      select
        r.id,
        r.listing_id,
        r.user_id,
        r.booking_id,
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
          else 'tour'
        end as listing_family,
        b.guest_name as booking_guest_name,
        b.public_reference as booking_reference,
        b.booking_date,
        b.guests as booking_guests,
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
        ) as reported_by_me
      from public.reviews r
      join public.listings l on l.id = r.listing_id
      left join public.bookings b on b.id = r.booking_id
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

revoke all on function public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid) from public, anon;
grant execute on function public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid) to authenticated;

comment on function public.supplier_list_reviews(uuid, uuid, text, integer, text, boolean, date, date, text, text, integer, integer, uuid) is
  'Partner Reviews workspace: ownership-checked, server-side filtered and paginated listing. Does not expose guest email or phone.';
