-- 20270227080000: a free first search that failed is tried again, and someone who wrote back can be answered even when
-- their address once bounced for another founder.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(16);

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4080000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('e4081000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.r(n int) returns uuid language sql immutable as $$ select ('e4082000-0000-4000-8000-00000000000' || n)::uuid $$;
insert into auth.users (id, email) values (pg_temp.u(1), 'first-a@test.local'), (pg_temp.u(2), 'first-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  (pg_temp.u(1), 'first-a@test.local', 'UTC', 'free'), (pg_temp.u(2), 'first-b@test.local', 'UTC', 'starter')
on conflict (id) do update set plan = excluded.plan, timezone = excluded.timezone;

-- The free first search ------------------------------------------------------------------------------------------------
-- The sweep, for this account alone: how many searches of theirs are queued after it ran.
create function pg_temp.sweep() returns int language plpgsql as $$
begin
  perform public.outreach_radar_enqueue_due(500);
  return (select count(*)::int from public.tasks where user_id = pg_temp.u(1) and kind = 'outreach_radar' and status = 'queued');
end $$;
-- Its newest search fails, `p_ago` in the past.
create function pg_temp.fail(p_ago interval) returns void language sql as $$
  update public.tasks set status = 'failed', error = 'source down', finished_at = now() - p_ago
  where user_id = pg_temp.u(1) and status = 'queued';
$$;
select public.outreach_zones_from_ferreto(pg_temp.u(1), '[{"who":"Caterers","source":"maps","query":"catering company"}]'::jsonb, null);
select is(pg_temp.sweep(), 0, 'the sweep never starts the first look itself: onboarding does');
select isnt(public.outreach_radar_preview(pg_temp.u(1)), null, 'onboarding starts it');
select pg_temp.fail(interval '10 minutes');
select is((select status from public.outreach_settings where user_id = pg_temp.u(1)), 'failed', 'it fails');
select is(pg_temp.sweep(), 0, 'not again within the hour');
update public.tasks set finished_at = now() - interval '61 minutes' where user_id = pg_temp.u(1);
select is(pg_temp.sweep(), 1, 'an hour later it runs again');
select is(pg_temp.sweep(), 1, 'one at a time');
select is((select count(*)::int from public.credit_ledger where user_id = pg_temp.u(1)), 0, 'for no credits');
select pg_temp.fail(interval '2 hours');
select is(pg_temp.sweep(), 1, 'a third time');
select pg_temp.fail(interval '2 hours');
select is(pg_temp.sweep(), 0, 'then once a day');
insert into public.tasks (user_id, kind, payload, status, request_id, finished_at)
  select pg_temp.u(1), 'outreach_radar', '{"preview":true}', 'failed', gen_random_uuid(), now() - interval '2 days' from generate_series(1, 4);
update public.tasks set finished_at = now() - interval '2 days' where user_id = pg_temp.u(1);
select is(pg_temp.sweep(), 0, 'seven tries at most');
delete from public.tasks where id in (select id from public.tasks where user_id = pg_temp.u(1) limit 4);
update public.outreach_settings set preview_at = now() where user_id = pg_temp.u(1);
select is(pg_temp.sweep(), 0, 'and never after a look that finished');

-- The answer -----------------------------------------------------------------------------------------------------------
select public.outreach_mailbox_save(pg_temp.u(2), 'acc-408', 'b@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state, next_followup_at) values
  (pg_temp.p(1), pg_temp.u(2), 'maps', 'one.test', 'One', 'hi@one.test', 'sure', now(), 'sent', null),
  (pg_temp.p(2), pg_temp.u(2), 'maps', 'two.test', 'Two', 'hi@two.test', 'sure', now(), 'sent', now() - interval '1 hour');
insert into public.outreach_messages (user_id, person_id, kind, zernio_account_id, to_email, subject, body, status, sent_at, thread_id, provider_message_id)
  select user_id, id, 'first', 'acc-408', email, 'Hi', 'Body', 'sent', now() - interval '5 days', 't-' || site, 'm-' || site
  from public.outreach_people where id in (pg_temp.p(1), pg_temp.p(2));
insert into public.outreach_inbox (id, user_id, person_id, event, zernio_account_id, provider_message_id) values
  (pg_temp.r(1), pg_temp.u(2), pg_temp.p(1), 'reply', 'acc-408', 'in-408');
select is(public.outreach_inbox_apply(pg_temp.r(1), 'hi@one.test', 'Re: Hi', 'What does it cost?', 'reply'), 'reply', 'they write back');
insert into public.email_invalid_addresses (email, reason) values ('hi@one.test', 'bounced'), ('hi@two.test', 'bounced');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e4080000-0000-4000-8000-000000000002"}';
select is((public.outreach_reply_begin(pg_temp.p(1), 'answer', 'It is $400.', pg_temp.r(1)))->>'to', 'hi@one.test',
  'an address they wrote from can be answered');
select throws_ok($$ select public.outreach_reply_begin(pg_temp.p(2), 'follow_up', 'Still keen?') $$, '22023',
  'That address does not exist: mail to it comes back.', 'a follow-up never goes to a dead address');
select public.outreach_block_set('hi@one.test', true);
select throws_ok($$ select public.outreach_reply_begin(pg_temp.p(1), 'answer', 'It is $400.', pg_temp.r(1)) $$, '22023',
  'You blocked this address.', 'a blocked address still gets nothing');
reset role;
select is(has_function_privilege('authenticated', 'public.outreach_radar_enqueue_due(integer)', 'execute'), false, 'the sweep is not for users');

select * from finish();
rollback;
