-- FishZone phase 3 database. Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again: it only creates what is missing.

-- Profiles: one row per signed-in angler (name shown in the feed)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Angler' check (char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public" on public.profiles for select using (true);
drop policy if exists "own profile insert" on public.profiles;
create policy "own profile insert" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles for update using (auth.uid() = id);

-- Create a profile automatically at sign-up (name from Google, or the part of the email before @)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1), 'Angler'), 40))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Catches: hidden spots are readable only by their owner (others use the catches_feed view); only the owner can add, change or delete
create table if not exists public.catches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  spot text not null,
  species text not null,
  kg numeric(6,2) check (kg is null or (kg >= 0 and kg <= 1000)),
  cm integer check (cm is null or (cm >= 0 and cm <= 1000)),
  method text,
  water text,
  note text check (note is null or char_length(note) <= 400),
  photo_path text,
  hide_spot boolean not null default false,
  caught_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists catches_caught_at on public.catches (caught_at desc);
alter table public.catches enable row level security;
drop policy if exists "catches are public" on public.catches;
drop policy if exists "read open or own catches" on public.catches;
create policy "read open or own catches" on public.catches for select using (not hide_spot or auth.uid() = user_id);
drop policy if exists "own catch insert" on public.catches;
create policy "own catch insert" on public.catches for insert with check (auth.uid() = user_id);
drop policy if exists "own catch update" on public.catches;
create policy "own catch update" on public.catches for update using (auth.uid() = user_id);
drop policy if exists "own catch delete" on public.catches;
create policy "own catch delete" on public.catches for delete using (auth.uid() = user_id);

alter table public.catches add column if not exists depth_m numeric(5,1) check (depth_m is null or (depth_m > 0 and depth_m <= 3000));

-- The feed: shows every catch, but blanks the spot and depth of other people's hidden catches.
drop view if exists public.catches_feed;
create view public.catches_feed with (security_barrier = true, security_invoker = false) as
  select id, user_id,
         case when hide_spot and user_id is distinct from auth.uid() then null else spot end as spot,
         species, kg, cm, method, water, note, photo_path, hide_spot, caught_at, created_at,
         case when hide_spot and user_id is distinct from auth.uid() then null else depth_m end as depth_m
  from public.catches;
-- Read only: nobody can change catches through the feed.
revoke all on public.catches_feed from public, anon, authenticated;
grant select on public.catches_feed to anon, authenticated;

-- Private pins: only the owner can see them
create table if not exists public.pins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  note text check (note is null or char_length(note) <= 120),
  lat double precision not null,
  lon double precision not null,
  created_at timestamptz not null default now()
);
alter table public.pins enable row level security;
drop policy if exists "own pins" on public.pins;
create policy "own pins" on public.pins for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Reports of inappropriate catches (read by the owner of the project in the dashboard)
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  catch_id uuid not null references public.catches(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason text check (reason is null or char_length(reason) <= 200),
  created_at timestamptz not null default now(),
  unique (catch_id, user_id)
);
alter table public.reports enable row level security;
drop policy if exists "own report insert" on public.reports;
create policy "own report insert" on public.reports for insert with check (auth.uid() = user_id);

-- AI scans: used to cap AI fish identification at 20 per person per day
create table if not exists public.ai_scans (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.ai_scans enable row level security;
drop policy if exists "own scans" on public.ai_scans;
create policy "own scans" on public.ai_scans for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Photo storage: anyone can view, each person uploads and deletes only in their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catch-photos', 'catch-photos', true, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
drop policy if exists "catch photos upload own folder" on storage.objects;
create policy "catch photos upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'catch-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "catch photos delete own" on storage.objects;
create policy "catch photos delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'catch-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Let the app reach the tables through the Data API (the rules above still decide who sees and changes what)
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.catches to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert, update, delete on public.catches to authenticated;
grant select, insert, update, delete on public.pins to authenticated;
grant insert on public.reports to authenticated;
grant select, insert on public.ai_scans to authenticated;
