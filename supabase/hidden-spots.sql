-- FishZone: keep hidden spots private. Paste into Supabase, SQL Editor, New query, then Run. Safe to run again.
begin;
-- The table itself: hidden catches can only be read directly by the angler who logged them.
drop policy if exists "catches are public" on public.catches;
drop policy if exists "read open or own catches" on public.catches;
create policy "read open or own catches" on public.catches for select using (not hide_spot or auth.uid() = user_id);

-- The feed: shows every catch, but blanks the spot of other people's hidden catches.
drop view if exists public.catches_feed;
create view public.catches_feed with (security_barrier = true, security_invoker = false) as
  select id, user_id,
         case when hide_spot and user_id is distinct from auth.uid() then null else spot end as spot,
         species, kg, cm, method, water, note, photo_path, hide_spot, caught_at, created_at
  from public.catches;
-- Read only: nobody can change catches through the feed.
revoke all on public.catches_feed from public, anon, authenticated;
grant select on public.catches_feed to anon, authenticated;
commit;
notify pgrst, 'reload schema';
