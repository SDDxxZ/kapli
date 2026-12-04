create table if not exists public.eyedrops_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{"drops":[],"logs":[]}'::jsonb,
  version bigint not null default 0 check (version >= 0),
  updated_at timestamptz not null default now(),
  constraint eyedrops_data_shape check (
    jsonb_typeof(data) is not distinct from 'object'
    and jsonb_typeof(data -> 'drops') is not distinct from 'array'
    and jsonb_typeof(data -> 'logs') is not distinct from 'array'
  )
);

alter table public.eyedrops_data enable row level security;

drop policy if exists "Users can read their own eyedrops data" on public.eyedrops_data;
create policy "Users can read their own eyedrops data"
  on public.eyedrops_data for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own eyedrops data" on public.eyedrops_data;
create policy "Users can insert their own eyedrops data"
  on public.eyedrops_data for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own eyedrops data" on public.eyedrops_data;
create policy "Users can update their own eyedrops data"
  on public.eyedrops_data for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.eyedrops_data to authenticated;
revoke all on public.eyedrops_data from public, anon;

create or replace function public.save_eyedrops(p_data jsonb, p_expected_version bigint)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_version bigint;
  current_data jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_expected_version is null or p_expected_version < 0
    or jsonb_typeof(p_data) is distinct from 'object'
    or jsonb_typeof(p_data -> 'drops') is distinct from 'array'
    or jsonb_typeof(p_data -> 'logs') is distinct from 'array' then
    raise exception 'Invalid eyedrops data or version';
  end if;

  insert into public.eyedrops_data (user_id)
  values (auth.uid())
  on conflict (user_id) do nothing;

  select version, data
    into current_version, current_data
    from public.eyedrops_data
    where user_id = auth.uid()
    for update;

  if current_version <> p_expected_version then
    return jsonb_build_object(
      'conflict', true,
      'data', current_data,
      'version', current_version
    );
  end if;

  update public.eyedrops_data
    set data = p_data, version = current_version + 1, updated_at = now()
    where user_id = auth.uid();

  return jsonb_build_object(
    'conflict', false,
    'data', p_data,
    'version', current_version + 1
  );
end;
$$;

revoke all on function public.save_eyedrops(jsonb, bigint) from public, anon;
grant execute on function public.save_eyedrops(jsonb, bigint) to authenticated;
