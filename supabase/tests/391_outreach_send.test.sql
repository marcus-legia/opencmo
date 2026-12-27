-- 20270222040000: Gmail and Send. Every rule before Zernio is called: a mailbox, a checked address, not blocked, not
-- invalid, one first email per person, the day's cap; then sent or failed.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(38);

insert into auth.users (id, email) values
  ('e3910000-0000-4000-8000-00000000000a', 'send-a@test.local'),
  ('e3910000-0000-4000-8000-00000000000b', 'send-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3910000-0000-4000-8000-00000000000a', 'send-a@test.local', 'UTC', 'creator'),
  ('e3910000-0000-4000-8000-00000000000b', 'send-b@test.local', 'UTC', 'free')
on conflict (id) do update set plan = excluded.plan;
-- The day's count follows the founder's own day: a zone where midnight is far off, so "11 minutes ago" is today whenever this runs.
update public.profiles set timezone = case when extract(hour from now() at time zone 'UTC') between 6 and 17 then 'UTC' else 'Etc/GMT-12' end
where id = 'e3910000-0000-4000-8000-00000000000a';
insert into public.credit_ledger (user_id, delta, reason) values ('e3910000-0000-4000-8000-00000000000a', 5000, 'test grant');
insert into public.outreach_settings (user_id, per_day) values ('e3910000-0000-4000-8000-00000000000a', 2);
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state) values
  ('e3911000-0000-4000-8000-000000000001', 'e3910000-0000-4000-8000-00000000000a', 'maps', 'one.test', 'One', 'hi@one.test', 'sure', now(), 'waiting'),
  ('e3911000-0000-4000-8000-000000000002', 'e3910000-0000-4000-8000-00000000000a', 'maps', 'two.test', 'Two', 'hi@two.test', 'sure', now(), 'waiting'),
  ('e3911000-0000-4000-8000-000000000003', 'e3910000-0000-4000-8000-00000000000a', 'maps', 'three.test', 'Three', 'hi@three.test', 'unclear', null, 'unchecked'),
  ('e3911000-0000-4000-8000-000000000004', 'e3910000-0000-4000-8000-00000000000a', 'maps', 'four.test', 'Four', 'hi@four.test', 'sure', now(), 'waiting'),
  ('e3911000-0000-4000-8000-000000000005', 'e3910000-0000-4000-8000-00000000000a', 'maps', 'five.test', 'Five', 'gone@five.test', 'sure', now(), 'waiting'),
  ('e3911000-0000-4000-8000-000000000006', 'e3910000-0000-4000-8000-00000000000a', 'maps', 'six.test', 'Six', 'hi@six.test', 'sure', now(), 'waiting');
insert into public.email_invalid_addresses (email, reason) values ('gone@five.test', 'bounced');

select is(public.outreach_send_cap('e3910000-0000-4000-8000-00000000000a'), 2, 'the cap is the founder''s emails a day');
update public.outreach_settings set per_day = 500 where user_id = 'e3910000-0000-4000-8000-00000000000a';
select is(public.outreach_send_cap('e3910000-0000-4000-8000-00000000000a'), 50, 'never above the most one mailbox sends');
update public.outreach_settings set per_day = 2 where user_id = 'e3910000-0000-4000-8000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000001', 'Hi', 'Body') $$,
  'P0001', 'Connect your Gmail first.', 'no mailbox, no send');
reset role;

select lives_ok($$ select public.outreach_mailbox_save('e3910000-0000-4000-8000-00000000000a', 'acc-1', 'Founder@Gmail.com') $$, 'mailbox saved');
select is((select address from public.outreach_mailboxes where user_id = 'e3910000-0000-4000-8000-00000000000a'), 'founder@gmail.com', 'lower case');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_signature_set('Marcus, Ferreto') $$, 'signature');
select lives_ok($$ select public.outreach_address_set('1 Main St, Austin, TX 78701, USA') $$, 'postal address');
select lives_ok($$ select public.outreach_block_set('https://www.Four.test/about', true) $$, 'a domain from a pasted link');
select is((select value from public.outreach_blocks where user_id = 'e3910000-0000-4000-8000-00000000000a'), 'four.test', 'kept as the domain');
select throws_ok($$ select public.outreach_block_set('not a domain', true) $$, '22023', null, 'nonsense refused');

select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000003', 'Hi', 'Body') $$,
  '22023', null, 'an unchecked address waits');
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000004', 'Hi', 'Body') $$,
  '22023', 'You blocked this address.', 'a blocked domain');
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000005', 'Hi', 'Body') $$,
  '22023', null, 'an address that does not exist');

select is((public.outreach_send_begin('e3911000-0000-4000-8000-000000000001', 'Hi', 'Body'))->>'body',
  E'Body\n\nMarcus, Ferreto\n1 Main St, Austin, TX 78701, USA\n\nIf this isn''t relevant, just reply "no" and I won''t write again.', 'signature and the stop line');
select is((public.outreach_send_begin('e3911000-0000-4000-8000-000000000001', 'Other', 'Other'))->>'subject', 'Hi',
  'a second click gets the message in flight, not a new one');
reset role;
select is((select count(*)::int from public.outreach_messages where person_id = 'e3911000-0000-4000-8000-000000000001'), 1, 'one message');
select is((select draft_body from public.outreach_people where id = 'e3911000-0000-4000-8000-000000000001'), 'Body',
  'the card keeps the email as sent');

select lives_ok($$ select public.outreach_send_done((select id from public.outreach_messages
  where person_id = 'e3911000-0000-4000-8000-000000000001'), 'zm-1', 'th-1') $$, 'Zernio took it');
select is((select state from public.outreach_people where id = 'e3911000-0000-4000-8000-000000000001'), 'sent', 'the person is sent');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000001', 'Hi', 'Body') $$,
  '22023', 'You already wrote to them.', 'never twice');
select lives_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000002', 'Hi', 'Body') $$, 'the second of two today');
select is(public.outreach_send_today() - array['ramp', 'pause', 'domain', 'domainCheckedAt'], '{"sent": 2, "cap": 2}'::jsonb, 'the founder sees two of two');
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000006', 'Hi', 'Body') $$,
  'P0001', null, 'the third is over the cap');
reset role;

select lives_ok($$ select public.outreach_send_failed((select id from public.outreach_messages
  where person_id = 'e3911000-0000-4000-8000-000000000002'), 'auth_failed', true) $$, 'a send that failed');
select isnt((select disconnected_at from public.outreach_mailboxes where user_id = 'e3910000-0000-4000-8000-00000000000a'), null,
  'and the mailbox is marked to reconnect');

-- Connected again with another Gmail: the old one comes back to be deleted at Zernio; the same one does not.
select is(public.outreach_mailbox_save('e3910000-0000-4000-8000-00000000000a', 'acc-2', 'other@gmail.com'), 'acc-1',
  'the replaced mailbox is handed back');
select is(public.outreach_mailbox_save('e3910000-0000-4000-8000-00000000000a', 'acc-2', 'other@gmail.com'), null,
  'the same one is not');

-- A message in flight from the old mailbox is not resumed from the new one. While it is recent, nothing new goes out,
-- and the address cannot change under it.
update public.outreach_settings set per_day = 10 where user_id = 'e3910000-0000-4000-8000-00000000000a';
insert into public.outreach_messages (id, user_id, person_id, zernio_account_id, to_email, subject, body)
values ('e3912000-0000-4000-8000-000000000001', 'e3910000-0000-4000-8000-00000000000a',
  'e3911000-0000-4000-8000-000000000006', 'acc-1', 'hi@six.test', 'Old', 'Old body');
update public.outreach_people set backups = '["info@six.test"]' where id = 'e3911000-0000-4000-8000-000000000006';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000006', 'New', 'New body') $$,
  'P0001', null, 'a recent send that cannot be resumed blocks a new one');
select throws_ok($$ select public.outreach_person_use_email('e3911000-0000-4000-8000-000000000006', 'info@six.test') $$,
  'P0001', null, 'no change of address while an email is going out');
reset role;

-- Ten minutes on, it is closed as unknown: it still counts against the day, and a late confirmation still sends.
update public.outreach_messages set created_at = now() - interval '11 minutes' where id = 'e3912000-0000-4000-8000-000000000001';
select is(public.outreach_sent_today('e3910000-0000-4000-8000-00000000000a'), 2, 'counted before');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000a"}';
select is((public.outreach_send_begin('e3911000-0000-4000-8000-000000000006', 'New', 'New body'))->>'account', 'acc-2',
  'then the new message goes from the connected mailbox');
reset role;
select is((select status from public.outreach_messages where id = 'e3912000-0000-4000-8000-000000000001'), 'unknown',
  'the old one is unknown, not failed');
select is(public.outreach_sent_today('e3910000-0000-4000-8000-00000000000a'), 3, 'and still counts against the day');

-- A blocked address is refused even for a message already in flight.
insert into public.outreach_messages (user_id, person_id, zernio_account_id, to_email, subject, body)
values ('e3910000-0000-4000-8000-00000000000a', 'e3911000-0000-4000-8000-000000000004', 'acc-2', 'hi@four.test', 'S', 'B');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000004', 'Hi', 'Body') $$,
  '22023', 'You blocked this address.', 'a retry is checked like a first send');

-- Disconnect removes only the account Zernio let go of.
select lives_ok($$ select public.outreach_mailbox_remove('acc-1') $$, 'an old account id');
reset role;
select is((select zernio_account_id from public.outreach_mailboxes where user_id = 'e3910000-0000-4000-8000-00000000000a'),
  'acc-2', 'leaves the mailbox connected now');

-- No plan: no send, and a mailbox left from a lapsed plan is cleaned up.
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state) values
  ('e3911000-0000-4000-8000-000000000009', 'e3910000-0000-4000-8000-00000000000b', 'maps', 'nine.test', 'Nine', 'hi@nine.test', 'sure', now(), 'waiting');
select public.outreach_mailbox_save('e3910000-0000-4000-8000-00000000000b', 'acc-b', 'b@gmail.com');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3910000-0000-4000-8000-00000000000b"}';
select throws_ok($$ select public.outreach_send_begin('e3911000-0000-4000-8000-000000000009', 'Hi', 'Body') $$,
  'P0402', 'Add credits to use this. Everything Ferreto found for you stays here.', 'no plan, no send');
reset role;
select is((select array_agg(zernio_account_id) from public.lapsed_outreach_mailboxes(100)
  where user_id in ('e3910000-0000-4000-8000-00000000000a', 'e3910000-0000-4000-8000-00000000000b')),
  array['acc-b'], 'only the lapsed founder''s mailbox is listed for cleanup');

select * from finish();
rollback;
