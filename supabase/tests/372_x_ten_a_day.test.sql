-- 20270210010000 (owner, 2026-11-30): X takes 10 posts a day at ten default times 90 minutes apart; the other platforms
-- keep a 3-hour gap; a week plan keeps slots up to 9.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(8);

select ok(not has_function_privilege('authenticated', 'public.schedule_gap(text)', 'execute'), 'the gap is internal');
select is(public.schedule_gap('x'), interval '90 minutes', 'X: 90 minutes between two posts');
select is(public.schedule_gap('threads'), interval '3 hours', 'Threads keeps three hours');

insert into auth.users (id, email) values ('e3720000-0000-4000-8000-00000000000a', 'x-ten@test.local');
update public.profiles set plan = 'starter', timezone = 'UTC' where id = 'e3720000-0000-4000-8000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3720000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.save_posting_plan('{"text":{"x":10,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'::jsonb) $$,
  'ten on X saves');
reset role;
select is(public.schedule_day_cap('e3720000-0000-4000-8000-00000000000a', 'x'), 10, 'a plan of ten: ten a day');

-- A ten-a-day week keeps every slot.
insert into public.cmo_runs (id, user_id, kind, status) values
  ('e3721000-0000-4000-8000-00000000000a', 'e3720000-0000-4000-8000-00000000000a', 'plan_week', 'running');
select is(public.cmo_plan_week('e3720000-0000-4000-8000-00000000000a', 'e3721000-0000-4000-8000-00000000000a',
  (select jsonb_agg(jsonb_build_object('department', 'post', 'platform', 'X', 'targets', jsonb_build_array('x'), 'slot', s,
            'day', current_date + 1 + d, 'idea', 'Post ' || d || '/' || s, 'reason', 'r'))
     from generate_series(0, 6) d, generate_series(0, 9) s)), 70, 'a week of ten posts a day fits');
select is((select count(distinct body->>'slot')::int from public.content_items
  where user_id = 'e3720000-0000-4000-8000-00000000000a' and department = 'post'), 10, 'slots 0 to 9 are kept');

-- The picker fills a day with ten times before moving on.
select is((select count(distinct t)::int from unnest(public.schedule_candidate_times('e3720000-0000-4000-8000-00000000000a', 'x')) t), 10,
  'ten candidate times a day on X');

select * from finish();
rollback;
