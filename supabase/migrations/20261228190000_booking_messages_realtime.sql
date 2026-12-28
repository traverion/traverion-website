-- Partner Inbox unread badge listens for new and newly read booking messages.
-- RLS on booking_messages still limits each subscriber to conversations they belong to.

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'booking_messages'
  ) then
    execute 'alter publication supabase_realtime add table public.booking_messages';
  end if;
end $$;
