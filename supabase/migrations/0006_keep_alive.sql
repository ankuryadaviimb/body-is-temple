-- Temple: a daily keep-alive for the free plan, which pauses a project after 7 days without use.
-- Vercel Cron calls this as the anonymous role. It runs one real query and returns 1: no table,
-- no data, nothing anyone can learn from it.
create or replace function public.keep_alive()
returns integer
language sql
stable
security invoker
set search_path = ''
as $$ select 1 $$;

revoke all on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon;

-- Let the API see the new function right away.
notify pgrst, 'reload schema';
