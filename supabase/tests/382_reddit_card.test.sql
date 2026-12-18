-- 20270218010000: Reddit's title and its no-AI warning on a post card, and every card already waiting keeps its hash.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(10);

-- The keys, each only when the body holds a valid one.
select is(public.reddit_post_snapshot('{"text":"A post."}'::jsonb), '{}'::jsonb,
  'a post with neither adds nothing — which is what keeps a waiting card approvable');
select is(public.reddit_post_snapshot('{"title":"We stopped queueing posts"}'::jsonb),
  '{"title": "We stopped queueing posts"}'::jsonb, 'a title comes through');
select is(public.reddit_post_snapshot(jsonb_build_object('title', repeat('x', 301))), '{}'::jsonb,
  'past Reddit''s own 300 it is not a title');
select is(public.reddit_post_snapshot('{"title":""}'::jsonb), '{}'::jsonb, 'an empty title is no title');
select is(public.reddit_post_snapshot('{"title":12}'::jsonb), '{}'::jsonb, 'a title is a string');
select is(public.reddit_post_snapshot('{"no_ai":true}'::jsonb), '{"no_ai": true}'::jsonb,
  'the warning comes through for a community that forbids AI-written posts');
select is(public.reddit_post_snapshot('{"no_ai":false}'::jsonb), '{}'::jsonb,
  'a community that allows them adds nothing');
select is(public.reddit_post_snapshot('{"no_ai":"true"}'::jsonb), '{}'::jsonb,
  'the string "true" is not the flag — only a real boolean is');
select is(
  public.reddit_post_snapshot('{"title":"T","no_ai":true,"text":"ignored"}'::jsonb),
  '{"title": "T", "no_ai": true}'::jsonb,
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
  and not (public.approval_snapshot('content_item', 'e3820000-0000-4000-8000-0000000000b1') ? 'no_ai'),
  'a post that is not a Reddit post carries neither key');

select * from finish();
rollback;
