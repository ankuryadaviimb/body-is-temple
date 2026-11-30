-- Temple: weigh-ins from Apple Health through an iPhone Shortcut.
--
-- A Shortcut runs outside the app, so it cannot use the sign-in cookie. Instead the person
-- creates an import key in Settings. Only its SHA-256 fingerprint is stored here (the key is
-- shown once on the phone), and the key can do exactly one thing: add weigh-ins for its
-- owner. It cannot read anything.

create table if not exists private.import_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_count integer
);
revoke all on private.import_keys from public, anon, authenticated;

-- Signed-in owner: set (or replace) the key fingerprint.
create or replace function public.set_import_key(p_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'bad key'; end if;
  insert into private.import_keys (user_id, key_hash) values (auth.uid(), p_hash)
  on conflict (user_id) do update set key_hash = excluded.key_hash, created_at = now(), last_used_at = null, last_count = null;
end;
$$;

-- Signed-in owner: remove the key, so the Shortcut stops working.
create or replace function public.revoke_import_key()
returns void
language sql
security definer
set search_path = ''
as $$ delete from private.import_keys where user_id = auth.uid(); $$;

-- Signed-in owner: when the key was made and last used.
create or replace function public.import_key_status()
returns table (created_at timestamptz, last_used_at timestamptz, last_count integer)
language sql
stable
security definer
set search_path = ''
as $$ select k.created_at, k.last_used_at, k.last_count from private.import_keys k where k.user_id = auth.uid(); $$;

-- Key holder: what the server needs to date the readings (owner id and time zone settings).
create or replace function public.health_import_context(p_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', k.user_id,
    'tz', coalesce(s.data ->> 'tz', 'UTC'),
    'day_start_hour', coalesce((s.data ->> 'day_start_hour')::int, 5)
  )
  from private.import_keys k
  left join public.settings s on s.user_id = k.user_id
  where k.key_hash = p_hash;
$$;

-- Key holder: add or update weigh-ins (source 'health'). Rows are built and checked by the
-- server; this checks again. A weigh-in deleted in the app stays deleted. The newest weight
-- also becomes the weight in settings, so targets follow the scale.
create or replace function public.health_import(p_hash text, p_rows jsonb, p_latest_kg numeric)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_count integer;
begin
  select k.user_id into v_user from private.import_keys k where k.key_hash = p_hash;
  if v_user is null then raise exception 'unknown key'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 3000 then raise exception 'bad rows'; end if;

  insert into public.events (id, user_id, kind, occurred_at, logical_day, source, payload, meta)
  select (r ->> 'id')::uuid, v_user, 'weigh_in', (r ->> 'occurred_at')::timestamptz, (r ->> 'logical_day')::date, 'health', r -> 'payload', '{}'::jsonb
  from jsonb_array_elements(p_rows) as r
  where jsonb_typeof(r -> 'payload') = 'object'
    and (r -> 'payload' ->> 'kg')::numeric between 25 and 300
    and not exists (
      select 1 from jsonb_object_keys(r -> 'payload') as key
      where key not in ('kg', 'body_fat_pct', 'lean_kg', 'bmi')
    )
  on conflict (id) do update
    set payload = excluded.payload, updated_at = now()
    where public.events.user_id = v_user
      and public.events.source = 'health'
      and public.events.deleted_at is null
      and public.events.payload is distinct from excluded.payload;
  get diagnostics v_count = row_count;

  if p_latest_kg between 25 and 300 then
    insert into public.settings (user_id, data) values (v_user, jsonb_build_object('weight_kg', p_latest_kg))
    on conflict (user_id) do update set data = jsonb_set(public.settings.data, '{weight_kg}', to_jsonb(p_latest_kg)), updated_at = now();
  end if;

  update private.import_keys set last_used_at = now(), last_count = v_count where user_id = v_user;
  return v_count;
end;
$$;

revoke all on function public.set_import_key(text) from public, anon;
revoke all on function public.revoke_import_key() from public, anon;
revoke all on function public.import_key_status() from public, anon;
revoke all on function public.health_import_context(text) from public;
revoke all on function public.health_import(text, jsonb, numeric) from public;
grant execute on function public.set_import_key(text) to authenticated;
grant execute on function public.revoke_import_key() to authenticated;
grant execute on function public.import_key_status() to authenticated;
grant execute on function public.health_import_context(text) to anon;
grant execute on function public.health_import(text, jsonb, numeric) to anon;

notify pgrst, 'reload schema';
