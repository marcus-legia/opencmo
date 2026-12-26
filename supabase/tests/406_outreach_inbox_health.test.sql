-- 20270227060000: a mailbox's cold emails grow with the days it sent, and stop when mail bounces, is refused or is
-- unsubscribed from. Answers always go. The record belongs to the address, not to the connection.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(47);

insert into auth.users (id, email) values
  ('e4060000-0000-4000-8000-00000000000a', 'health-a@test.local'),
  ('e4060000-0000-4000-8000-00000000000b', 'health-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e4060000-0000-4000-8000-00000000000a', 'health-a@test.local', 'UTC', 'creator'),
  ('e4060000-0000-4000-8000-00000000000b', 'health-b@test.local', 'UTC', 'creator')
on conflict (id) do update set plan = excluded.plan;
insert into public.credit_ledger (user_id, delta, reason) values
  ('e4060000-0000-4000-8000-00000000000a', 500000, 'test grant'), ('e4060000-0000-4000-8000-00000000000b', 500000, 'test grant');
insert into public.outreach_settings (user_id, per_day, signature, postal_address) values
  ('e4060000-0000-4000-8000-00000000000a', 100, 'Marcus', '1 Main St, Austin, TX 78701, USA'),
  ('e4060000-0000-4000-8000-00000000000b', 100, 'Bo', '2 Main St, Austin, TX 78701, USA');

create function pg_temp.a() returns uuid language sql as $$ select 'e4060000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.p(n int) returns uuid language sql as $$ select ('e4061000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.sender() returns public.outreach_senders language sql as $$
  select * from public.outreach_senders where user_id = pg_temp.a() and address = 'me@agency.test' $$;
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state)
select pg_temp.p(n), pg_temp.a(), 'maps', 'p' || n || '.test', 'P' || n, 'hi@p' || n || '.test', 'sure', now(), 'waiting'
from generate_series(1, 200) n;
/** n first emails that went out some days ago, from person p_from on. */
create function pg_temp.went(p_from int, p_count int, p_days int) returns void language sql as $$
  insert into public.outreach_messages (user_id, person_id, zernio_account_id, from_email, to_email, subject, body, status,
    created_at, sent_at, provider_message_id, thread_id)
  select pg_temp.a(), pg_temp.p(n), 'acc-h', 'me@agency.test', 'hi@p' || n || '.test', 'Hi', 'Body', 'sent',
    now() - make_interval(days => p_days), now() - make_interval(days => p_days), 'zm-' || n, 'th-' || n
  from generate_series(p_from, p_from + p_count - 1) n;
  update public.outreach_people set state = 'sent' where id in (select pg_temp.p(n) from generate_series(p_from, p_from + p_count - 1) n);
$$;
create function pg_temp.bounce(n int, p_type text, p_action text, p_status text default null) returns void language sql as $$
  select public.outreach_inbox_note('bounce', 'acc-h', 'b-' || n || coalesce(p_status, ''), 'th-' || n, null, 'hi@p' || n || '.test', p_type, p_action, p_status) $$;

-- The steps -------------------------------------------------------------------------------------------------------------
select is((select array_agg(public.outreach_ramp_step(d) order by d) from unnest(array[0, 2, 3, 6, 10, 14, 21, 900]) d),
  array[10, 10, 15, 20, 30, 40, 50, 50], 'the steps');
select is(public.outreach_send_cap(pg_temp.a()), 50, 'no mailbox yet: the most one mailbox sends');
select public.outreach_mailbox_save(pg_temp.a(), 'acc-h', 'Me@Agency.test');
select is(public.outreach_send_cap(pg_temp.a()), 10, 'a new mailbox starts at 10, whatever the founder asked for');
select is(public.outreach_radar_need(pg_temp.a()), 0, 'and the radar looks for no more than it can send');
select pg_temp.went(101, 2, 0);
select is(public.outreach_ramp(pg_temp.a(), 'me@agency.test'), 10, 'today is not a day behind it');
select pg_temp.went(103, 1, 1);
select pg_temp.went(104, 2, 2);
select is(public.outreach_ramp(pg_temp.a(), 'me@agency.test'), 10, 'two days');
select pg_temp.went(106, 1, 5);
select is(public.outreach_ramp(pg_temp.a(), 'me@agency.test'), 15, 'three days it really sent');
select pg_temp.went(107, 1, 70);
select is(public.outreach_ramp(pg_temp.a(), 'me@agency.test'), 15, 'a day long ago does not count');
select pg_temp.went(108 + d, 1, 10 + d) from generate_series(0, 17) d;
select is(public.outreach_ramp(pg_temp.a(), 'me@agency.test'), 50, 'twenty-one days');
update public.outreach_settings set per_day = 20 where user_id = pg_temp.a();
select is(public.outreach_send_cap(pg_temp.a()), 20, 'the founder may send fewer');
update public.outreach_settings set per_day = 100 where user_id = pg_temp.a();

-- The domain ------------------------------------------------------------------------------------------------------------
select is((select array_agg(address) from public.outreach_domains_due(500) where user_id = pg_temp.a()), array['me@agency.test'], 'never read: due');
select public.outreach_domain_save(pg_temp.a(), 'me@agency.test', '{"ok": false}', true);
select is(public.outreach_send_cap(pg_temp.a()), 10, 'neither SPF nor DKIM: back to 10');
select is((select count(*)::int from public.outreach_domains_due(500) where user_id = pg_temp.a()), 0, 'just read');
update public.outreach_senders set domain_checked_at = now() - interval '25 hours' where user_id = pg_temp.a();
select is((select count(*)::int from public.outreach_domains_due(500) where user_id = pg_temp.a()), 1, 'something wrong: again the next day');
select public.outreach_domain_save(pg_temp.a(), 'me@agency.test', '{"ok": true}', false);
update public.outreach_senders set domain_checked_at = now() - interval '25 hours' where user_id = pg_temp.a();
select is((select count(*)::int from public.outreach_domains_due(500) where user_id = pg_temp.a()), 0, 'all well: once a week');
select is(public.outreach_send_cap(pg_temp.a()), 50, 'and the record is still there');

-- Bounces ----------------------------------------------------------------------------------------------------------------
select pg_temp.bounce(103, 'hard', 'remove', '5.1.1');
select pg_temp.bounce(104, 'hard', 'remove', '5.1.1');
select pg_temp.bounce(105, 'soft', 'retry', '4.2.2');
select is((pg_temp.sender()).paused_until, null, 'two dead addresses and a full mailbox: no stop');
select is((select count(*)::int from public.email_invalid_addresses where email in ('hi@p103.test', 'hi@p104.test')), 2, 'dead ones are shared');
select pg_temp.bounce(106, 'hard', 'remove', '5.1.1');
select is((pg_temp.sender()).pause_reason, 'bounces', 'the third stops it');
select is((pg_temp.sender()).pause_count, 3, 'three');
select is((pg_temp.sender()).pause_sent, 24, 'of the 24 sent in 30 days');
select ok((pg_temp.sender()).paused_until between now() + interval '71 hours' and now() + interval '73 hours', 'for three days');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e4060000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_begin('e4061000-0000-4000-8000-000000000001', 'Hi', 'Body') $$, 'P0001',
  'New emails are paused: too many came back. See Settings.', 'no first email');
select is(public.outreach_send_today() #>> '{pause,reason}', 'bounces', 'the founder sees why');
reset role;
update public.outreach_people set next_followup_at = now() - interval '1 minute' where id = pg_temp.p(101);
insert into public.outreach_inbox (user_id, person_id, event, zernio_account_id, provider_message_id, thread_id, status, kind, from_email, body, received_at)
values (pg_temp.a(), pg_temp.p(102), 'reply', 'acc-h', 'in-102', 'th-102', 'done', 'reply', 'hi@p102.test', 'Tell me more', now());
update public.outreach_people set state = 'replied' where id = pg_temp.p(102);
create temp table seen on commit drop as select id from public.outreach_inbox where provider_message_id = 'in-102';
grant select on seen to authenticated;
set local role authenticated;
select throws_ok($$ select public.outreach_reply_begin('e4061000-0000-4000-8000-000000000101', 'follow_up', 'Bump') $$, 'P0001',
  'New emails are paused: too many came back. See Settings.', 'no follow-up');
select lives_ok($$ select public.outreach_reply_begin('e4061000-0000-4000-8000-000000000102', 'answer', 'Sure', (select id from seen)) $$,
  'an answer goes');
reset role;
select is(public.outreach_sent_today(pg_temp.a()), 2, 'and takes nobody''s place today');
select is((select from_email from public.outreach_messages where person_id = pg_temp.p(102) and kind = 'answer'), 'me@agency.test',
  'the mailbox it left from is kept');

-- Disconnecting does not clear the record ----------------------------------------------------------------------------------
select public.outreach_mailbox_drop(pg_temp.a(), 'acc-h');
select public.outreach_mailbox_save(pg_temp.a(), 'acc-h', 'me@agency.test');
set local role authenticated;
select throws_ok($$ select public.outreach_send_begin('e4061000-0000-4000-8000-000000000001', 'Hi', 'Body') $$, 'P0001',
  null, 'connected again: still stopped');
select lives_ok($$ select public.outreach_sending_resume() $$, 'the founder starts again');
select is(public.outreach_send_today() -> 'pause', 'null'::jsonb, 'no stop');
select is((public.outreach_send_today() ->> 'ramp')::int, 10, 'from 10 again');
select lives_ok($$ select public.outreach_send_begin('e4061000-0000-4000-8000-000000000001', 'Hi', 'Body') $$, 'and emails go');
reset role;
select is((select from_email from public.outreach_messages where person_id = pg_temp.p(1)), 'me@agency.test', 'from this mailbox');
select pg_temp.bounce(108, 'hard', 'remove', '5.1.1');
select is((pg_temp.sender()).paused_until, null, 'an old email that bounces late does not stop it twice');

-- Refused, and unsubscribed ------------------------------------------------------------------------------------------------
-- Everything in this file happens at one now(): the record is moved back so the emails below come after it.
update public.outreach_senders set counts_from = now() - interval '4 hours' where user_id = pg_temp.a();
select pg_temp.went(20, 80, 0);
select pg_temp.bounce(20, 'hard', 'fix_configuration');
select pg_temp.bounce(21, 'hard', 'remove', '5.7.26');
select is((select state from public.outreach_people where id = pg_temp.p(20)), 'bounced', 'it never arrived');
select is((select count(*)::int from public.email_invalid_addresses where email in ('hi@p20.test', 'hi@p21.test')), 0,
  'the address is alive: not on the shared list');
select is((select count(*)::int from public.outreach_blocks where value in ('hi@p20.test', 'hi@p21.test')), 0, 'nor blocked');
select is((pg_temp.sender()).paused_until, null, 'two refusals');
select pg_temp.bounce(22, 'soft', 'retry', '4.7.28');
select is((pg_temp.sender()).pause_reason, 'refused', 'three servers refused it, of eighty');

update public.outreach_senders set paused_until = null, counts_from = now() - interval '4 hours' where user_id = pg_temp.a();
delete from public.outreach_inbox where user_id = pg_temp.a() and event = 'bounce';
select public.outreach_unsubscribe_note('acc-h', 'u-' || n, 'hi@p' || n || '.test') from generate_series(30, 33) n;
select is((pg_temp.sender()).paused_until, null, 'four of 82 unsubscribed: under 5%');
select public.outreach_unsubscribe_note('acc-h', 'u-34', 'hi@p34.test');
select is((pg_temp.sender()).pause_reason, 'unsubscribes', 'five: a stop');

-- Whose it is ----------------------------------------------------------------------------------------------------------------
select public.outreach_mailbox_save('e4060000-0000-4000-8000-00000000000b', 'acc-hb', 'bo@agency.test');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e4060000-0000-4000-8000-00000000000b"}';
select lives_ok($$ select public.outreach_sending_resume() $$, 'another founder');
reset role;
select isnt((pg_temp.sender()).paused_until, null, 'does not start this one');
select ok(not has_table_privilege('authenticated', 'public.outreach_senders', 'select, insert, update, delete'), 'nobody edits a record');
select ok(not has_function_privilege('authenticated', 'public.outreach_domain_save(uuid, text, jsonb, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.outreach_inbox_note(text, text, text, text, text, text, text, text, text)', 'execute'),
  'nor writes what DNS or a server said');
select ok(not has_function_privilege('anon', 'public.outreach_sending_resume()', 'execute'), 'signed out: nothing');

select * from finish();
rollback;
