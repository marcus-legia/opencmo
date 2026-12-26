-- Zernio API v2 media (20270222070000): the upload id rides in the publish_media task and comes back from the slot
-- read once the upload is done, so the job confirms the upload before it posts. A bad id is refused; none is fine.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(6);

insert into auth.users (id, email) values ('e3950000-0000-4000-8000-00000000000a', 'zv2media@test.local');
update public.profiles set plan = 'starter', timezone = 'UTC' where id = 'e3950000-0000-4000-8000-00000000000a';
select public.zernio_profile_save('e3950000-0000-4000-8000-00000000000a', 'prof-v2');
select public.social_account_save('e3950000-0000-4000-8000-00000000000a', 'x', '@v2', null, 'acc-v2-x');

insert into public.work_orders (id, user_id, week, kind, title, brief, department, status) values
  ('e3951000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a', date_trunc('week', current_date)::date, 'post_draft', 'Posts', '{}', 'writer', 'done');
insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3952000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Post', 'in_review', '{"text": "Post."}');
insert into public.deliverables (id, user_id, order_id, kind, ref_kind, ref_id, status) values
  ('e3953000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a', 'e3951000-0000-4000-8000-00000000000a',
   'post', 'content_item', 'e3952000-0000-4000-8000-00000000000a', 'decided');
insert into public.schedule_slots (id, user_id, deliverable_id, platform, account_id, mode, publish_at, window_ends_at, status)
values ('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a', 'e3953000-0000-4000-8000-00000000000a', 'x',
  (select id from public.social_accounts where user_id = 'e3950000-0000-4000-8000-00000000000a'), 'publish',
  now() - interval '1 minute', now() + interval '14 minutes', 'due');
select public.approval_raise(user_id, 'schedule_slot', id) from public.schedule_slots where id = 'e3954000-0000-4000-8000-00000000000a';
update public.approvals set status = 'approved', decided_at = now() where ref_kind = 'schedule_slot' and ref_id = 'e3954000-0000-4000-8000-00000000000a';
insert into public.work_orders (id, user_id, week, kind, title, brief, department, status, root_id, parent_id) values
  ('e3951000-0000-4000-8000-0000000000a1', 'e3950000-0000-4000-8000-00000000000a', date_trunc('week', current_date)::date, 'publish_post', 'Post on X',
   '{"slot_id":"e3954000-0000-4000-8000-00000000000a"}', 'publish', 'running',
   'e3951000-0000-4000-8000-00000000000a', 'e3951000-0000-4000-8000-00000000000a');
select public.publish_slot_start('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a', 'e3951000-0000-4000-8000-0000000000a1');

select throws_ok($$ select public.publish_media_queue('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a',
  'e3951000-0000-4000-8000-0000000000a1', 'e3950000-0000-4000-8000-00000000000a/e3955000-0000-4000-8000-00000000000a/e3956000-0000-4000-8000-00000000000a.mp4',
  'https://b.r2.cloudflarestorage.com/up', 'https://media.zernio.com/v.mp4', '../posts') $$,
  '22023', 'The upload address is not valid.', 'an upload id that is not Zernio''s shape is refused');

select lives_ok($$ select public.publish_media_queue('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a',
  'e3951000-0000-4000-8000-0000000000a1', 'e3950000-0000-4000-8000-00000000000a/e3955000-0000-4000-8000-00000000000a/e3956000-0000-4000-8000-00000000000a.mp4',
  'https://b.r2.cloudflarestorage.com/up', 'https://media.zernio.com/v.mp4', 'up_v2-1') $$, 'a v2 upload is queued with its id');
select is((select t.payload->>'upload_id' from public.tasks t join public.schedule_slots s on s.media_task_id = t.id
  where s.id = 'e3954000-0000-4000-8000-00000000000a'), 'up_v2-1', 'the id rides in the task');
select is(public.publish_slot_read('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a',
  'e3951000-0000-4000-8000-0000000000a1')->'media'->>'state', 'running', 'not done yet: no id to confirm');

update public.tasks set status = 'done' where id = (select media_task_id from public.schedule_slots where id = 'e3954000-0000-4000-8000-00000000000a');
select is(public.publish_slot_read('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a',
  'e3951000-0000-4000-8000-0000000000a1')->'media',
  '{"state": "done", "publicUrl": "https://media.zernio.com/v.mp4", "uploadId": "up_v2-1", "contentType": "video/mp4"}'::jsonb,
  'done: the slot read gives the id to confirm');

-- An upload queued the old way (six arguments, before the move) has no id: the job posts without confirming.
update public.tasks set payload = payload - 'upload_id' where id = (select media_task_id from public.schedule_slots where id = 'e3954000-0000-4000-8000-00000000000a');
select is(public.publish_slot_read('e3954000-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a',
  'e3951000-0000-4000-8000-0000000000a1')->'media'->>'uploadId', null, 'no id, nothing to confirm');

select * from finish();
rollback;
