-- 20270223020000: the calendar, goals and orders are dated where the founder is, not in UTC.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(9);

insert into auth.users (id, email) values
  ('e3900000-0000-4000-8000-00000000000a', 'east@test.local'),
  ('e3900000-0000-4000-8000-00000000000b', 'west@test.local');
-- 26 hours apart: whatever the time in UTC, the two are never on the same date.
update public.profiles set timezone = 'Etc/GMT-14', plan = 'starter' where id = 'e3900000-0000-4000-8000-00000000000a';
update public.profiles set timezone = 'Etc/GMT+12', plan = 'starter' where id = 'e3900000-0000-4000-8000-00000000000b';

create temp table d on commit drop as select
  public.user_today('e3900000-0000-4000-8000-00000000000a') as east,
  public.user_today('e3900000-0000-4000-8000-00000000000b') as west;
grant select on d to authenticated;
select is((select east from d), (now() at time zone 'Etc/GMT-14')::date, 'east: the date there');
select ok((select east > west from d), 'the same moment is two dates');
select ok(not has_function_privilege('authenticated', 'public.user_today(uuid)', 'execute'), 'nobody asks for another founder''s day');

-- A week written from each one's own today is accepted, and its orders are filed under their own Monday.
insert into public.cmo_runs (id, user_id, kind, status, input, credits) values
  ('e3901000-0000-4000-8000-00000000000a', 'e3900000-0000-4000-8000-00000000000a', 'plan_week', 'running', '{}', 0),
  ('e3901000-0000-4000-8000-00000000000b', 'e3900000-0000-4000-8000-00000000000b', 'plan_week', 'running', '{}', 0);
select is(public.cmo_plan_week('e3900000-0000-4000-8000-00000000000a', 'e3901000-0000-4000-8000-00000000000a',
  (select jsonb_build_array(jsonb_build_object('department', 'post', 'platform', 'X', 'day', east, 'idea', 'East', 'reason', '')) from d)), 1, 'east plans from its today');
select is(public.cmo_plan_week('e3900000-0000-4000-8000-00000000000b', 'e3901000-0000-4000-8000-00000000000b',
  (select jsonb_build_array(jsonb_build_object('department', 'post', 'platform', 'X', 'day', west, 'idea', 'West', 'reason', '')) from d)), 1, 'west plans from its today');
select is((select week from public.work_orders where user_id = 'e3900000-0000-4000-8000-00000000000a' and parent_id is null), (select date_trunc('week', east)::date from d), 'east''s week');
select is((select week from public.work_orders where user_id = 'e3900000-0000-4000-8000-00000000000b' and parent_id is null), (select date_trunc('week', west)::date from d), 'west''s week');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3900000-0000-4000-8000-00000000000b","role":"authenticated"}';
select lives_ok($$ select public.cmo_add_item('post', 'For today', (select west from d)) $$, 'west adds to its today, a date that is over in the east');
set local request.jwt.claims = '{"sub":"e3900000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select public.cmo_add_item('post', 'For yesterday', (select west from d)) $$, '22023', null, 'that same date is past for the east');

select * from finish();
rollback;
