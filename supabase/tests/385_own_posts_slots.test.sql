-- 20270219010000: a channel in `agents_own_posts` leaves the shared slot and takes slots of its own.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(8);

insert into auth.users (id, email) values ('e3850000-0000-4000-8000-00000000000a', 'own-posts@test.local');
insert into public.profiles (id, email) values ('e3850000-0000-4000-8000-00000000000a', 'own-posts@test.local')
on conflict (id) do nothing;

-- Four planned days ahead, so the retarget has rows to move (seeded as the planner does, before any role is set).
insert into public.content_items (user_id, department, platform, day, idea, reason, status, body)
select 'e3850000-0000-4000-8000-00000000000a', 'post', 'X', current_date + d, 'Idea ' || d, '', 'planned',
  '{"slot": 0, "targets": ["x", "threads"]}'
from generate_series(1, 2) d;
insert into public.content_items (user_id, department, platform, day, idea, reason, status, body)
select 'e3850000-0000-4000-8000-00000000000a', 'post', 'X', current_date + d, 'Second ' || d, '', 'planned',
  '{"slot": 1, "targets": ["x"]}'
from generate_series(1, 2) d;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3850000-0000-4000-8000-00000000000a","role":"authenticated"}';

-- Nothing writes its own posts: both platforms share one slot, and the second slot is X alone (its count is higher).
select lives_ok($$ select public.save_posting_plan('{"text":{"x":2,"threads":1,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'::jsonb) $$,
  'a plan with no own-posts channel saves');
select is(
  (select body->'targets' from public.content_items
   where user_id = 'e3850000-0000-4000-8000-00000000000a' and (body->>'slot')::int = 0 and day = current_date + 1),
  '["x", "threads"]'::jsonb, 'the first slot is shared');
select is(
  (select body->'targets' from public.content_items
   where user_id = 'e3850000-0000-4000-8000-00000000000a' and (body->>'slot')::int = 1 and day = current_date + 1),
  '["x"]'::jsonb, 'and the second is X alone');

-- Threads writes its own posts: it leaves the shared slot and takes one of its own, after the shared ones.
-- Turning the switch on retargets the week already planned, with no plan save at all.
select lives_ok($$ select public.set_agent_flags('threads', null, true) $$, 'the switch goes on');
select is(
  (select body->'targets' from public.content_items
   where user_id = 'e3850000-0000-4000-8000-00000000000a' and (body->>'slot')::int = 0 and day = current_date + 1),
  '["x"]'::jsonb, 'the shared slot is X only now');
select is(
  (select body->'targets' from public.content_items
   where user_id = 'e3850000-0000-4000-8000-00000000000a' and (body->>'slot')::int = 1 and day = current_date + 1),
  '["x"]'::jsonb, 'the second shared slot keeps its number');
select is(
  (select platform from public.content_items
   where user_id = 'e3850000-0000-4000-8000-00000000000a' and (body->>'slot')::int = 0 and day = current_date + 1),
  'X', 'and its label follows its first target');

-- Every channel writes its own: no shared slot at all, one slot each.
select lives_ok($$ select public.set_agent_flags('x', null, true) $$, 'and with every channel on its own nothing breaks');

select * from finish();
rollback;
