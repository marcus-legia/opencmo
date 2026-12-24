-- 20270223010000: numbers are kept per channel, and the Sunday review reads each post's first settled reading.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(18);

insert into auth.users (id, email) values
  ('e3890000-0000-4000-8000-00000000000a', 'review@test.local'),
  ('e3890000-0000-4000-8000-00000000000b', 'review-other@test.local');
update public.profiles set timezone = 'UTC', plan = 'starter' where id = 'e3890000-0000-4000-8000-00000000000a';
select public.zernio_profile_save('e3890000-0000-4000-8000-00000000000a', 'prof-rev');
select public.social_account_save('e3890000-0000-4000-8000-00000000000a', 'x', '@founder', null, 'acc-rev-x');
select public.social_account_save('e3890000-0000-4000-8000-00000000000a', 'threads', '@founder', null, 'acc-rev-t');

insert into public.work_orders (id, user_id, week, kind, title, brief, department, status) values
  ('e3891000-0000-4000-8000-00000000000a', 'e3890000-0000-4000-8000-00000000000a', date_trunc('week', current_date)::date, 'post_draft', 'Posts', '{}', 'writer', 'done');
-- a: shared on X and Threads through Zernio; b: posted by hand on X; c: labelled X, went to Threads only.
insert into public.content_items (id, user_id, department, platform, day, idea, final_text, status, body, published_at) values
  ('e3892000-0000-4000-8000-00000000000a', 'e3890000-0000-4000-8000-00000000000a', 'post', 'X', current_date - 6, 'Shared', E'First line\nSecond', 'published',
   '{"text":"x","pillar":{"id":"order","name":"Cleaning order","evidence":[]},"format":"steps"}', now() - interval '6 days'),
  ('e3892000-0000-4000-8000-00000000000b', 'e3890000-0000-4000-8000-00000000000a', 'post', 'X', current_date - 5, 'By hand', null, 'published', '{"text":"x"}', now() - interval '5 days'),
  ('e3892000-0000-4000-8000-00000000000c', 'e3890000-0000-4000-8000-00000000000a', 'post', 'X', current_date - 4, 'Threads only', null, 'published', '{"text":"x"}', now() - interval '4 days');
insert into public.deliverables (id, user_id, order_id, kind, ref_kind, ref_id, status) values
  ('e3893000-0000-4000-8000-00000000000a', 'e3890000-0000-4000-8000-00000000000a', 'e3891000-0000-4000-8000-00000000000a', 'post', 'content_item', 'e3892000-0000-4000-8000-00000000000a', 'decided'),
  ('e3893000-0000-4000-8000-00000000000c', 'e3890000-0000-4000-8000-00000000000a', 'e3891000-0000-4000-8000-00000000000a', 'post', 'content_item', 'e3892000-0000-4000-8000-00000000000c', 'decided');
delete from public.schedule_slots where user_id = 'e3890000-0000-4000-8000-00000000000a';
insert into public.schedule_slots (user_id, deliverable_id, platform, account_id, mode, publish_at, window_ends_at, status, external_id)
select 'e3890000-0000-4000-8000-00000000000a', d.id::uuid, d.p, (select id from public.social_accounts where zernio_account_id = d.acc), 'publish',
  now() - d.ago, now() - d.ago + interval '15 minutes', 'published', d.ext
from (values
  ('e3893000-0000-4000-8000-00000000000a', 'x', 'acc-rev-x', interval '6 days', 'z-ax'),
  ('e3893000-0000-4000-8000-00000000000a', 'threads', 'acc-rev-t', interval '6 days', 'z-at'),
  ('e3893000-0000-4000-8000-00000000000c', 'threads', 'acc-rev-t', interval '4 days', 'z-ct')) d(id, p, acc, ago, ext);

select is(public.cmo_save_metrics('e3890000-0000-4000-8000-00000000000a', '[
  {"item_id":"e3892000-0000-4000-8000-00000000000a","source":"zernio","platform":"threads","views":120},
  {"item_id":"e3892000-0000-4000-8000-00000000000a","source":"public","views":900,"likes":2},
  {"item_id":"e3892000-0000-4000-8000-00000000000b","source":"public","views":50},
  {"item_id":"e3892000-0000-4000-8000-00000000000c","source":"zernio","platform":"x","views":7}
]'::jsonb), 3, 'a channel the post never went to is refused');
select is((select array_agg(platform || ':' || views order by platform) from public.post_metrics where item_id = 'e3892000-0000-4000-8000-00000000000a'),
  array['threads:120', 'x:900'], 'a shared post keeps both channels');
select is(public.cmo_save_metrics('e3890000-0000-4000-8000-00000000000a', '[{"item_id":"e3892000-0000-4000-8000-00000000000c","source":"zernio","views":7}]'::jsonb), 1,
  'a worker from before the column still saves');

-- Readings at known ages: too young, settled, later; then X read as zero; and one on the review's own day.
delete from public.post_metrics where user_id = 'e3890000-0000-4000-8000-00000000000a';
insert into public.post_metrics (user_id, item_id, url, views, impressions, platform, measured_at) values
  ('e3890000-0000-4000-8000-00000000000a', 'e3892000-0000-4000-8000-00000000000a', '', 10, null, 'threads', now() - interval '5 days'),
  ('e3890000-0000-4000-8000-00000000000a', 'e3892000-0000-4000-8000-00000000000a', '', 100, 130, 'threads', now() - interval '3 days 23 hours'),
  ('e3890000-0000-4000-8000-00000000000a', 'e3892000-0000-4000-8000-00000000000a', '', 500, null, 'threads', now() - interval '2 days'),
  ('e3890000-0000-4000-8000-00000000000a', 'e3892000-0000-4000-8000-00000000000a', '', 0, 0, 'x', now() - interval '3 days'),
  ('e3890000-0000-4000-8000-00000000000a', 'e3892000-0000-4000-8000-00000000000b', '', 70, null, 'x', now() - interval '1 day');

create temp table seen on commit drop as select * from public.cmo_review_posts('e3890000-0000-4000-8000-00000000000a', now() - interval '12 hours');
select is((select array_agg(right(item_id::text, 1) || ':' || platform order by item_id, platform) from seen), array['a:threads', 'a:x', 'b:x', 'c:threads'],
  'one row per post and channel it went out on');
select is((select reach from seen where right(item_id::text, 1) = 'a' and platform = 'threads'), 130::bigint, 'the first reading at two days old, impressions counted');
select is((select reach from seen where right(item_id::text, 1) = 'a' and platform = 'x'), null, 'an X post read as zero was not read');
select is((select pillar_name || ':' || format || ':' || title from seen where right(item_id::text, 1) = 'a' and platform = 'x'), 'Cleaning order:steps:First line', 'with its pillar, format and first line');
select is((select reach from public.cmo_review_posts('e3890000-0000-4000-8000-00000000000a', now() - interval '2 days') where right(item_id::text, 1) = 'b'), null,
  'a reading after the cut-off waits for the next review');
select is((select count(*)::int from public.cmo_review_posts('e3890000-0000-4000-8000-00000000000b', now())), 0, 'another founder sees none');

-- A reading from before the column, next to a new one: one post, not two.
insert into public.post_metrics (user_id, item_id, url, views, platform, measured_at)
values ('e3890000-0000-4000-8000-00000000000a', 'e3892000-0000-4000-8000-00000000000b', '', 60, null, now() - interval '2 days');
select is((select count(*)::int from public.best_time_posts('e3890000-0000-4000-8000-00000000000a') where right(item_id::text, 1) = 'b'), 1, 'best times count a post once per channel');

select throws_ok($$ select public.cmo_save_weekly_review('e3890000-0000-4000-8000-00000000000a', null, '2026-12-15', '{}') $$, '22023', 'The week must start on a Monday.', 'a week starts on Monday');
select throws_ok($$ select public.cmo_save_weekly_review('e3890000-0000-4000-8000-00000000000a', null, '2026-12-14', '[]') $$, '22023', 'This review is not valid.', 'a review is an object');
select public.cmo_save_weekly_review('e3890000-0000-4000-8000-00000000000a', null, '2026-12-14', '{"version":1}');
select public.cmo_save_weekly_review('e3890000-0000-4000-8000-00000000000a', null, '2026-12-14', '{"version":1,"posts":2}');
select is((select array_agg(body->>'posts') from public.weekly_reviews where user_id = 'e3890000-0000-4000-8000-00000000000a'), array['2'], 'one review a week, the newest');

select ok(not has_function_privilege('authenticated', 'public.cmo_save_weekly_review(uuid,uuid,date,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.cmo_review_posts(uuid,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.published_on_channels(uuid,timestamptz)', 'execute'), 'only the job reviews');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3890000-0000-4000-8000-00000000000b","role":"authenticated"}';
select is((select count(*)::int from public.weekly_reviews), 0, 'another founder cannot read it');
set local request.jwt.claims = '{"sub":"e3890000-0000-4000-8000-00000000000a","role":"authenticated"}';
select is((select count(*)::int from public.weekly_reviews), 1, 'the founder can');
reset role;

select public.post_history_wipe('e3890000-0000-4000-8000-00000000000a');
select is((select count(*)::int from public.weekly_reviews where user_id = 'e3890000-0000-4000-8000-00000000000a'), 0, 'wiping the posts wipes the reviews that name them');
select ok(has_function_privilege('service_role', 'public.cmo_review_posts(uuid,timestamptz)', 'execute'), 'the job can read it');

select * from finish();
rollback;
