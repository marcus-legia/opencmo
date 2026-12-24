-- 20270223050000: posts a day and the calendar agree.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(25);

insert into auth.users (id, email) values ('e3930000-0000-4000-8000-00000000000a', 'match@test.local');
-- Early morning where they are, whatever the time this runs at.
create function pg_temp.zone(p_hour int) returns text language sql as $$
  select case when h = 0 then 'UTC' else 'Etc/GMT' || case when h > 0 then '-' else '+' end || abs(h) end
  from (select case when o > 12 then o - 24 else o end as h from (select (p_hour - extract(hour from now() at time zone 'UTC')::int + 24) % 24 as o) a) b $$;
update public.profiles set plan = 'starter', timezone = pg_temp.zone(5) where id = 'e3930000-0000-4000-8000-00000000000a';
insert into public.social_accounts (user_id, platform, handle, zernio_account_id) values
  ('e3930000-0000-4000-8000-00000000000a', 'x', '@f', 'z-x-393'), ('e3930000-0000-4000-8000-00000000000a', 'threads', '@f', 'z-t-393'),
  ('e3930000-0000-4000-8000-00000000000a', 'linkedin', 'F', 'z-l-393');

create function pg_temp.save(p_x int, p_t int, p_l int) returns void language sql as $$
  select public.save_posting_plan(jsonb_build_object('text', jsonb_build_object('x', p_x, 'threads', p_t, 'linkedin', p_l, 'facebook', 0),
    'video', '{"tiktok":0,"instagram":0,"youtube":0}'::jsonb)) $$;
create function pg_temp.today() returns date language sql security definer as $$ select public.user_today('e3930000-0000-4000-8000-00000000000a') $$;
-- On a Monday, today's posts join once the week is planned.
insert into public.cmo_runs (user_id, kind, status, finished_at) values ('e3930000-0000-4000-8000-00000000000a', 'plan_week', 'done', now());
-- A day as "slot targets idea", in order.
create function pg_temp.day(p_offset int) returns text language sql security definer as $$
  select string_agg((body->>'slot') || ' ' || (body->>'targets') || ' ' || case when body->>'planned_from' = 'day_fill' then 'new' else idea end, ', ' order by (body->>'slot')::int, body->>'targets' desc)
  from public.content_items where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + p_offset and status <> 'skipped' $$;
grant execute on all functions in schema pg_temp to authenticated;

-- Two weeks out, so the days are there whatever weekday the test runs on.
insert into public.content_items (user_id, department, platform, day, idea, status, body)
select 'e3930000-0000-4000-8000-00000000000a', 'post', p, pg_temp.today() + d, i, 'planned', b from generate_series(0, 8) d, (values
  ('X', 'Short', '{"slot":0,"targets":["x","threads"],"plan":{"line":"a","format":"steps"}}'::jsonb),
  ('LinkedIn', 'Long', '{"slot":1,"targets":["linkedin"],"plan":{"line":"b","format":"letter"}}'::jsonb)) v(p, i, b);
-- Day 3 has its short post written already; day 4 has one the founder skipped.
update public.content_items set status = 'in_review', body = body || '{"text":"Done"}' where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 3 and idea = 'Short';
update public.content_items set status = 'skipped' where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 4 and idea = 'Short';
-- Day 5's LinkedIn draft is on its way.
insert into public.cmo_runs (user_id, kind, status, input) select user_id, 'post_draft', 'queued', jsonb_build_object('item_id', id)
from public.content_items where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 5 and idea = 'Long';

-- Day 1's LinkedIn post has its work order.
select public.work_order_create('e3930000-0000-4000-8000-00000000000a', date_trunc('week', pg_temp.today())::date,
  (public.work_order_week_root('e3930000-0000-4000-8000-00000000000a')).id, 'post_draft', 'Order 393', '{}'::jsonb, 0, null, '{}', 'loop',
  (select id from public.content_items where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 1 and idea = 'Long'));

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a","role":"authenticated"}';

select lives_ok($$ select pg_temp.save(3, 1, 1) $$, 'three a day');
select is(pg_temp.day(1), '0 ["x", "threads"] Short, 1 ["x"] new, 2 ["x"] new, 3 ["linkedin"] Long', 'two posts join the day, and the LinkedIn post stays a LinkedIn post');
select is(pg_temp.day(8), pg_temp.day(1), 'to the last planned day');
select is(pg_temp.day(3), '0 ["x", "threads"] Short, 1 ["x"] new, 2 ["x"] new, 3 ["linkedin"] Long', 'a written post is one of the three');
select is(pg_temp.day(4), '1 ["x"] new, 2 ["x"] new, 3 ["linkedin"] Long', 'and so is one the founder skipped');
select is(pg_temp.day(0), pg_temp.day(1), 'today too, in the morning');

select lives_ok($$ select pg_temp.save(1, 1, 1) $$, 'back to one');
select is(pg_temp.day(1), '0 ["x", "threads"] Short, 1 ["linkedin"] Long', 'the extra posts leave, the planned ones stay');
select is(pg_temp.day(4), '1 ["linkedin"] Long', 'the skipped one is not planned again');
select lives_ok($$ select pg_temp.save(2, 2, 0) $$, 'two, and no LinkedIn');
select is(pg_temp.day(1), '0 ["x", "threads"] Short, 1 ["x", "threads"] new', 'its posts leave');
select is(pg_temp.day(5), '0 ["x", "threads"] Short, 1 ["x", "threads"] new, 1 ["linkedin"] Long', 'but not the one being written');

-- Pause, and a channel that writes its own.
select lives_ok($$ select public.set_agent_flags('threads', true, null) $$, 'Threads is paused');
select is(pg_temp.day(1), '0 ["x"] Short, 1 ["x"] new', 'nothing is planned for it');
select lives_ok($$ select public.set_agent_flags('threads', false, true) $$, 'and turned on, on its own');
select is(pg_temp.day(1), '0 ["x"] Short, 1 ["x"] new, 2 ["threads"] new, 3 ["threads"] new', 'it has its own posts');
select is(pg_temp.day(3), '0 ["x", "threads"] Short, 1 ["x"] new, 3 ["threads"] new', 'a post written for both counts for both');

select is((select status from public.work_orders where title = 'Order 393'), 'cancelled', 'the work order of a post that left goes with it');
select throws_ok($$ select pg_temp.save(1, 3, 0) $$, '22023', 'X takes up to 10 posts a day, Threads and Facebook up to 2, LinkedIn 1.', 'no more than the calendar has times for');
reset role;

-- An account that dropped out keeps its planned posts.
update public.profiles set agents_own_posts = '{}' where id = 'e3930000-0000-4000-8000-00000000000a';
select public.retarget_planned_posts('e3930000-0000-4000-8000-00000000000a');
update public.social_accounts set status = 'error' where user_id = 'e3930000-0000-4000-8000-00000000000a' and platform = 'x';
select public.retarget_planned_posts('e3930000-0000-4000-8000-00000000000a');
select is(pg_temp.day(1), '0 ["threads"] Short, 1 ["threads"] new', 'the short posts go on where they can');

-- Ideas for the new ones, once, and only for stand-ins.
select is(public.cmo_slot_ideas('e3930000-0000-4000-8000-00000000000a', (select jsonb_agg(jsonb_build_object('id', id, 'idea', 'Fresh', 'reason', 'r',
  'plan', '{"pillar":"P","line":"Fresh","format":"steps"}'::jsonb)) from public.content_items where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 1)), 1, 'one stand-in takes an idea');
select is((select body->'plan'->>'line' from public.content_items where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 1 and idea = 'Fresh'), 'Fresh', 'and its plan');
select is(public.cmo_slot_ideas('e3930000-0000-4000-8000-00000000000a', (select jsonb_agg(jsonb_build_object('id', id, 'idea', 'Again', 'plan', '{"line":"x","format":"steps"}'::jsonb))
  from public.content_items where user_id = 'e3930000-0000-4000-8000-00000000000a' and day = pg_temp.today() + 1)), 0, 'never twice');

-- A draft that waits counts for its day: with one LinkedIn post a day, the next takes the day after.
update public.profiles set posting_plan = jsonb_set(posting_plan, '{text,linkedin}', '1') where id = 'e3930000-0000-4000-8000-00000000000a';
create temp table t on commit drop as select public.schedule_pick_time('e3930000-0000-4000-8000-00000000000a', 'linkedin', null, null) as first;
insert into public.content_items (user_id, department, platform, day, idea, status, body)
select 'e3930000-0000-4000-8000-00000000000a', 'post', 'LinkedIn', pg_temp.today(), 'Waits', 'in_review', jsonb_build_object('text', 'W', 'proposed',
  jsonb_build_object('platform', 'linkedin', 'mode', 'publish', 'at', to_char((first - interval '5 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) from t;
select is((select public.schedule_pick_time('e3930000-0000-4000-8000-00000000000a', 'linkedin', null, null) - first from t), interval '1 day', 'the waiting draft has the day');
select ok(not has_function_privilege('authenticated', 'public.post_day_sync(uuid,date,jsonb,boolean,boolean,text[])', 'execute')
  and not has_function_privilege('authenticated', 'public.cmo_slot_ideas(uuid,jsonb)', 'execute'), 'founders call neither');

select * from finish();
rollback;
