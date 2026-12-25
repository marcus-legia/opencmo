-- 20270223080000: one email, once. An address two websites share gets one first email; a send Gmail never confirmed is
-- asked about after 23 hours instead of going out again; and 0222's kinds accept the runs production already holds.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(29);

insert into auth.users (id, email) values
  ('e3980000-0000-4000-8000-00000000000a', 'once-a@test.local'),
  ('e3980000-0000-4000-8000-00000000000b', 'once-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3980000-0000-4000-8000-00000000000a', 'once-a@test.local', 'UTC', 'creator'),
  ('e3980000-0000-4000-8000-00000000000b', 'once-b@test.local', 'UTC', 'creator')
on conflict (id) do update set plan = excluded.plan;
insert into public.outreach_settings (user_id, per_day, signature, postal_address) values
  ('e3980000-0000-4000-8000-00000000000a', 20, 'A', '1 Main St, Austin, TX 78701, USA'),
  ('e3980000-0000-4000-8000-00000000000b', 20, 'B', '1 Main St, Austin, TX 78701, USA');
select public.outreach_mailbox_save('e3980000-0000-4000-8000-00000000000a', 'acc-a', 'a@gmail.com');
select public.outreach_mailbox_save('e3980000-0000-4000-8000-00000000000b', 'acc-b', 'b@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state) values
  ('e3981000-0000-4000-8000-000000000001', 'e3980000-0000-4000-8000-00000000000a', 'maps', 'one.test', 'One', 'owner@gmail.com', 'sure', now(), 'waiting'),
  ('e3981000-0000-4000-8000-000000000002', 'e3980000-0000-4000-8000-00000000000a', 'maps', 'two.test', 'Two', 'owner@gmail.com', 'sure', now(), 'waiting'),
  ('e3981000-0000-4000-8000-000000000003', 'e3980000-0000-4000-8000-00000000000a', 'maps', 'three.test', 'Three', 'hi@three.test', 'sure', now(), 'waiting'),
  ('e3981000-0000-4000-8000-000000000004', 'e3980000-0000-4000-8000-00000000000a', 'maps', 'four.test', 'Four', 'hi@four.test', 'sure', now(), 'waiting'),
  ('e3981000-0000-4000-8000-000000000005', 'e3980000-0000-4000-8000-00000000000b', 'maps', 'one.test', 'One', 'owner@gmail.com', 'sure', now(), 'waiting');

-- Two websites, one address -------------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3980000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000001', 'Hi', 'Body') $$, 'the first website is written to');
select throws_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000002', 'Hi', 'Body') $$,
  '22023', 'You already wrote to this address, for One.', 'the second one with the same address is refused while it goes out');
reset role;
select public.outreach_send_failed((select id from public.outreach_messages where person_id = 'e3981000-0000-4000-8000-000000000001'), 'invalid', false);
set local role authenticated;
select lives_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000002', 'Hi', 'Body') $$, 'a send that failed does not count');
reset role;
select public.outreach_send_done((select id from public.outreach_messages where person_id = 'e3981000-0000-4000-8000-000000000002'), 'zm-2', 'th-2');
set local role authenticated;
select throws_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000001', 'Hi', 'Body') $$,
  '22023', 'You already wrote to this address, for Two.', 'refused once it was sent too');
set local request.jwt.claims = '{"sub":"e3980000-0000-4000-8000-00000000000b"}';
select lives_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000005', 'Hi', 'Body') $$,
  'another founder can still write to it');
reset role;

-- The radar does not list the second website at all.
update public.outreach_people set created_at = now() - interval '1 day' where id = 'e3981000-0000-4000-8000-000000000001';
insert into public.tasks (id, user_id, kind, status, payload, request_id) values
  ('e3983000-0000-4000-8000-000000000001', 'e3980000-0000-4000-8000-00000000000a', 'outreach_radar', 'running', '{}', gen_random_uuid());
select isnt(public.outreach_person_save('e3983000-0000-4000-8000-000000000001',
  '{"source":"maps","site":"six.test","name":"Six","email":"Owner@gmail.com","email_label":"sure","state":"waiting","backups":["x@six.test"]}'),
  null, 'the radar finds the address on a third website');
select is((select state || '/' || drop_reason || '/' || coalesce(email, 'none') from public.outreach_people where site = 'six.test'),
  'dropped/same address as one.test/none', 'it is dropped, with the reason');
select public.outreach_person_save('e3983000-0000-4000-8000-000000000001',
  '{"source":"maps","site":"three.test","name":"Three again","email":"hi@three.test","email_label":"sure","state":"waiting"}');
select is((select name || '/' || state from public.outreach_people where site = 'three.test'), 'Three again/waiting',
  'the same website read again is not its own double');

-- A send nobody confirmed ---------------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3980000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000003', 'Hi', 'Body') $$, 'Send');
select throws_ok($$ select public.outreach_send_settle('e3981000-0000-4000-8000-000000000003', true) $$, 'P0002', null,
  'nothing to confirm while it can still be resumed');
reset role;
update public.outreach_messages set created_at = now() - interval '22 hours' where person_id = 'e3981000-0000-4000-8000-000000000003';
set local role authenticated;
select is((public.outreach_send_begin('e3981000-0000-4000-8000-000000000003', 'New', 'New'))->>'subject', 'Hi', 'resumed within the day');
reset role;
update public.outreach_messages set created_at = now() - interval '23 hours' where person_id = 'e3981000-0000-4000-8000-000000000003';
set local role authenticated;
select throws_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000003', 'New', 'New') $$, 'P0001',
  'Gmail never confirmed your last email to them. Look in your Sent folder, then say if it is there.', 'then never again on its own');
set local request.jwt.claims = '{"sub":"e3980000-0000-4000-8000-00000000000b"}';
select throws_ok($$ select public.outreach_send_settle('e3981000-0000-4000-8000-000000000003', false) $$, 'P0002', null,
  'another founder cannot answer for them');
set local request.jwt.claims = '{"sub":"e3980000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_settle('e3981000-0000-4000-8000-000000000003', null) $$, '22023', null, 'an answer is needed');

-- Not in Sent: Send makes a new email.
select lives_ok($$ select public.outreach_send_settle('e3981000-0000-4000-8000-000000000003', false) $$, 'it is not in Sent');
select is((public.outreach_send_begin('e3981000-0000-4000-8000-000000000003', 'New', 'New'))->>'subject', 'New', 'so a new email can go');
reset role;
select is((select count(*)::int from public.outreach_messages where person_id = 'e3981000-0000-4000-8000-000000000003'
  and status = 'failed'), 1, 'the old one is failed');

-- In Sent: the person is written to, with no follow-up offered (Zernio gave no thread).
update public.outreach_messages set created_at = now() - interval '2 days'
  where person_id = 'e3981000-0000-4000-8000-000000000003' and status = 'sending';
set local role authenticated;
select lives_ok($$ select public.outreach_send_settle('e3981000-0000-4000-8000-000000000003', true) $$, 'it is in Sent');
reset role;
select is((select state || '/' || coalesce(next_followup_at::text, 'none') from public.outreach_people
  where id = 'e3981000-0000-4000-8000-000000000003'), 'sent/none', 'they are sent, with no follow-up due');
select ok((select sent_at = created_at from public.outreach_messages where person_id = 'e3981000-0000-4000-8000-000000000003'
  and status = 'sent'), 'sent on the day it was tried');
set local role authenticated;
select throws_ok($$ select public.outreach_send_begin('e3981000-0000-4000-8000-000000000003', 'Hi', 'Body') $$, '22023',
  'You already wrote to them.', 'and never written to twice');

-- A follow-up nobody confirmed.
reset role;
update public.outreach_people set next_followup_at = now() - interval '1 minute' where id = 'e3981000-0000-4000-8000-000000000002';
set local role authenticated;
select lives_ok($$ select public.outreach_reply_begin('e3981000-0000-4000-8000-000000000002', 'follow_up', 'Bump') $$, 'a follow-up');
reset role;
update public.outreach_messages set created_at = now() - interval '25 hours' where kind = 'follow_up'
  and person_id = 'e3981000-0000-4000-8000-000000000002';
set local role authenticated;
select throws_ok($$ select public.outreach_reply_begin('e3981000-0000-4000-8000-000000000002', 'follow_up', 'Bump') $$, 'P0001',
  null, 'is asked about too');
select lives_ok($$ select public.outreach_send_settle('e3981000-0000-4000-8000-000000000002', true) $$, 'it went out');
reset role;
select ok((select followups = 1 and next_followup_at > now() from public.outreach_people
  where id = 'e3981000-0000-4000-8000-000000000002'), 'and counts as the first follow-up');

-- An "unsubscribe" to a send nobody confirmed still blocks the address.
insert into public.outreach_messages (user_id, person_id, zernio_account_id, to_email, subject, body, created_at)
values ('e3980000-0000-4000-8000-00000000000a', 'e3981000-0000-4000-8000-000000000004', 'acc-a', 'hi@four.test', 'S', 'B', now() - interval '2 days');
select is(public.outreach_unsubscribe_note('acc-a', 'un-1', 'hi@four.test'), true, 'an unsubscribe is taken');
select ok(exists (select 1 from public.outreach_blocks where user_id = 'e3980000-0000-4000-8000-00000000000a'
  and value = 'hi@four.test'), 'and the address is blocked');

select lives_ok($$ insert into public.cmo_runs (user_id, kind, status) values
  ('e3980000-0000-4000-8000-00000000000a', 'refresh_ingredients', 'done') $$, 'every kind of run is still accepted');
select ok(not has_function_privilege('authenticated', 'public.outreach_send_unanswered(text, timestamptz)', 'execute'),
  'the helper is not a user''s to call');

select * from finish();
rollback;
