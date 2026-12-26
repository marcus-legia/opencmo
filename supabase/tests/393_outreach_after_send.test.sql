-- 20270222050000: after the first email. Follow-ups (when due, at most two, in the thread), replies found by mailbox and
-- thread only, "no" and unsubscribe block for good, a hard bounce goes on the shared list, silent threads close.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(63);

insert into auth.users (id, email) values
  ('e3930000-0000-4000-8000-00000000000a', 'after-a@test.local'),
  ('e3930000-0000-4000-8000-00000000000b', 'after-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3930000-0000-4000-8000-00000000000a', 'after-a@test.local', 'UTC', 'creator'),
  ('e3930000-0000-4000-8000-00000000000b', 'after-b@test.local', 'UTC', 'creator')
on conflict (id) do update set plan = excluded.plan;
insert into public.outreach_settings (user_id, per_day, signature, postal_address) values
  ('e3930000-0000-4000-8000-00000000000a', 10, 'Marcus', '1 Main St, Austin, TX 78701, USA');
select public.outreach_mailbox_save('e3930000-0000-4000-8000-00000000000a', 'acc-a', 'founder@gmail.com');
select public.outreach_mailbox_save('e3930000-0000-4000-8000-00000000000b', 'acc-b', 'other@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, person_name, email, email_label, checked_at, state) values
  ('e3931000-0000-4000-8000-000000000001', 'e3930000-0000-4000-8000-00000000000a', 'maps', 'one.test', 'One', 'Ana', 'hi@one.test', 'sure', now(), 'waiting'),
  ('e3931000-0000-4000-8000-000000000002', 'e3930000-0000-4000-8000-00000000000a', 'maps', 'two.test', 'Two', null, 'hi@two.test', 'sure', now(), 'waiting'),
  ('e3931000-0000-4000-8000-000000000003', 'e3930000-0000-4000-8000-00000000000a', 'maps', 'three.test', 'Three', null, 'hi@three.test', 'sure', now(), 'waiting'),
  ('e3931000-0000-4000-8000-000000000004', 'e3930000-0000-4000-8000-00000000000a', 'maps', 'four.test', 'Four', null, 'hi@four.test', 'sure', now(), 'waiting'),
  ('e3931000-0000-4000-8000-000000000005', 'e3930000-0000-4000-8000-00000000000a', 'maps', 'five.test', 'Five', null, 'hi@five.test', 'sure', now(), 'waiting'),
  ('e3931000-0000-4000-8000-000000000006', 'e3930000-0000-4000-8000-00000000000a', 'maps', 'six.test', 'Six', null, 'hi@six.test', 'sure', now(), 'waiting');
-- First emails 1–4 and 6 went out (as `outreach_send_begin` leaves them), then Zernio confirmed each.
insert into public.outreach_messages (id, user_id, person_id, zernio_account_id, to_email, subject, body) values
  ('e3932000-0000-4000-8000-000000000001', 'e3930000-0000-4000-8000-00000000000a', 'e3931000-0000-4000-8000-000000000001', 'acc-a', 'hi@one.test', 'Hello', 'Body'),
  ('e3932000-0000-4000-8000-000000000002', 'e3930000-0000-4000-8000-00000000000a', 'e3931000-0000-4000-8000-000000000002', 'acc-a', 'hi@two.test', 'Hello', 'Body'),
  ('e3932000-0000-4000-8000-000000000003', 'e3930000-0000-4000-8000-00000000000a', 'e3931000-0000-4000-8000-000000000003', 'acc-a', 'hi@three.test', 'Hello', 'Body'),
  ('e3932000-0000-4000-8000-000000000004', 'e3930000-0000-4000-8000-00000000000a', 'e3931000-0000-4000-8000-000000000004', 'acc-a', 'hi@four.test', 'Hello', 'Body'),
  ('e3932000-0000-4000-8000-000000000006', 'e3930000-0000-4000-8000-00000000000a', 'e3931000-0000-4000-8000-000000000006', 'acc-a', 'hi@six.test', 'Hello', 'Body');
select public.outreach_send_done('e3932000-0000-4000-8000-000000000001', 'zm-1', 'th-1');
select public.outreach_send_done('e3932000-0000-4000-8000-000000000002', 'zm-2', 'th-2');
select public.outreach_send_done('e3932000-0000-4000-8000-000000000003', 'zm-3', 'th-3');
select public.outreach_send_done('e3932000-0000-4000-8000-000000000004', 'zm-4', 'th-4');
select public.outreach_send_done('e3932000-0000-4000-8000-000000000006', 'zm-6', 'th-6');

-- The follow-up clock --------------------------------------------------------------------------------------------------
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000001'), 'sent', 'sent');
select ok((select next_followup_at between now() + interval '71 hours' and now() + interval '73 hours'
  from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000001'), 'the first follow-up is three days out');
select is(public.outreach_followups_due('e3930000-0000-4000-8000-00000000000a'), 0, 'nothing due yet');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'follow_up', 'Bump') $$,
  '22023', 'The next follow-up is not due yet.', 'not before it is due');
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Thanks') $$,
  '22023', 'They have not written back.', 'no answer without a reply');
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'later', 'x') $$,
  '22023', 'Unknown kind of email.', 'only two kinds');
reset role;

update public.outreach_people set next_followup_at = now() - interval '1 minute' where id = 'e3931000-0000-4000-8000-000000000001';
select is(public.outreach_followups_due('e3930000-0000-4000-8000-00000000000a'), 1, 'one follow-up due');
select is(public.outreach_radar_need('e3930000-0000-4000-8000-00000000000a'), 10 - 1 - 1,
  'the radar finds fewer: one waiting, one follow-up due');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select is((public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'follow_up', 'Bump'))->>'body',
  E'Bump\n\nMarcus\n1 Main St, Austin, TX 78701, USA\n\nIf this isn''t relevant, just reply "no" and I won''t write again.', 'a follow-up keeps the stop line');
select is((public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'follow_up', 'Other'))->>'body',
  E'Bump\n\nMarcus\n1 Main St, Austin, TX 78701, USA\n\nIf this isn''t relevant, just reply "no" and I won''t write again.', 'a second click resumes it');
reset role;
select is((select reply_to || ' ' || thread_id || ' ' || step from public.outreach_messages
  where person_id = 'e3931000-0000-4000-8000-000000000001' and kind = 'follow_up'), 'zm-1 th-1 1', 'in the thread, as step 1');
select is((select count(*)::int from public.outreach_messages where person_id = 'e3931000-0000-4000-8000-000000000001'), 2,
  'one follow-up, however many clicks');
select lives_ok($$ select public.outreach_send_done((select id from public.outreach_messages
  where person_id = 'e3931000-0000-4000-8000-000000000001' and kind = 'follow_up'), 'zm-1b', null) $$, 'the follow-up went');
select ok((select followups = 1 and next_followup_at between now() + interval '95 hours' and now() + interval '97 hours'
  from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000001'), 'the second is four days later');
select is(public.outreach_sent_today('e3930000-0000-4000-8000-00000000000a'), 6, 'follow-ups count against the day');

-- Replies ----------------------------------------------------------------------------------------------------------------
select is(public.outreach_inbox_note('reply', 'acc-b', 'in-x', 'th-1', null, null, null, null), null,
  'another founder''s mailbox finds nothing');
select is(public.outreach_inbox_note('reply', 'acc-a', 'in-x', 'th-unknown', 'zm-unknown', null, null, null), null,
  'a thread we never wrote in finds nothing');
select isnt(public.outreach_inbox_note('reply', 'acc-a', 'in-1', 'th-1', null, null, null, null), null, 'a reply is kept');
select is(public.outreach_inbox_note('reply', 'acc-a', 'in-1', 'th-1', null, null, null, null), null, 'the same reply once');
select is(public.outreach_inbox_apply((select id from public.outreach_inbox where provider_message_id = 'in-1'),
  'Founder@Gmail.com', 'Re: Hello', 'my own', 'reply'), 'ignored', 'the founder''s own mail is not a reply');
select public.outreach_inbox_note('reply', 'acc-a', 'in-2', null, 'zm-1b', null, null, null);
select is(public.outreach_inbox_apply((select id from public.outreach_inbox where provider_message_id = 'in-2'),
  'hi@one.test', 'Out of office', 'Away', 'auto'), 'auto', 'found by the follow-up''s id too');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000001'), 'sent',
  'an auto-reply changes nothing');
select public.outreach_inbox_note('reply', 'acc-a', 'in-3', 'th-1', null, null, null, null);
select is(public.outreach_inbox_apply((select id from public.outreach_inbox where provider_message_id = 'in-3'),
  'ana@one.test', 'Re: Hello', 'Tell me more', 'reply'), 'reply', 'a real reply, from a colleague');
select ok((select state = 'replied' and next_followup_at is null from public.outreach_people
  where id = 'e3931000-0000-4000-8000-000000000001'), 'replied, and no more follow-ups');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'follow_up', 'Bump') $$,
  '22023', 'They are no longer waiting for a follow-up.', 'no follow-up after a reply');
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Sure',
  (select id from public.outreach_inbox where provider_message_id = 'in-2')) $$,
  'P0001', 'They wrote again. Refresh to read it before you answer.', 'an answer is to the reply the founder read');
reset role;
select public.outreach_inbox_note('reply', 'acc-a', 'in-3b', 'th-1', null, null, null, null);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Sure',
  (select id from public.outreach_inbox where provider_message_id = 'in-3')) $$,
  'P0001', 'Ferreto is still reading a reply from them. Try again in a few minutes.', 'nor while a newer one is read');
reset role;
update public.outreach_inbox set status = 'failed', created_at = now() + interval '1 second' where provider_message_id = 'in-3b';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Sure',
  (select id from public.outreach_inbox where provider_message_id = 'in-3')) $$,
  'P0001', 'They wrote again, but Ferreto could not read it. Open the thread in Gmail.', 'nor after it could not be read');
reset role;
update public.outreach_inbox set status = 'ignored' where provider_message_id = 'in-3b';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select is((public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Sure, here it is',
  (select id from public.outreach_inbox where provider_message_id = 'in-3')))->>'body',
  E'Sure, here it is\n\nMarcus', 'an answer has no stop line');
reset role;
select is((select reply_to from public.outreach_messages where person_id = 'e3931000-0000-4000-8000-000000000001'
  and kind = 'answer'), 'in-3', 'it answers their reply');
select is((select to_email from public.outreach_messages where person_id = 'e3931000-0000-4000-8000-000000000001'
  and kind = 'answer'), 'ana@one.test', 'to whoever wrote it');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000b"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Hi') $$,
  'P0002', null, 'another founder cannot write in the thread');
select is((select count(*)::int from public.outreach_inbox), 0, 'nor read it');
reset role;

-- No, unsubscribe, bounces -------------------------------------------------------------------------------------------
select public.outreach_inbox_note('reply', 'acc-a', 'in-4', 'th-2', null, null, null, null);
select is(public.outreach_inbox_apply((select id from public.outreach_inbox where provider_message_id = 'in-4'),
  'Boss@Two.test', 'Re: Hello', 'no', 'no'), 'no', 'a no');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000002'), 'declined', 'declined');
select is((select array_agg(value order by value) from public.outreach_blocks where user_id = 'e3930000-0000-4000-8000-00000000000a'),
  array['boss@two.test', 'hi@two.test'], 'both addresses blocked for good');

select is(public.outreach_inbox_note('bounce', 'acc-a', 'b-1', 'th-3', null, 'someone@else.test', 'hard', 'remove'), null, 'bounce noted');
select is((select count(*)::int from public.email_invalid_addresses where email = 'someone@else.test'), 0,
  'a bounce for an address we did not write to changes nothing');
select public.outreach_inbox_note('bounce', 'acc-a', 'b-2', 'th-3', null, 'HI@three.test', 'hard', 'remove');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000003'), 'bounced', 'a hard bounce');
select is((select reason from public.email_invalid_addresses where email = 'hi@three.test'), 'bounced', 'on the shared list');
select is((select count(*)::int from public.outreach_blocks where value = 'hi@three.test'), 1, 'and the founder''s block list');
select public.outreach_inbox_note('bounce', 'acc-a', 'b-3', 'th-4', null, 'hi@four.test', 'soft', 'retry');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000004'), 'sent',
  'a soft bounce changes nothing');
select public.outreach_inbox_note('bounce', 'acc-a', 'b-4', 'th-4', null, 'hi@four.test', 'soft', 'remove');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000004'), 'sent',
  'Zernio''s "remove" alone is not a hard bounce');
select is((select count(*)::int from public.email_invalid_addresses where email = 'hi@four.test'), 0,
  'and the shared list does not take it');

-- A reply not sorted yet holds the follow-up: it may be a "no".
update public.outreach_people set next_followup_at = now() - interval '1 minute' where id = 'e3931000-0000-4000-8000-000000000004';
select public.outreach_inbox_note('reply', 'acc-a', 'in-5', 'th-4', null, null, null, null);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000004', 'follow_up', 'Bump') $$,
  'P0001', 'Ferreto is still reading a reply from them. Try again in a few minutes.', 'no follow-up while a reply is read');
reset role;
update public.outreach_inbox set status = 'failed' where provider_message_id = 'in-5';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000004', 'follow_up', 'Bump') $$,
  'P0001', 'They wrote back, but Ferreto could not read it. Open the thread in Gmail.', 'nor after the read failed');
reset role;

select is(public.outreach_unsubscribe_note('acc-a', 'u-1', 'stranger@x.test'), false, 'a stranger''s unsubscribe changes nothing');
select is(public.outreach_unsubscribe_note('acc-a', 'u-2', 'HI@four.test'), true, 'an unsubscribe');
select is(public.outreach_unsubscribe_note('acc-a', 'u-2', 'hi@four.test'), false, 'once');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000004'), 'declined',
  'unsubscribed is declined');

-- Silent threads close, and open again if they write --------------------------------------------------------------------
update public.outreach_people set followups = 2, next_followup_at = now() - interval '1 minute'
where id = 'e3931000-0000-4000-8000-000000000006';
select is(public.outreach_close_silent(), 1, 'one silent thread closed');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000006'), 'done', 'done');
select public.outreach_inbox_note('reply', 'acc-a', 'in-6', 'th-6', null, null, null, null);
select public.outreach_inbox_apply((select id from public.outreach_inbox where provider_message_id = 'in-6'),
  'hi@six.test', 'Re: Hello', 'Sorry, late', 'reply');
select is((select state from public.outreach_people where id = 'e3931000-0000-4000-8000-000000000006'), 'replied',
  'writing back opens it again');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_person_close('e3931000-0000-4000-8000-000000000006') $$, 'Done');
select throws_ok($$ select public.outreach_person_close('e3931000-0000-4000-8000-000000000006') $$, '22023', null,
  'already closed');
reset role;

-- Reading again, a lost mailbox -----------------------------------------------------------------------------------------
select public.outreach_inbox_note('reply', 'acc-a', 'in-7', 'th-6', null, null, null, null);
update public.outreach_inbox set created_at = now() - interval '10 minutes' where provider_message_id = 'in-7';
select is((select count(*)::int from public.outreach_inbox_pending(50)), 1, 'a reply still to read');
select public.outreach_inbox_retry((select id from public.outreach_inbox where provider_message_id = 'in-7')) from generate_series(1, 5);
select is((select status from public.outreach_inbox where provider_message_id = 'in-7'), 'failed', 'five tries, then failed');

select public.outreach_unsubscribe_checked('acc-a', now() - interval '3 hours');
select public.outreach_unsubscribe_checked('acc-a', now() - interval '9 hours');
select public.outreach_unsubscribe_checked('acc-a', now() - interval '1 hour', false);
select ok((select unsubscribes_tried_at is not null from public.outreach_mailboxes where zernio_account_id = 'acc-a'),
  'an unfinished search records the try');
select is((select since from public.outreach_unsubscribe_boxes(10) where zernio_account_id = 'acc-a'),
  now() - interval '4 hours', 'the next search starts an hour before the last one that worked, never earlier');
update public.outreach_mailboxes set unsubscribes_checked_at = now() - interval '90 days' where zernio_account_id = 'acc-a';
select is((select since from public.outreach_unsubscribe_boxes(10) where zernio_account_id = 'acc-a'),
  now() - interval '60 days', 'and never more than 60 days back');

select is(public.outreach_mailbox_lost('acc-a'), true, 'Zernio says the mailbox is lost');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3930000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_reply_begin('e3931000-0000-4000-8000-000000000001', 'answer', 'Hi') $$,
  'P0001', 'Your Gmail lost its connection. Connect it again in Settings.', 'no answer from a lost mailbox');
reset role;

select ok(not has_function_privilege('authenticated',
  'public.outreach_inbox_note(text, text, text, text, text, text, text, text, text)', 'execute'), 'the webhook''s functions are the service''s');

select * from finish();
rollback;
