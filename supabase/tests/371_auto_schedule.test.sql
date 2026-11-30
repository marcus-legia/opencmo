-- 20270209020000 (owner, 2026-11-29): posts a day follow the founder's Post plan; approving a post whose time Ferreto
-- picked never asks for a new one (passed, taken or a full day moves it to the next free time, the next day when today
-- is full); a time the founder picked is still asked about; the hourly refresh re-picks a waiting card's taken time.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(14);

select ok(not has_function_privilege('authenticated', 'public.schedule_day_cap(uuid,text)', 'execute'), 'the day cap is internal');
select ok(not has_function_privilege('authenticated', 'public.post_proposal_taken(uuid,uuid,jsonb)', 'execute'), 'so is the taken check');

insert into auth.users (id, email) values ('e3710000-0000-4000-8000-00000000000a', 'auto-schedule@test.local');
update public.profiles set plan = 'starter', timezone = 'UTC' where id = 'e3710000-0000-4000-8000-00000000000a';
-- X is connected, so an approved post goes out from the account at its slot.
select public.zernio_profile_save('e3710000-0000-4000-8000-00000000000a', 'prof-auto');
select public.social_account_save('e3710000-0000-4000-8000-00000000000a', 'x', '@founder', null, 'acc-auto-x');

-- 1. The day cap follows the plan, under X's safety cap of 10 (20270210010000); a plan of 0 keeps the safety cap.
update public.profiles set posting_plan = null where id = 'e3710000-0000-4000-8000-00000000000a';
select is(public.schedule_day_cap('e3710000-0000-4000-8000-00000000000a', 'x'), 10, 'no plan: the safety cap');
update public.profiles set posting_plan = '{"text":{"x":0,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'
where id = 'e3710000-0000-4000-8000-00000000000a';
select is(public.schedule_day_cap('e3710000-0000-4000-8000-00000000000a', 'x'), 10, 'a plan of 0: the safety cap, so a hand-written post still gets a time');
update public.profiles set posting_plan = '{"text":{"x":2,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'
where id = 'e3710000-0000-4000-8000-00000000000a';
update public.profiles set posting_plan = '{"text":{"x":3.0,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'
where id = 'e3710000-0000-4000-8000-00000000000a';
select is(public.schedule_day_cap('e3710000-0000-4000-8000-00000000000a', 'x'), 3, 'a plan saved as 3.0 reads as 3, never an error');
update public.profiles set posting_plan = '{"text":{"x":2,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'
where id = 'e3710000-0000-4000-8000-00000000000a';
select is(public.schedule_day_cap('e3710000-0000-4000-8000-00000000000a', 'x'), 2, 'a plan of 2 a day: 2');

insert into public.work_orders (id, user_id, week, kind, title, brief, department, status)
values ('e3711000-0000-4000-8000-00000000000a', 'e3710000-0000-4000-8000-00000000000a', date_trunc('week', current_date)::date,
  'post_draft', 'Posts', '{}', 'writer', 'done');

-- Two posts already on day D (three days ahead): with a plan of 2, D is full.
create temp table t_day on commit drop as select (current_date + 3) as d;
insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3712000-0000-4000-8000-0000000000f1', 'e3710000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Filler one', 'approved', '{"text":"One."}'),
  ('e3712000-0000-4000-8000-0000000000f2', 'e3710000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Filler two', 'approved', '{"text":"Two."}');
insert into public.deliverables (id, user_id, order_id, kind, ref_kind, ref_id, status) values
  ('e3713000-0000-4000-8000-0000000000f1', 'e3710000-0000-4000-8000-00000000000a', 'e3711000-0000-4000-8000-00000000000a', 'post', 'content_item', 'e3712000-0000-4000-8000-0000000000f1', 'decided'),
  ('e3713000-0000-4000-8000-0000000000f2', 'e3710000-0000-4000-8000-00000000000a', 'e3711000-0000-4000-8000-00000000000a', 'post', 'content_item', 'e3712000-0000-4000-8000-0000000000f2', 'decided');
-- Their decided deliverables got slots on their own; both move to day D.
update public.schedule_slots s set publish_at = t_day.d + v.h, window_ends_at = t_day.d + v.h + interval '15 minutes', status = 'waiting'
from (values ('e3713000-0000-4000-8000-0000000000f1'::uuid, interval '9 hours'), ('e3713000-0000-4000-8000-0000000000f2'::uuid, interval '12 hours')) v(id, h), t_day
where s.deliverable_id = v.id;
select is((select count(*)::int from public.schedule_slots s, t_day where s.user_id = 'e3710000-0000-4000-8000-00000000000a'
  and (s.publish_at at time zone 'UTC')::date = t_day.d), 2, 'day D holds two posts');

-- Three posts waiting on their cards.
insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3712000-0000-4000-8000-000000000001', 'e3710000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Passed', 'in_review', '{"text":"Its time passed."}'),
  ('e3712000-0000-4000-8000-000000000002', 'e3710000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Full day', 'in_review', '{"text":"Its day is full."}'),
  ('e3712000-0000-4000-8000-000000000003', 'e3710000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Founder', 'in_review', '{"text":"The founder picked its time."}');
insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
select 'e3710000-0000-4000-8000-00000000000a', 'e3711000-0000-4000-8000-00000000000a', 'post', 'content_item', id, 'waiting_founder'
from public.content_items where id in ('e3712000-0000-4000-8000-000000000001', 'e3712000-0000-4000-8000-000000000002', 'e3712000-0000-4000-8000-000000000003');

-- Set a card's time as a test case needs it (the insert picked a free one); the update raises a fresh card.
create function pg_temp.set_at(p_item uuid, p_at timestamptz, p_founder boolean default false) returns void language sql as $$
  update public.content_items set body = jsonb_set(body, '{proposed}', (body->'proposed')
      || jsonb_build_object('at', to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      || case when p_founder then '{"picked":"founder"}'::jsonb else '{}'::jsonb end)
  where id = p_item;
$$;
create function pg_temp.card(p_item uuid) returns public.approvals language sql as $$
  select * from public.approvals where ref_id = p_item and ref_kind = 'content_item' and status = 'waiting' order by created_at desc limit 1;
$$;
create function pg_temp.slot(p_item uuid) returns public.schedule_slots language sql as $$
  select s.* from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
  where d.ref_kind = 'content_item' and d.ref_id = p_item order by s.created_at desc limit 1;
$$;
create function pg_temp.asks(p_item uuid) returns text language sql as $$
  select a.snapshot->>'last_error' from public.approvals a join public.schedule_slots s on s.id = a.ref_id
    join public.deliverables d on d.id = s.deliverable_id
  where a.ref_kind = 'schedule_slot' and a.status = 'waiting' and d.ref_id = p_item limit 1;
$$;
grant execute on function pg_temp.card(uuid) to authenticated;

-- 2. A time Ferreto picked that passed while the card waited: approve moves it ahead, no card asks.
select pg_temp.set_at('e3712000-0000-4000-8000-000000000001', now() - interval '2 hours');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3710000-0000-4000-8000-00000000000a","role":"authenticated"}';
select public.approval_decide((pg_temp.card('e3712000-0000-4000-8000-000000000001')).id, 'approve',
  jsonb_build_object('content_hash', (pg_temp.card('e3712000-0000-4000-8000-000000000001')).content_hash));
reset role;
select is((pg_temp.slot('e3712000-0000-4000-8000-000000000001')).status, 'waiting', 'passed: the post still gets its slot');
select ok((pg_temp.slot('e3712000-0000-4000-8000-000000000001')).publish_at > now(), 'at a time ahead');
select is(pg_temp.asks('e3712000-0000-4000-8000-000000000001'), null, 'and no card asks for a new time');

-- 3. A time on a day the plan already filled: approve moves it to a later day.
select pg_temp.set_at('e3712000-0000-4000-8000-000000000002', (select d from t_day) + interval '18 hours');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3710000-0000-4000-8000-00000000000a","role":"authenticated"}';
select public.approval_decide((pg_temp.card('e3712000-0000-4000-8000-000000000002')).id, 'approve',
  jsonb_build_object('content_hash', (pg_temp.card('e3712000-0000-4000-8000-000000000002')).content_hash));
reset role;
select is((pg_temp.slot('e3712000-0000-4000-8000-000000000002')).status, 'waiting', 'full day: the post gets its slot');
select ok(((pg_temp.slot('e3712000-0000-4000-8000-000000000002')).publish_at at time zone 'UTC')::date <> (select d from t_day),
  'on another day than the full one');

-- 4. The refresh re-picks a waiting card whose Ferreto-picked time another post took since.
insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3712000-0000-4000-8000-000000000004', 'e3710000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Taken', 'in_review', '{"text":"Its hour was taken."}');
select pg_temp.set_at('e3712000-0000-4000-8000-000000000004', (select publish_at from public.schedule_slots where deliverable_id = 'e3713000-0000-4000-8000-0000000000f1'));
select public.post_refresh_proposals();
select ok(not public.post_proposal_taken('e3710000-0000-4000-8000-00000000000a', 'e3712000-0000-4000-8000-000000000004',
  (select body from public.content_items where id = 'e3712000-0000-4000-8000-000000000004')), 'the refresh gives the card a free time');

-- 5. A time the founder picked that has passed is theirs: approving asks again instead of moving it.
select pg_temp.set_at('e3712000-0000-4000-8000-000000000003', now() - interval '2 hours', true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3710000-0000-4000-8000-00000000000a","role":"authenticated"}';
select public.approval_decide((pg_temp.card('e3712000-0000-4000-8000-000000000003')).id, 'approve',
  jsonb_build_object('content_hash', (pg_temp.card('e3712000-0000-4000-8000-000000000003')).content_hash));
reset role;
select is(pg_temp.asks('e3712000-0000-4000-8000-000000000003'), 'The time you approved has passed. Pick a new one.',
  'the founder''s own time is asked about, not moved');

select * from finish();
rollback;
