-- 20270227090000: a follow-up written ahead for each person, once for each step, for no credits.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(22);

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4090000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('e4091000-0000-4000-8000-00000000000' || n)::uuid $$;
insert into auth.users (id, email) values (pg_temp.u(1), 'fu-a@test.local'), (pg_temp.u(2), 'fu-b@test.local'), (pg_temp.u(3), 'fu-c@test.local');
insert into public.profiles (id, email, timezone, plan) values
  (pg_temp.u(1), 'fu-a@test.local', 'UTC', 'starter'), (pg_temp.u(2), 'fu-b@test.local', 'UTC', 'free'),
  (pg_temp.u(3), 'fu-c@test.local', 'UTC', 'starter')
on conflict (id) do update set plan = excluded.plan, timezone = excluded.timezone;
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(1), 50000, 'test top-up'), (pg_temp.u(3), 50000, 'test top-up');
insert into public.outreach_mailboxes (user_id, zernio_account_id, address) values
  (pg_temp.u(1), 'acc-409', 'a@gmail.com'), (pg_temp.u(2), 'acc-409b', 'b@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state, followups, next_followup_at) values
  (pg_temp.p(1), pg_temp.u(1), 'maps', 'one.test', 'One', 'hi@one.test', 'sure', now(), 'sent', 0, now() - interval '1 hour'),
  (pg_temp.p(2), pg_temp.u(1), 'maps', 'two.test', 'Two', 'hi@two.test', 'sure', now(), 'sent', 1, now() + interval '1 hour'),
  (pg_temp.p(3), pg_temp.u(1), 'maps', 'three.test', 'Three', 'hi@three.test', 'sure', now(), 'sent', 0, now() + interval '2 days'),
  (pg_temp.p(4), pg_temp.u(1), 'maps', 'four.test', 'Four', 'hi@four.test', 'sure', now(), 'sent', 2, now() + interval '1 hour'),
  (pg_temp.p(5), pg_temp.u(1), 'maps', 'five.test', 'Five', 'hi@five.test', 'sure', now(), 'sent', 0, now() - interval '8 days'),
  (pg_temp.p(6), pg_temp.u(1), 'maps', 'six.test', 'Six', 'hi@six.test', 'sure', now(), 'sent', 0, now()),
  (pg_temp.p(7), pg_temp.u(2), 'maps', 'seven.test', 'Seven', 'hi@seven.test', 'sure', now(), 'sent', 0, now()),
  (pg_temp.p(8), pg_temp.u(3), 'maps', 'eight.test', 'Eight', 'hi@eight.test', 'sure', now(), 'sent', 0, now());
insert into public.outreach_inbox (user_id, person_id, event, zernio_account_id, provider_message_id) values
  (pg_temp.u(1), pg_temp.p(6), 'reply', 'acc-409', 'in-409');

select results_eq($$ select name, step::int from public.outreach_followup_targets(pg_temp.u(1), 10) $$,
  $$ values ('One', 1), ('Two', 2) $$, 'due now or within two hours; not later, not a third, not old, not with an unread reply');
select is((select count(*)::int from public.outreach_followup_targets(pg_temp.u(1), 1)), 1, 'as many as asked');
select is((select count(*)::int from public.outreach_followup_targets(pg_temp.u(3), 10)), 0, 'nobody without a mailbox');

create function pg_temp.runs(n int) returns int language sql as $$
  select count(*)::int from public.cmo_runs where user_id = pg_temp.u(n) and kind = 'outreach_draft' and status = 'queued' $$;
select lives_ok($$ select public.outreach_followups_start() $$, 'the hourly run');
select is(pg_temp.runs(1), 1, 'one run for the founder');
select is((select input from public.cmo_runs where user_id = pg_temp.u(1) and kind = 'outreach_draft'), '{"follow_ups": true}'::jsonb, 'for follow-ups');
select is((select credits from public.cmo_runs where user_id = pg_temp.u(1) and kind = 'outreach_draft'), 0, 'for no credits');
select is(pg_temp.runs(2), 0, 'none in demo mode');
select lives_ok($$ select public.outreach_followups_start() $$, 'an hour later');
select is(pg_temp.runs(1), 1, 'still one while it waits');

select is(public.outreach_followup_save(pg_temp.u(2), pg_temp.p(1), 1, 'Hi'), false, 'only the founder''s own person');
select is(public.outreach_followup_save(pg_temp.u(1), pg_temp.p(1), 2, 'Hi'), false, 'only the next follow-up');
select throws_ok($$ select public.outreach_followup_save(pg_temp.u(1), pg_temp.p(1), 1, repeat('x', 5001)) $$, '22023', null, 'not too long');
select is(public.outreach_followup_save(pg_temp.u(1), pg_temp.p(1), 1, ' Hi One, something new. '), true, 'saved');
select is(public.outreach_followup_save(pg_temp.u(1), pg_temp.p(2), 2, ''), true, 'nothing new is saved too');
select is((select followup_draft from public.outreach_people where id = pg_temp.p(2)), null, 'as no draft');
select is((select count(*)::int from public.outreach_followup_targets(pg_temp.u(1), 10)), 0, 'neither is written again');

update public.outreach_people set followups = 1 where id = pg_temp.p(1);
select results_eq($$ select name, step::int from public.outreach_followup_targets(pg_temp.u(1), 10) $$, $$ values ('One', 2) $$,
  'once it went out the second one is written');
update public.outreach_people set state = 'replied', replied_at = now(), next_followup_at = null where id = pg_temp.p(1);
select is(public.outreach_followup_save(pg_temp.u(1), pg_temp.p(1), 2, 'Late'), false, 'they wrote back meanwhile');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e4090000-0000-4000-8000-000000000001"}';
select is((select followup_draft from public.outreach_people where id = pg_temp.p(1)), 'Hi One, something new.', 'the founder reads their draft');
select throws_ok($$ select public.outreach_followup_save(pg_temp.u(1), pg_temp.p(2), 2, 'x') $$, '42501', null, 'only the job writes it');
select throws_ok($$ select public.outreach_followups_start() $$, '42501', null, 'or starts it');
reset role;

select * from finish();
rollback;
