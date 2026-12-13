-- 20270215010000: `post_history_wipe` clears one founder's whole Post history — items, their cards, and everything
-- that cascades from an item — touches no other founder and no other department, and a second run is a no-op.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(12);

insert into auth.users (id, email) values
  ('e3770000-0000-4000-8000-00000000000a', 'wipe-mine@test.local'),
  ('e3770000-0000-4000-8000-00000000000b', 'wipe-other@test.local');

-- The owner's own history: a planned day, a draft waiting on them, one they skipped, and a published post with its
-- card, its schedule slot and a metric row.
insert into public.content_items (id, user_id, department, platform, day, idea, status) values
  ('c7770000-0000-4000-8000-000000000001', 'e3770000-0000-4000-8000-00000000000a', 'post', 'x', current_date + 1, 'A planned day', 'planned'),
  ('c7770000-0000-4000-8000-000000000002', 'e3770000-0000-4000-8000-00000000000a', 'post', 'x', current_date, 'A draft waiting', 'in_review'),
  ('c7770000-0000-4000-8000-000000000003', 'e3770000-0000-4000-8000-00000000000a', 'post', 'x', current_date - 1, 'One they skipped', 'skipped'),
  ('c7770000-0000-4000-8000-000000000004', 'e3770000-0000-4000-8000-00000000000a', 'post', 'x', current_date - 2, 'Already published', 'published');
-- A Sales item of theirs, which this must not touch.
insert into public.content_items (id, user_id, department, platform, day, idea, status) values
  ('c7770000-0000-4000-8000-000000000005', 'e3770000-0000-4000-8000-00000000000a', 'sales', 'reddit', current_date, 'A reply to send', 'in_review');
-- Another founder's post, which this must not touch either.
insert into public.content_items (id, user_id, department, platform, day, idea, status) values
  ('c7770000-0000-4000-8000-000000000006', 'e3770000-0000-4000-8000-00000000000b', 'post', 'x', current_date, 'Someone else''s post', 'in_review');

-- The post cards are not inserted here: the `approvals_sync` trigger raises one for every item that lands in review,
-- and on delete it only closes the card (`approval_close`), which is why the wipe has to remove the rows itself.
select is((select count(*)::int from public.approvals where ref_kind = 'content_item'
            and ref_id in ('c7770000-0000-4000-8000-000000000002', 'c7770000-0000-4000-8000-000000000006')), 2,
  'both founders have a card waiting on them');

-- The published post's slot, through the work order and deliverable it hangs from, plus its schedule card.
insert into public.work_orders (id, user_id, week, department, kind, title) values
  ('07770000-0000-4000-8000-000000000001', 'e3770000-0000-4000-8000-00000000000a', date_trunc('week', current_date)::date, 'writer', 'post', 'A post');
insert into public.deliverables (id, user_id, order_id, kind, ref_kind, ref_id) values
  ('d7770000-0000-4000-8000-000000000001', 'e3770000-0000-4000-8000-00000000000a', '07770000-0000-4000-8000-000000000001',
   'post', 'content_item', 'c7770000-0000-4000-8000-000000000004');
insert into public.schedule_slots (id, user_id, deliverable_id, platform, publish_at, window_ends_at) values
  ('57770000-0000-4000-8000-000000000001', 'e3770000-0000-4000-8000-00000000000a', 'd7770000-0000-4000-8000-000000000001',
   'x', now() - interval '1 day', now() - interval '22 hours');
insert into public.approvals (id, user_id, kind, department, ref_kind, ref_id, snapshot, content_hash) values
  ('a7770000-0000-4000-8000-000000000003', 'e3770000-0000-4000-8000-00000000000a', 'schedule', 'schedule', 'schedule_slot',
   '57770000-0000-4000-8000-000000000001', '{}'::jsonb, repeat('c', 64));
insert into public.post_metrics (user_id, item_id, url, views) values
  ('e3770000-0000-4000-8000-00000000000a', 'c7770000-0000-4000-8000-000000000004', 'https://x.com/marcus/status/1', 120);

-- A signed-in founder cannot clear anyone's history, their own included.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3770000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select public.post_history_wipe('e3770000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'a signed-in founder cannot call it');
reset role;

select is(public.post_history_wipe('e3770000-0000-4000-8000-00000000000a'), 4, 'all four Post items are counted');
select is((select count(*)::int from public.content_items where user_id = 'e3770000-0000-4000-8000-00000000000a' and department = 'post'), 0,
  'planned, waiting, skipped and published posts are all gone');
select is((select count(*)::int from public.approvals where user_id = 'e3770000-0000-4000-8000-00000000000a'), 0,
  'their post card and schedule card go with them');
-- Neither of these has a foreign key to the item, so they go only because the wipe deletes them. A slot left behind
-- still has a publish time, and would post a draft the founder had cleared.
select is((select count(*)::int from public.schedule_slots where id = '57770000-0000-4000-8000-000000000001'), 0,
  'the slot of a wiped post is gone, not orphaned');
select is((select count(*)::int from public.deliverables where id = 'd7770000-0000-4000-8000-000000000001'), 0,
  'and so is the deliverable it hung from');
select is((select count(*)::int from public.post_metrics where user_id = 'e3770000-0000-4000-8000-00000000000a'), 0,
  'the metrics of a published post cascade from the item');

select is((select count(*)::int from public.content_items where id = 'c7770000-0000-4000-8000-000000000005'), 1,
  'their Sales item stays');
select is((select count(*)::int from public.content_items where user_id = 'e3770000-0000-4000-8000-00000000000b'), 1,
  'another founder keeps their post');
select is((select count(*)::int from public.approvals where user_id = 'e3770000-0000-4000-8000-00000000000b'), 1,
  'and keeps their card');

select is(public.post_history_wipe('e3770000-0000-4000-8000-00000000000a'), 0, 'a second run clears nothing');

select * from finish();
rollback;
