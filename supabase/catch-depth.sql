-- FishZone: optional water depth on catches. Run after hidden-spots.sql. Safe to run again.
alter table public.catches add column if not exists depth_m numeric(5,1) check (depth_m is null or (depth_m > 0 and depth_m <= 3000));
-- The feed also blanks the depth of other people's hidden catches, because it could reveal the spot.
create or replace view public.catches_feed with (security_barrier = true, security_invoker = false) as
  select id, user_id,
         case when hide_spot and user_id is distinct from auth.uid() then null else spot end as spot,
         species, kg, cm, method, water, note, photo_path, hide_spot, caught_at, created_at,
         case when hide_spot and user_id is distinct from auth.uid() then null else depth_m end as depth_m
  from public.catches;
revoke all on public.catches_feed from public, anon, authenticated;
grant select on public.catches_feed to anon, authenticated;
notify pgrst, 'reload schema';
