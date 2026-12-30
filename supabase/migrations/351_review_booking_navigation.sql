-- Review ↔ booking navigation for Partner Reviews Center.
-- Reuses reviews.booking_id. Does not change rating aggregates or public review payloads.

create or replace function public.supplier_owns_booking(p_supplier_id uuid, p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_supplier_account_side(p_supplier_id)
    and exists (
      select 1
      from public.bookings b
      join public.listings l on l.id = b.listing_id
      where b.id = p_booking_id
        and l.supplier_id = p_supplier_id
    );
$$;

revoke all on function public.supplier_owns_booking(uuid, uuid) from public, anon;
grant execute on function public.supplier_owns_booking(uuid, uuid) to authenticated;

create or replace function public.supplier_review_for_booking(
  p_supplier_id uuid,
  p_booking_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.supplier_owns_booking(p_supplier_id, p_booking_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', r.id,
    'listing_id', r.listing_id,
    'booking_id', r.booking_id,
    'rating', r.rating,
    'title', r.title,
    'comment', r.comment,
    'created_at', r.created_at,
    'is_anonymous', r.is_anonymous,
    'hidden_at', r.hidden_at,
    'reply_text', rr.reply_text,
    'reply_created_at', rr.created_at
  )
  into v_row
  from public.reviews r
  join public.bookings b on b.id = r.booking_id and b.listing_id = r.listing_id
  join public.listings l on l.id = r.listing_id
  left join public.review_replies rr on rr.review_id = r.id
  where r.booking_id = p_booking_id
    and l.supplier_id = p_supplier_id
  order by r.created_at desc
  limit 1;

  return v_row;
end;
$$;

revoke all on function public.supplier_review_for_booking(uuid, uuid) from public, anon;
grant execute on function public.supplier_review_for_booking(uuid, uuid) to authenticated;

comment on function public.supplier_review_for_booking(uuid, uuid) is
  'Owning supplier lookup of the review attached to a booking via reviews.booking_id. Omits guest contact details and admin notes.';

-- Tighten Reviews workspace booking enrichment: only join bookings that belong
-- to the same listing as the review. Unauthorized associations stay unlinked.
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
  'Partner Reviews workspace: ownership-checked listing. Booking references are returned only for bookings on the same listing.';
