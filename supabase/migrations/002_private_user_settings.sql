-- Run once in Supabase SQL Editor to sync each user's TMDB token across devices.
create table if not exists public.private_user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tmdb_read_token text,
  updated_at timestamptz not null default now()
);

alter table public.private_user_settings enable row level security;

drop policy if exists private_user_settings_own on public.private_user_settings;
create policy private_user_settings_own on public.private_user_settings for all to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.private_user_settings from anon;
grant select, insert, update, delete on public.private_user_settings to authenticated;
