-- 20270227010000: an answer drafted for each reply, blanks that never go out, what a customer is worth, and the credits
-- the Email agent used beside it.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(37);

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4020000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('e4021000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.r(n int) returns uuid language sql immutable as $$ select ('e4022000-0000-4000-8000-00000000000' || n)::uuid $$;
insert into auth.users (id, email) values (pg_temp.u(1), 'ans-a@test.local'), (pg_temp.u(2), 'ans-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  (pg_temp.u(1), 'ans-a@test.local', 'UTC', 'starter'), (pg_temp.u(2), 'ans-b@test.local', 'UTC', 'free')
on conflict (id) do update set plan = excluded.plan, timezone = excluded.timezone;
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(1), 50000, 'test top-up');
select public.outreach_mailbox_save(pg_temp.u(1), 'acc-402', 'a@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state) values
  (pg_temp.p(1), pg_temp.u(1), 'maps', 'one.test', 'One', 'hi@one.test', 'sure', now(), 'sent'),
  (pg_temp.p(2), pg_temp.u(1), 'maps', 'two.test', 'Two', 'hi@two.test', 'sure', now(), 'sent'),
  (pg_temp.p(3), pg_temp.u(1), 'maps', 'three.test', 'Three', 'hi@three.test', 'sure', now(), 'sent'),
  (pg_temp.p(4), pg_temp.u(2), 'maps', 'four.test', 'Four', 'hi@four.test', 'sure', now(), 'sent');
insert into public.outreach_messages (user_id, person_id, kind, zernio_account_id, to_email, subject, body, status, sent_at, thread_id, provider_message_id)
  select user_id, id, 'first', 'acc-402', email, 'Hi', 'Body', 'sent', now() - interval '1 day', 't-' || site, 'm-' || site
  from public.outreach_people where id in (pg_temp.p(1), pg_temp.p(2), pg_temp.p(3), pg_temp.p(4));
insert into public.outreach_inbox (id, user_id, person_id, event, zernio_account_id, provider_message_id) values
  (pg_temp.r(1), pg_temp.u(1), pg_temp.p(1), 'reply', 'acc-402', 'in-1'),
  (pg_temp.r(2), pg_temp.u(1), pg_temp.p(2), 'reply', 'acc-402', 'in-2'),
  (pg_temp.r(4), pg_temp.u(2), pg_temp.p(4), 'reply', 'acc-402', 'in-4');

-- The answer ----------------------------------------------------------------------------------------------------------
select is(public.outreach_inbox_apply(pg_temp.r(1), 'ana@one.test', 'Re: Hi', 'What does it cost?', 'reply'), 'reply', 'a reply is read');
select is((select input->>'reply' from public.cmo_runs where user_id = pg_temp.u(1) and kind = 'outreach_reply'), pg_temp.r(1)::text,
  'and its answer is queued');
select is((select credits from public.cmo_runs where user_id = pg_temp.u(1) and kind = 'outreach_reply'), 0, 'for no credits');
select is(public.outreach_inbox_apply(pg_temp.r(2), 'hi@two.test', 'Re: Hi', 'No thanks', 'no'), 'no', 'a no is read');
select is((select count(*)::int from public.cmo_runs where user_id = pg_temp.u(1) and kind = 'outreach_reply'), 1, 'and nobody answers a no');
select is(public.outreach_inbox_apply(pg_temp.r(4), 'hi@four.test', 'Re: Hi', 'Tell me more', 'reply'), 'reply', 'an account in demo mode');
select is((select count(*)::int from public.cmo_runs where user_id = pg_temp.u(2) and kind = 'outreach_reply'), 0, 'has no answer written');

select is(public.outreach_reply_draft_save(pg_temp.u(2), pg_temp.r(1), 'Hi'), false, 'only the founder''s own reply gets a draft');
select throws_ok($$ select public.outreach_reply_draft_save(pg_temp.u(1), pg_temp.r(1), '  ') $$, '22023', null, 'an empty draft is refused');
select is(public.outreach_reply_draft_save(pg_temp.u(1), pg_temp.r(1), 'Hi Ana, it is [add your price].'), true, 'the draft is saved');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e4020000-0000-4000-8000-000000000001"}';
select is((select answer_draft from public.outreach_inbox where id = pg_temp.r(1)), 'Hi Ana, it is [add your price].', 'the founder reads it');
select throws_ok($$ select public.outreach_reply_begin(pg_temp.p(1), 'answer', 'Hi Ana, it is [add your price].', pg_temp.r(1)) $$, '22023',
  'Fill in the blanks in square brackets before you send this.', 'a blank never goes out');
select is((public.outreach_reply_begin(pg_temp.p(1), 'answer', 'Hi Ana, it is $400 [plus tax].', pg_temp.r(1)))->>'to', 'ana@one.test',
  'other brackets are the founder''s own');
select throws_ok($$ select public.enqueue_cmo_run('outreach_reply', '{"reply":"x"}'::jsonb) $$, '22023', null, 'the job is never queued directly');
select throws_ok($$ select public.outreach_reply_draft_redo(pg_temp.p(3)) $$, '22023', null, 'nothing to answer before they write');
select throws_ok($$ select public.outreach_reply_draft_redo(pg_temp.p(4)) $$, '22023', null, 'nor for someone else''s person');
reset role;
update public.cmo_runs set status = 'done' where kind = 'outreach_reply';
set local role authenticated;
select lives_ok($$ select public.outreach_reply_draft_redo(pg_temp.p(1)) $$, 'the founder asks for another answer');
select is((select answer_draft is not null from public.outreach_inbox where id = pg_temp.r(1)), true, 'the old one stays until it comes');
reset role;
select is((select count(*)::int from public.cmo_runs where user_id = pg_temp.u(1) and kind = 'outreach_reply' and status = 'queued'), 1, 'one new run');
-- They write again: the older reply no longer takes a draft.
insert into public.outreach_inbox (id, user_id, person_id, event, zernio_account_id, provider_message_id, status, kind, from_email, body, received_at)
  values (pg_temp.r(3), pg_temp.u(1), pg_temp.p(1), 'reply', 'acc-402', 'in-3', 'done', 'reply', 'ana@one.test', 'Also, when?', now() + interval '1 minute');
select is(public.outreach_reply_draft_save(pg_temp.u(1), pg_temp.r(1), 'Late'), false, 'a draft for an older reply is dropped');

-- Won, and what it is worth -------------------------------------------------------------------------------------------
insert into public.credit_ledger (user_id, delta, reason, ref_kind, ref_id, external_id) values
  (pg_temp.u(1), -750, 'Outreach radar', 'outreach_radar', gen_random_uuid(), null),
  (pg_temp.u(1), 150, 'Outreach radar', 'outreach_radar', gen_random_uuid(), null),
  (pg_temp.u(1), -250, 'X connected', 'account_fee', gen_random_uuid(), 'fee:account_day:402'),
  (pg_temp.u(1), -209, 'Post', 'cmo_run', gen_random_uuid(), null);
set local role authenticated;
select throws_ok($$ select public.outreach_person_won(pg_temp.p(1), 0, 'USD') $$, '22023', null, 'an amount is above zero');
select throws_ok($$ select public.outreach_person_won(pg_temp.p(1), 100, null) $$, '22023', null, 'and has a currency');
select throws_ok($$ select public.outreach_person_won(pg_temp.p(1), 100, 'VND') $$, '22023', null, 'one of three');
select throws_ok($$ select public.outreach_person_won(pg_temp.p(4), 100, 'USD') $$, 'P0002', null, 'on the founder''s own list');
select lives_ok($$ select public.outreach_person_won(pg_temp.p(1), 240000, 'USD') $$, 'won, with its amount');
select lives_ok($$ select public.outreach_person_won(pg_temp.p(3)) $$, 'won, without one');
select is((public.outreach_numbers(0))->'total'->'won', '2'::jsonb, 'two customers');
select is((public.outreach_numbers(0))->'total'->'priced', '1'::jsonb, 'one has an amount');
select is((public.outreach_numbers(0))->'total'->'earned', '[{"currency": "USD", "cents": 240000}]'::jsonb, 'and only that one is counted');
select is(((public.outreach_numbers(0))->'total'->>'spent')::int,
  600 + (select coalesce(-sum(delta), 0)::int from public.credit_ledger where external_id like 'fee:mailbox\_day:%'),
  'the credits are the radar''s and the Gmail''s, not the posts''');
select lives_ok($$ select public.outreach_person_won(pg_temp.p(3), 90000, 'GBP') $$, 'the amount can come later');
select is((public.outreach_numbers(30))->'total'->'earned', '[{"currency": "USD", "cents": 240000}, {"currency": "GBP", "cents": 90000}]'::jsonb,
  'two currencies are never added up');
select lives_ok($$ select public.outreach_person_reopen(pg_temp.p(3)) $$, 'won is undone');
select is((public.outreach_numbers(0))->'total'->'priced', '1'::jsonb, 'and its amount goes with it');

-- A customer who writes again and is put away with Done is still a customer.
reset role;
update public.outreach_people set state = 'replied' where id = pg_temp.p(1);
set local role authenticated;
select public.outreach_person_close(pg_temp.p(1));
select lives_ok($$ select public.outreach_person_reopen(pg_temp.p(1)) $$, 'opened again after Done');
select is((public.outreach_numbers(0))->'total'->'earned', '[{"currency": "USD", "cents": 240000}]'::jsonb, 'the amount is kept');
reset role;
select is(public.outreach_spent(pg_temp.u(2), '-infinity'), 0::bigint, 'nothing used, nothing shown');

select * from finish();
rollback;
