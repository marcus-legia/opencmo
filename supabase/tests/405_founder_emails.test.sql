-- 20270227050000: a failed weekly report frees its day, each unsubscribe stops only its own email, and what a founder is
-- told once: a lost connection and an account about to be deleted. The morning email's drafts and the weekly counts.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4050000-0000-4000-8000-00000000000' || n)::uuid $$;
insert into auth.users (id, email) select pg_temp.u(n), 'mail-' || n || '@test.local' from generate_series(1, 5) n;
insert into public.profiles (id, email, plan) select pg_temp.u(n), 'mail-' || n || '@test.local', case when n <= 2 then 'creator' else 'free' end from generate_series(1, 5) n
on conflict (id) do update set plan = excluded.plan, email = excluded.email;

-- The weekly report --------------------------------------------------------------------------------------------------
create temp table c as select * from public.email_log_claim(pg_temp.u(1), 'weekly', '{}');
select is((select count(*)::int from c), 1, 'claimed');
select public.email_log_done((select log_id from c), null, 'mail down');
select is((select count(*)::int from public.email_log_claim(pg_temp.u(1), 'weekly', '{}')), 1, 'one that failed is tried again');
select is((select count(*)::int from public.email_log_claim(pg_temp.u(1), 'weekly', '{}')), 0, 'and never twice');

-- Unsubscribing ------------------------------------------------------------------------------------------------------
select public.notify_settings_for(pg_temp.u(1));
create function pg_temp.token() returns uuid language sql security definer as $$ select unsubscribe_token from public.notify_settings where user_id = pg_temp.u(1) $$;
select ok(public.email_unsubscribe(pg_temp.token(), 'replies'), 'from the reply emails');
select is((select reply_alerts from public.outreach_settings where user_id = pg_temp.u(1)), false, 'they stop');
select is((select email_digest from public.notify_settings where user_id = pg_temp.u(1)), true, 'the morning email goes on');
update public.outreach_settings set reply_alerts = true where user_id = pg_temp.u(1);
select ok(public.email_unsubscribe(pg_temp.token()), 'an old link has no list');
select is((select email_digest from public.notify_settings where user_id = pg_temp.u(1)), false, 'it stops the morning email');
select is((select reply_alerts from public.outreach_settings where user_id = pg_temp.u(1)), true, 'and nothing else');
select ok(public.email_unsubscribe(gen_random_uuid(), 'replies'), 'an unknown token answers the same');

select public.outreach_mailbox_save(pg_temp.u(1), 'acc-405', 'me@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, person_name, email, email_label, checked_at, state, draft_subject, draft_body, draft_at) values
  ('e4051000-0000-4000-8000-000000000001', pg_temp.u(1), 'maps', 'one.test', 'One', 'Ana', 'hi@one.test', 'sure', now(), 'replied', null, null, null),
  ('e4051000-0000-4000-8000-000000000002', pg_temp.u(1), 'maps', 'two.test', 'Two', null, 'hi@two.test', 'sure', now(), 'waiting', 'About Two', 'Body', now() - interval '2 hours'),
  ('e4051000-0000-4000-8000-000000000003', pg_temp.u(1), 'maps', 'three.test', '', 'Bo', 'hi@three.test', 'sure', now(), 'waiting', 'About Three', 'Body', now());
insert into public.outreach_messages (user_id, person_id, kind, zernio_account_id, to_email, subject, body, status, sent_at) values
  (pg_temp.u(1), 'e4051000-0000-4000-8000-000000000001', 'first', 'acc-405', 'hi@one.test', 'S', 'B', 'sent', now() - interval '2 days');
insert into public.outreach_inbox (user_id, person_id, event, zernio_account_id, provider_message_id, thread_id, kind, status, body, received_at) values
  (pg_temp.u(1), 'e4051000-0000-4000-8000-000000000001', 'reply', 'acc-405', 'in-405', 'th-405', 'reply', 'done', 'Yes please', now() - interval '1 hour');
select is((select wants_email from public.outreach_reply_alerts_claim(10)), true, 'without the morning email, a reply is still told');

-- The morning email and the weekly report ----------------------------------------------------------------------------
select is(public.outreach_todo_for(pg_temp.u(1))->'drafts', '[{"name":"three.test","person":"Bo","subject":"About Three"},{"name":"Two","person":null,"subject":"About Two"}]'::jsonb,
  'the emails that are ready, newest first');
select is(public.outreach_todo_for(pg_temp.u(2))->'drafts', '[]'::jsonb, 'none for someone else');
update public.outreach_people set won_at = now(), won_cents = 420000, won_currency = 'USD' where id = 'e4051000-0000-4000-8000-000000000001';
select is(public.outreach_week_for(pg_temp.u(1), now() - interval '7 days'),
  '{"sent":1,"replied":1,"won":1,"earned":[{"currency":"USD","cents":420000}]}'::jsonb, 'the week');
select is(public.outreach_week_for(pg_temp.u(1), now() + interval '1 minute'), '{"sent":0,"replied":0,"won":0,"earned":[]}'::jsonb, 'a week with nothing in it');

-- Lost connections ---------------------------------------------------------------------------------------------------
create function pg_temp.told() returns text language sql as $$
  select coalesce(string_agg(email || ' ' || kind || coalesce(' ' || detail, ''), ', ' order by email, kind), '') from public.founder_notices_claim(50) $$;
select is(pg_temp.told(), '', 'nothing to tell');
update public.outreach_mailboxes set disconnected_at = now() - interval '5 minutes' where zernio_account_id = 'acc-405';
select is(pg_temp.told(), '', 'it may come straight back');
update public.outreach_mailboxes set disconnected_at = now() - interval '1 hour' where zernio_account_id = 'acc-405';
insert into public.social_accounts (id, user_id, platform, handle, zernio_account_id, status, updated_at) values
  ('e4052000-0000-4000-8000-000000000001', pg_temp.u(2), 'linkedin', 'mail-two', 'soc-1', 'error', now() - interval '1 hour'),
  ('e4052000-0000-4000-8000-000000000002', pg_temp.u(2), 'x', 'gone', 'soc-2', 'disconnected', now() - interval '9 days');
insert into public.social_accounts (user_id, platform, handle, zernio_account_id, status, updated_at, released_at) values
  (pg_temp.u(2), 'threads', 'mine', 'soc-3', 'disconnected', now() - interval '1 hour', now() - interval '1 hour');
select is(pg_temp.told(), 'mail-1@test.local mailbox_lost me@gmail.com, mail-2@test.local account_lost linkedin mail-two',
  'the founder is told; not about an old loss, nor one they removed');
select is(pg_temp.told(), '', 'once');
select public.founder_notice_release(pg_temp.u(2), 'account_lost', 'e4052000-0000-4000-8000-000000000001');
select is(pg_temp.told(), 'mail-2@test.local account_lost linkedin mail-two', 'one that could not be sent is tried again');
update public.founder_notices set told_at = now() - interval '4 days' where kind = 'account_lost';
select is(pg_temp.told(), 'mail-2@test.local account_lost linkedin mail-two', 'lost again later: told again');

-- About to be deleted ------------------------------------------------------------------------------------------------
update public.profiles set retention_from = now() - interval '12 months' + interval '20 days' where id in (pg_temp.u(2), pg_temp.u(3));
update public.profiles set retention_from = now() - interval '12 months' + interval '3 days' where id = pg_temp.u(4);
update public.profiles set retention_from = now() - interval '12 months' + interval '40 days' where id = pg_temp.u(5);
select is(pg_temp.told(), 'mail-3@test.local deletion_30, mail-4@test.local deletion_7', 'only accounts that never paid, 30 and 7 days before');
select is(pg_temp.told(), '', 'once each');
update public.profiles set retention_from = retention_from - interval '15 days' where id = pg_temp.u(3);
select is((select kind || ' ' || (happens_at - now() < interval '6 days')::text from public.founder_notices_claim(50)), 'deletion_7 true', 'and again in the last week, with the date');

select ok(not has_function_privilege('authenticated', 'public.founder_notices_claim(integer)', 'execute'), 'a user cannot claim them');
select ok(not has_table_privilege('authenticated', 'public.founder_notices', 'select'), 'nor read the table');

select * from finish();
rollback;
