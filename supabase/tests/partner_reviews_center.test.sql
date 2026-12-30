-- Partner Reviews Center ownership and unread model.
-- Run against a disposable database that already has listings, reviews, and 350.

do $$
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'supplier_review_reads'
  ) then
    raise exception 'supplier_review_reads missing';
  end if;
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'supplier_list_reviews'
  ) then
    raise exception 'supplier_list_reviews missing';
  end if;
end $$;
