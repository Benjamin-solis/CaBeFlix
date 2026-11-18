-- CaBeFlix shared households, library titles, and per-member progress.
-- Run once in Supabase SQL Editor before enabling account sync.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Usuario',
  updated_at timestamptz not null default now()
);

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 48),
  invite_code text not null unique,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id),
  unique (user_id)
);

create table if not exists public.library_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  tmdb_id bigint not null,
  media_type text not null check (media_type in ('movie', 'tv')),
  kind text not null check (kind in ('Película', 'Serie', 'Anime')),
  name text not null,
  year integer,
  poster_path text,
  description text not null default '',
  genres text[] not null default '{}',
  external_rating numeric(4, 2) not null default 0,
  total_episodes integer not null default 0,
  seasons jsonb not null default '[]'::jsonb,
  added_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (household_id, tmdb_id, media_type),
  unique (id, household_id)
);

create table if not exists public.member_progress (
  item_id uuid not null,
  household_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'Para ver' check (status in ('Para ver', 'Viendo', 'Terminada')),
  platform text not null default '',
  personal_rating numeric(3, 1) check (personal_rating is null or personal_rating between 1 and 10),
  current_season integer not null default 0 check (current_season >= 0),
  current_episode integer not null default 1 check (current_episode >= 1),
  updated_at timestamptz not null default now(),
  primary key (item_id, user_id),
  foreign key (item_id, household_id) references public.library_items(id, household_id) on delete cascade
);

-- Private per-account settings, such as the user's TMDB application token.
create table if not exists public.private_user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tmdb_read_token text,
  updated_at timestamptz not null default now()
);

create index if not exists household_members_user_idx on public.household_members(user_id);
create index if not exists library_items_household_created_idx on public.library_items(household_id, created_at desc);
create index if not exists member_progress_household_idx on public.member_progress(household_id, user_id);

create or replace function public.is_household_member(target_household uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = target_household and m.user_id = auth.uid()
  );
$$;

create or replace function public.shares_household_with(target_user uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.household_members mine
    join public.household_members theirs using (household_id)
    where mine.user_id = auth.uid() and theirs.user_id = target_user
  );
$$;

create or replace function public.create_household(p_name text default 'Benja & Cata')
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
  new_household uuid;
  clean_name text := coalesce(nullif(trim(p_name), ''), 'Benja & Cata');
begin
  if caller is null then raise exception 'Debes iniciar sesión.'; end if;
  if exists (select 1 from public.household_members where user_id = caller) then
    raise exception 'Esta cuenta ya pertenece a una biblioteca compartida.';
  end if;
  insert into public.profiles (id, display_name)
  values (caller, coalesce(nullif(auth.jwt() -> 'user_metadata' ->> 'display_name', ''), 'Usuario'))
  on conflict (id) do nothing;
  insert into public.households (name, invite_code, created_by)
  values (left(clean_name, 48), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), caller)
  returning id into new_household;
  insert into public.household_members (household_id, user_id, role)
  values (new_household, caller, 'owner');
  return new_household;
end;
$$;

create or replace function public.join_household(p_invite_code text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
  target_household uuid;
begin
  if caller is null then raise exception 'Debes iniciar sesión.'; end if;
  select id into target_household from public.households
  where invite_code = upper(trim(p_invite_code));
  if target_household is null then raise exception 'El código no existe o ya no está vigente.'; end if;
  if exists (select 1 from public.household_members where user_id = caller and household_id <> target_household) then
    raise exception 'Esta cuenta ya pertenece a otra biblioteca compartida.';
  end if;
  insert into public.profiles (id, display_name)
  values (caller, coalesce(nullif(auth.jwt() -> 'user_metadata' ->> 'display_name', ''), 'Usuario'))
  on conflict (id) do nothing;
  insert into public.household_members (household_id, user_id, role)
  values (target_household, caller, 'member')
  on conflict (household_id, user_id) do nothing;
  return target_household;
end;
$$;

create or replace function public.remove_household_item(p_item_id uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  target_household uuid;
begin
  select household_id into target_household
  from public.library_items where id = p_item_id;
  if target_household is null or not public.is_household_member(target_household) then
    raise exception 'No tienes permiso para quitar este título.';
  end if;
  delete from public.member_progress
  where item_id = p_item_id and user_id = auth.uid();
  if not exists (select 1 from public.member_progress where item_id = p_item_id) then
    delete from public.library_items where id = p_item_id;
  end if;
end;
$$;

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.library_items enable row level security;
alter table public.member_progress enable row level security;
alter table public.private_user_settings enable row level security;

drop policy if exists profiles_read_household on public.profiles;
create policy profiles_read_household on public.profiles for select to authenticated
using (id = auth.uid() or public.shares_household_with(id));
drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles for insert to authenticated
with check (id = auth.uid());
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists households_read_members on public.households;
create policy households_read_members on public.households for select to authenticated
using (public.is_household_member(id));

drop policy if exists household_members_read_members on public.household_members;
create policy household_members_read_members on public.household_members for select to authenticated
using (user_id = auth.uid() or public.is_household_member(household_id));

drop policy if exists library_items_read_members on public.library_items;
create policy library_items_read_members on public.library_items for select to authenticated
using (public.is_household_member(household_id));
drop policy if exists library_items_insert_members on public.library_items;
create policy library_items_insert_members on public.library_items for insert to authenticated
with check (public.is_household_member(household_id) and added_by = auth.uid());
drop policy if exists library_items_update_members on public.library_items;
create policy library_items_update_members on public.library_items for update to authenticated
using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));

drop policy if exists member_progress_read_members on public.member_progress;
create policy member_progress_read_members on public.member_progress for select to authenticated
using (public.is_household_member(household_id));
drop policy if exists member_progress_insert_self on public.member_progress;
create policy member_progress_insert_self on public.member_progress for insert to authenticated
with check (user_id = auth.uid() and public.is_household_member(household_id));
drop policy if exists member_progress_update_self on public.member_progress;
create policy member_progress_update_self on public.member_progress for update to authenticated
using (user_id = auth.uid() and public.is_household_member(household_id))
with check (user_id = auth.uid() and public.is_household_member(household_id));
drop policy if exists member_progress_delete_self on public.member_progress;
create policy member_progress_delete_self on public.member_progress for delete to authenticated
using (user_id = auth.uid() and public.is_household_member(household_id));

drop policy if exists private_user_settings_own on public.private_user_settings;
create policy private_user_settings_own on public.private_user_settings for all to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.profiles, public.households, public.household_members, public.library_items, public.member_progress from anon;
revoke all on public.private_user_settings from anon;
revoke all on public.households, public.household_members from authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.households, public.household_members to authenticated;
grant select, insert, update on public.library_items to authenticated;
grant select, insert, update, delete on public.member_progress to authenticated;
grant select, insert, update, delete on public.private_user_settings to authenticated;

revoke all on function public.is_household_member(uuid) from public, anon;
revoke all on function public.shares_household_with(uuid) from public, anon;
revoke all on function public.create_household(text) from public, anon;
revoke all on function public.join_household(text) from public, anon;
revoke all on function public.remove_household_item(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;
grant execute on function public.shares_household_with(uuid) to authenticated;
grant execute on function public.create_household(text) to authenticated;
grant execute on function public.join_household(text) to authenticated;
grant execute on function public.remove_household_item(uuid) to authenticated;
