-- 20270217010000: the Reddit agent's three database changes, and nothing else moved.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(14);

-- 1. The AI-post rule of a community, separate from its self-promotion verdict.
select has_column('public', 'subreddit_rules', 'no_ai_posts', 'subreddit_rules says whether the sub forbids AI posts');
select col_not_null('public', 'subreddit_rules', 'no_ai_posts', 'every row answers the question');
insert into public.subreddit_rules (subreddit, verdict, summary) values ('saas', 'safe', 'Say it is yours.');
select is(
  (select no_ai_posts from public.subreddit_rules where subreddit = 'saas'),
  false,
  'a sub read before this migration is not treated as forbidding AI posts');

-- 2. The run kind, its price and its daily cap.
select is(public.cmo_job_price('reddit_draft'), 209, 'a Reddit draft costs what a post draft costs');
select is(public.cmo_job_daily_limit('reddit_draft'), 20, 'twenty Reddit drafts a day');
-- Prices and caps each share one function body: a change to one can drop another.
select is(public.cmo_job_price('post_draft'), 209, 'a post draft still costs one');
select is(public.cmo_job_price('sales_scan'), 625, 'a Sales scan still costs five');
select is(public.cmo_job_daily_limit('post_draft'), 20, 'twenty post drafts a day, still');
select is(public.cmo_job_daily_limit('compose_check'), 30, 'the Composer check is still thirty');
select throws_ok($$ select public.cmo_job_price('not_a_job') $$, '22023', 'Unknown task.', 'work nobody priced does not run for free');

-- 3. The posting plan takes an optional Reddit section, in posts a week per subreddit.
insert into auth.users (id, email) values ('e3790000-0000-4000-8000-00000000000a', 'reddit-agent@test.local');
insert into public.profiles (id, email) values ('e3790000-0000-4000-8000-00000000000a', 'reddit-agent@test.local')
on conflict (id) do nothing;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3790000-0000-4000-8000-00000000000a"}';

select lives_ok(
  $$ select public.save_posting_plan('{"text":{"x":1,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'::jsonb) $$,
  'a plan saved before the Reddit agent is still valid');
select lives_ok(
  $$ select public.save_posting_plan('{"text":{"x":1,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0},"reddit":{"perWeekPerSub":2}}'::jsonb) $$,
  'two Reddit posts a week in one community is allowed');
select throws_ok(
  $$ select public.save_posting_plan('{"text":{"x":1,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0},"reddit":{"perWeekPerSub":4}}'::jsonb) $$,
  '22023', 'Reddit takes 0 to 3 posts a week in one community.',
  'four a week in one community is refused');
select throws_ok(
  $$ select public.save_posting_plan('{"text":{"x":1,"threads":0,"linkedin":0,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0},"reddit":{"perWeek":2}}'::jsonb) $$,
  '22023', 'The Reddit section holds perWeekPerSub and subs only.',
  'the week-per-sub unit is the only one the section takes');
reset role;

select * from finish();
rollback;
