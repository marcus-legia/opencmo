-- 20270218010000: Reddit's title and points on a post card, and every card already waiting keeps its hash.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(11);

-- The keys, each only when the body holds a valid one.
select is(public.reddit_post_snapshot('{"text":"A post."}'::jsonb), '{}'::jsonb,
  'a post with neither adds nothing — which is what keeps a waiting card approvable');
select is(public.reddit_post_snapshot('{"title":"We stopped queueing posts"}'::jsonb),
  '{"title": "We stopped queueing posts"}'::jsonb, 'a title comes through');
select is(public.reddit_post_snapshot(jsonb_build_object('title', repeat('x', 301))), '{}'::jsonb,
  'past Reddit''s own 300 it is not a title');
select is(public.reddit_post_snapshot('{"title":""}'::jsonb), '{}'::jsonb, 'an empty title is no title');
select is(public.reddit_post_snapshot('{"title":12}'::jsonb), '{}'::jsonb, 'a title is a string');
select is(public.reddit_post_snapshot('{"points":["Two posts went out during an outage.","Approval costs six minutes."]}'::jsonb),
  '{"points": ["Two posts went out during an outage.", "Approval costs six minutes."]}'::jsonb,
  'the points come through for a community that forbids AI posts');
select is(public.reddit_post_snapshot('{"points":[]}'::jsonb), '{}'::jsonb, 'no points is not points');
select is(public.reddit_post_snapshot(jsonb_build_object('points', to_jsonb(array_fill('x'::text, array[9])))), '{}'::jsonb,
  'nine points is a draft, not points');
select is(public.reddit_post_snapshot('{"points":["ok",3]}'::jsonb), '{}'::jsonb, 'every point is a string');
select is(
  public.reddit_post_snapshot('{"title":"T","points":["P"],"text":"ignored"}'::jsonb),
  '{"title": "T", "points": ["P"]}'::jsonb,
  'both, and nothing else from the body');

-- The card: a post with no Reddit keys hashes exactly as it did before this migration.
insert into auth.users (id, email) values ('e3820000-0000-4000-8000-00000000000a', 'reddit-card@test.local');
insert into public.profiles (id, email) values ('e3820000-0000-4000-8000-00000000000a', 'reddit-card@test.local')
on conflict (id) do nothing;
insert into public.content_items (id, user_id, department, platform, day, idea, reason, status, body)
values ('e3820000-0000-4000-8000-0000000000b1', 'e3820000-0000-4000-8000-00000000000a', 'post', 'X', current_date,
  'A post', '', 'in_review', '{"text":"We stopped queueing posts.","alternates":[]}'::jsonb);
select ok(
  not (public.approval_snapshot('content_item', 'e3820000-0000-4000-8000-0000000000b1') ? 'title')
  and not (public.approval_snapshot('content_item', 'e3820000-0000-4000-8000-0000000000b1') ? 'points'),
  'a post that is not a Reddit post carries neither key');

select * from finish();
rollback;
