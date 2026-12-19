-- 20270220020000 / 20270220030000: the Composer schedules what the founder wrote, through the same slot and approval
-- path as an approved card; a Threads chain goes out box by box; the posting plan keeps the Reddit communities.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(16);

insert into auth.users (id, email) values ('e3860000-0000-4000-8000-00000000000a', 'composer@test.local');
insert into public.profiles (id, email) values ('e3860000-0000-4000-8000-00000000000a', 'composer@test.local')
on conflict (id) do nothing;
-- A paying founder: the Composer posts, and posting is paid work (`paywall_on_send`).
update public.profiles set plan = 'starter' where id = 'e3860000-0000-4000-8000-00000000000a';
insert into public.social_accounts (id, user_id, platform, handle, zernio_account_id) values
  ('e3861100-0000-4000-8000-00000000000a', 'e3860000-0000-4000-8000-00000000000a', 'x', '@founder', 'z-x-386'),
  ('e3861100-0000-4000-8000-00000000000b', 'e3860000-0000-4000-8000-00000000000a', 'threads', '@founder', 'z-th-386');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3860000-0000-4000-8000-00000000000a","role":"authenticated"}';

-- A time the founder picked: the slot is at that time, waiting, with its schedule approval already given.
create temp table picked on commit drop as
  select public.composer_schedule('x', 'One plain post from the Composer.', null, date_trunc('minute', now()) + interval '2 days') as r;
select is((select r->>'status' from picked), 'waiting', 'a picked time books a waiting slot');
select is((select publish_at from public.schedule_slots where id = (select (r->>'slot_id')::uuid from picked)),
  date_trunc('minute', now()) + interval '2 days', 'at the time the founder picked');
select is((select mode from public.schedule_slots where id = (select (r->>'slot_id')::uuid from picked)), 'publish',
  'and it goes out through the connected account');
select is((select count(*)::int from public.approvals where ref_kind = 'schedule_slot' and status = 'approved'
           and ref_id = (select (r->>'slot_id')::uuid from picked)), 1, 'with its approval given: the founder wrote it');
select is((select status from public.content_items where id = (select (r->>'item_id')::uuid from picked)), 'approved',
  'the post is approved, not a card waiting for review');

-- Auto-schedule: no time, so Ferreto picks the next free one.
create temp table auto on commit drop as select public.composer_schedule('x', 'Another one, any free time.', null, null) as r;
select ok((select (r->>'publish_at')::timestamptz > now() from auto), 'auto-schedule picks a time ahead');
select isnt((select r->>'publish_at' from auto), (select r->>'publish_at' from picked), 'not the one already taken');

-- A Threads chain: each box one post, sent as the slot's `thread`.
create temp table chained on commit drop as
  select public.composer_schedule('threads', '', '["The first post.","It replies to the first."]'::jsonb, null) as r;
-- `schedule_content` is the worker's, not the founder's: read it as the database does.
reset role;
select is(
  (select public.schedule_content(s.deliverable_id, 'threads')->'thread' from public.schedule_slots s
   where s.id = (select (r->>'slot_id')::uuid from chained)),
  '["The first post.", "It replies to the first."]'::jsonb, 'the chain goes out as its boxes');
select is(
  (select public.schedule_content(s.deliverable_id, 'threads')->>'text' from public.schedule_slots s
   where s.id = (select (r->>'slot_id')::uuid from chained)),
  E'The first post.\n\nIt replies to the first.', 'and its text is the boxes in order');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3860000-0000-4000-8000-00000000000a","role":"authenticated"}';

select throws_ok($$ select public.composer_schedule('linkedin', 'Nothing connected here.', null, null) $$,
  'P0001', 'Connect your LinkedIn account first.', 'no account, no schedule');
select throws_ok($$ select public.composer_schedule('threads', '', jsonb_build_array(repeat('a', 501), 'b'), null) $$,
  '22023', 'A Threads chain is 2 to 25 posts, each 1 to 500 characters.', 'a box over 500 is refused');
select throws_ok($$ select public.composer_schedule('x', '', '["a","b"]'::jsonb, null) $$,
  '22023', 'Only a Threads post goes out as a chain.', 'a chain is Threads only');
select throws_ok($$ select public.composer_schedule('x', 'Too late.', null, now() - interval '1 hour') $$,
  '22023', 'Pick a time that has not passed yet.', 'a time in the past is refused');
select throws_ok($$ select public.composer_schedule('reddit', 'Hi', null, null) $$,
  '22023', 'The Composer posts to X, Threads, LinkedIn or a Facebook Page.', 'Reddit is posted by hand');

-- The posting plan keeps the Reddit communities: at most five, names without "r/", no repeats.
select lives_ok($$ select public.save_posting_plan('{"text":{"x":1,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0},"reddit":{"perWeekPerSub":2,"subs":["saas","startups"]}}'::jsonb) $$,
  'a plan with communities saves');
select throws_ok($$ select public.save_posting_plan('{"text":{"x":1,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0},"reddit":{"perWeekPerSub":2,"subs":["saas","saas"]}}'::jsonb) $$,
  '22023', 'Up to 5 communities, each a name like saas, no repeats.', 'a repeated community is refused');

select * from finish();
rollback;
