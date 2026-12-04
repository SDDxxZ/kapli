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
grant select on public.eyedrops_data to service_role;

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

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  time_zone text not null,
  hide_name boolean not null default false,
  created_at timestamptz not null default now(),
  constraint push_subscriptions_user_endpoint_unique unique (user_id, endpoint)
);

alter table public.push_subscriptions enable row level security;

drop policy if exists "Users can read their own push subscriptions" on public.push_subscriptions;
create policy "Users can read their own push subscriptions"
  on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own push subscriptions" on public.push_subscriptions;
create policy "Users can insert their own push subscriptions"
  on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own push subscriptions" on public.push_subscriptions;
create policy "Users can update their own push subscriptions"
  on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own push subscriptions" on public.push_subscriptions;
create policy "Users can delete their own push subscriptions"
  on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;
revoke all on public.push_subscriptions from public, anon;
grant select, insert, update, delete on public.push_subscriptions to service_role;

create table if not exists public.push_reminder_deliveries (
  subscription_id uuid not null references public.push_subscriptions (id) on delete cascade,
  slot_key text not null,
  status text not null check (status in ('sending', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (subscription_id, slot_key)
);

alter table public.push_reminder_deliveries enable row level security;
revoke all on public.push_reminder_deliveries from public, anon, authenticated;
grant select, insert, update, delete on public.push_reminder_deliveries to service_role;

create or replace function public.claim_push_reminder(p_subscription_id uuid, p_slot_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required';
  end if;

  insert into public.push_reminder_deliveries (subscription_id, slot_key, status)
  values (p_subscription_id, p_slot_key, 'sending')
  on conflict (subscription_id, slot_key) do nothing;

  if found then
    return true;
  end if;

  update public.push_reminder_deliveries
    set status = 'sending', updated_at = now()
    where subscription_id = p_subscription_id
      and slot_key = p_slot_key
      and status = 'failed';

  return found;
end;
$$;

revoke all on function public.claim_push_reminder(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_push_reminder(uuid, text) to service_role;
