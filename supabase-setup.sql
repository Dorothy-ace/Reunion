-- Run this in the Supabase SQL editor for the project used by supabase-client.js.
-- Authenticated members can read profiles and shared progress. Role changes and
-- progress writes are restricted to the configured treasurer account by email.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null unique,
  phone text,
  role text not null default 'Member',
  assigned_role text,
  last_seen_at timestamptz
);

-- Bring an already existing profiles table up to the same shape.
alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists role text default 'Member';
alter table public.profiles add column if not exists assigned_role text;
alter table public.profiles add column if not exists last_seen_at timestamptz;

alter table public.profiles enable row level security;
grant select, insert, update on public.profiles to authenticated;
revoke all on public.profiles from anon;
drop policy if exists "Authenticated users can read profiles" on public.profiles;
create policy "Authenticated users can read profiles" on public.profiles
  for select to authenticated using (true);
drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile" on public.profiles
  for insert to authenticated with check (auth.uid() = id);
drop policy if exists "Users update own profile or treasurer updates roles" on public.profiles;
create policy "Users update own profile or treasurer updates roles" on public.profiles
  for update to authenticated using (auth.uid() = id or lower(auth.jwt() ->> 'email') = 'otienodorothy945@gmail.com')
  with check (auth.uid() = id or lower(auth.jwt() ->> 'email') = 'otienodorothy945@gmail.com');

create table if not exists public.site_progress (
  id text primary key,
  label text not null,
  done boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.site_progress enable row level security;
grant select, insert, update, delete on public.site_progress to authenticated;
revoke all on public.site_progress from anon;
drop policy if exists "Authenticated users can read site progress" on public.site_progress;
create policy "Authenticated users can read site progress" on public.site_progress
  for select to authenticated using (true);
drop policy if exists "Treasurer manages site progress" on public.site_progress;
create policy "Treasurer manages site progress" on public.site_progress
  for all to authenticated
  using (lower(auth.jwt() ->> 'email') = 'otienodorothy945@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'otienodorothy945@gmail.com');

alter table public.profiles replica identity full;
alter table public.site_progress replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.profiles;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.site_progress;
exception when duplicate_object then null;
end $$;
