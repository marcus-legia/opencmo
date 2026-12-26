-- 20270224010000: signature and address before a cold email, the fit check, Not now and Won, replies told once, the free
-- look before the paywall, and the first search when the plan starts.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(55);

insert into auth.users (id, email) values
  ('e3990000-0000-4000-8000-00000000000a', 'keep-a@test.local'),
  ('e3990000-0000-4000-8000-00000000000b', 'keep-b@test.local'),
  ('e3990000-0000-4000-8000-00000000000c', 'keep-c@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3990000-0000-4000-8000-00000000000a', 'keep-a@test.local', 'Asia/Ho_Chi_Minh', 'creator'),
  ('e3990000-0000-4000-8000-00000000000b', 'keep-b@test.local', 'UTC', 'free'),
  ('e3990000-0000-4000-8000-00000000000c', 'keep-c@test.local', 'UTC', 'free')
on conflict (id) do update set plan = excluded.plan, timezone = excluded.timezone;
update public.profiles set credit_balance = 0 where id in ('e3990000-0000-4000-8000-00000000000b', 'e3990000-0000-4000-8000-00000000000c');
select public.outreach_mailbox_save('e3990000-0000-4000-8000-00000000000a', 'acc-a', 'a@gmail.com');
insert into public.outreach_people (id, user_id, source, site, name, person_name, email, email_label, checked_at, state) values
  ('e3991000-0000-4000-8000-000000000001', 'e3990000-0000-4000-8000-00000000000a', 'maps', 'one.test', 'One', 'Ana', 'hi@one.test', 'sure', now(), 'waiting'),
  ('e3991000-0000-4000-8000-000000000002', 'e3990000-0000-4000-8000-00000000000a', 'maps', 'two.test', 'Two', null, 'hi@two.test', 'sure', now(), 'waiting'),
  ('e3991000-0000-4000-8000-000000000003', 'e3990000-0000-4000-8000-00000000000a', 'maps', 'three.test', 'Three', null, 'hi@three.test', 'sure', now(), 'waiting');

-- Signature and address ----------------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3990000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_send_begin('e3991000-0000-4000-8000-000000000001', 'Hi', 'Body') $$, 'P0001',
  'Add your signature and postal address in Settings first. Every first email and follow-up needs both.', 'nothing goes out unsigned');
select public.outreach_signature_set('Marcus');
select throws_ok($$ select public.outreach_send_begin('e3991000-0000-4000-8000-000000000001', 'Hi', 'Body') $$, 'P0001',
  'Add your postal address in Settings first. Every first email and follow-up needs both.', 'or without an address');
select throws_ok($$ select public.outreach_address_set('Austin') $$, '22023', null, 'a city alone is not an address');
select throws_ok($$ select public.outreach_address_set('12345 67890 12') $$, '22023', null, 'nor are numbers');
select lives_ok($$ select public.outreach_address_set(E'PO Box 12\n  Austin, TX 78701') $$, 'a PO box is fine');
select is((select postal_address from public.outreach_settings), 'PO Box 12 Austin, TX 78701', 'kept on one line');
select is((public.outreach_send_begin('e3991000-0000-4000-8000-000000000001', 'Hi', 'Body'))->>'body',
  E'Body\n\nMarcus\nPO Box 12 Austin, TX 78701\n\nIf this isn''t relevant, just reply "no" and I won''t write again.',
  'the address sits under the signature');

-- The fit check ------------------------------------------------------------------------------------------------------
reset role;
select is(public.outreach_draft_save('e3990000-0000-4000-8000-00000000000a', 'e3991000-0000-4000-8000-000000000002', 'S', 'B',
  'Sells shoes', 'They sell online', 'no', 'They only sell to consumers'), true, 'a draft with its check');
select results_eq($$ select state, about, why, fit, fit_reason from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000002' $$,
  $$ values ('set_aside'::text, 'Sells shoes'::text, 'They sell online'::text, 'no'::text, 'They only sell to consumers'::text) $$,
  'someone who does not fit is set aside, with the reason and the email kept');
select throws_ok($$ select public.outreach_draft_save('e3990000-0000-4000-8000-00000000000a', 'e3991000-0000-4000-8000-000000000003',
  'S', 'B', null, null, 'maybe') $$, '22023', null, 'a fit is yes or no');
set local role authenticated;
select lives_ok($$ select public.outreach_person_decide('e3991000-0000-4000-8000-000000000002', 'back', null) $$, 'the founder puts them back');
select is((select state || ':' || draft_subject from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000002'), 'waiting:S',
  'waiting again, with the email');
select lives_ok($$ select public.outreach_draft_redo('e3991000-0000-4000-8000-000000000002') $$, 'and asks for another email');
reset role;
select public.outreach_draft_save('e3990000-0000-4000-8000-00000000000a', 'e3991000-0000-4000-8000-000000000002', 'S2', 'B2', null, null, 'no', 'Still no');
select is((select state from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000002'), 'waiting', 'they are not set aside twice');

-- Replies, told once -------------------------------------------------------------------------------------------------
select public.outreach_send_done((select id from public.outreach_messages where person_id = 'e3991000-0000-4000-8000-000000000001'), 'm-1', 'th-1');
insert into public.outreach_inbox (id, user_id, person_id, event, zernio_account_id, provider_message_id, thread_id) values
  ('e3993000-0000-4000-8000-000000000001', 'e3990000-0000-4000-8000-00000000000a', 'e3991000-0000-4000-8000-000000000001', 'reply', 'acc-a', 'in-1', 'th-1');
select is((public.outreach_todo_for('e3990000-0000-4000-8000-00000000000a'))->>'replies', '0', 'a reply not read yet does not count');
select public.outreach_inbox_apply('e3993000-0000-4000-8000-000000000001', 'hi@one.test', 'Re: Hi', 'Maybe next quarter', 'reply');
select is((public.outreach_todo_for('e3990000-0000-4000-8000-00000000000a'))->>'replies', '1', 'one reply to answer');
select is((public.outreach_todo_for('e3990000-0000-4000-8000-00000000000a'))->'people'->0->>'text', 'Maybe next quarter', 'with their words');
select is((select email || '|' || name || '|' || wants_email from public.outreach_reply_alerts_claim(10)), 'keep-a@test.local|One|true', 'the founder is told');
select is((select count(*)::int from public.outreach_reply_alerts_claim(10)), 0, 'once');
select public.outreach_reply_alert_release('e3993000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok($$ select public.outreach_reply_alerts_set(false) $$, 'the emails can be turned off');
reset role;
select is((select wants_email from public.outreach_reply_alerts_claim(10)), false, 'and then none is sent');
select is((public.outreach_todo_for('e3990000-0000-4000-8000-00000000000a', now() + interval '1 minute'))->>'fresh', '0', 'no email written since');
select is((public.outreach_todo_for('e3990000-0000-4000-8000-00000000000a'))->>'ready', '1', 'one email is ready to send');

-- Not now ------------------------------------------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$ select public.outreach_person_later('e3991000-0000-4000-8000-000000000001', (now() at time zone 'Asia/Ho_Chi_Minh')::date) $$,
  '22023', null, 'today is not later');
select throws_ok($$ select public.outreach_person_later('e3991000-0000-4000-8000-000000000001', null) $$, '22023', null, 'a day is needed');
select throws_ok($$ select public.outreach_person_later('e3991000-0000-4000-8000-000000000003', current_date + 30) $$, '22023', null,
  'only someone who wrote back');
select lives_ok($$ select public.outreach_person_later('e3991000-0000-4000-8000-000000000001', current_date + 30) $$, 'kept for later');
select is((select (return_at at time zone 'Asia/Ho_Chi_Minh')::text from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000001'),
  ((current_date + 30) + time '08:00')::text, 'eight in the founder''s morning');
select is((public.outreach_todo())->>'replies', '0', 'they no longer wait for an answer');
select is((public.outreach_todo())->>'back', '0', 'and are not back yet');
reset role;
update public.outreach_people set return_at = now() - interval '1 hour' where id = 'e3991000-0000-4000-8000-000000000001';
set local role authenticated;
select is((public.outreach_todo())->>'back', '1', 'on the day, they are back');
select lives_ok($$ select public.outreach_reply_begin('e3991000-0000-4000-8000-000000000001', 'answer', 'Is now better?',
  'e3993000-0000-4000-8000-000000000001') $$, 'and can be written to in the same thread');
reset role;
select public.outreach_send_done((select id from public.outreach_messages where kind = 'answer' and person_id = 'e3991000-0000-4000-8000-000000000001'), 'm-2', 'th-1');
select is((select state from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000001'), 'replied', 'the conversation is open again');
select is((public.outreach_todo_for('e3990000-0000-4000-8000-00000000000a'))->>'replies', '0', 'and answered');

-- Won ----------------------------------------------------------------------------------------------------------------
set local role authenticated;
select lives_ok($$ select public.outreach_person_won('e3991000-0000-4000-8000-000000000001') $$, 'won');
select is((public.outreach_numbers(30))->'total'->>'won', '1', 'and counted');
select throws_ok($$ select public.outreach_person_won('e3991000-0000-4000-8000-000000000003') $$, 'P0002', null, 'not someone never written to');
select lives_ok($$ select public.outreach_person_reopen('e3991000-0000-4000-8000-000000000001') $$, 'undone');
select is((select state || ':' || coalesce(won_at::text, '-') from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000001'), 'replied:-', 'back in the conversation');
select public.outreach_person_won('e3991000-0000-4000-8000-000000000001');
set local request.jwt.claims = '{"sub":"e3990000-0000-4000-8000-00000000000b"}';
select throws_ok($$ select public.outreach_person_reopen('e3991000-0000-4000-8000-000000000001') $$, 'P0002', null, 'never another founder''s person');
reset role;
insert into public.outreach_inbox (id, user_id, person_id, event, zernio_account_id, provider_message_id, thread_id, received_at) values
  ('e3993000-0000-4000-8000-000000000002', 'e3990000-0000-4000-8000-00000000000a', 'e3991000-0000-4000-8000-000000000001', 'reply', 'acc-a', 'in-2', 'th-1', now());
select public.outreach_inbox_apply('e3993000-0000-4000-8000-000000000002', 'hi@one.test', 'Re: Hi', 'One more thing', 'reply');
select is((select state from public.outreach_people where id = 'e3991000-0000-4000-8000-000000000001'), 'replied', 'a customer who writes again is shown');

-- The free look ------------------------------------------------------------------------------------------------------
select is(public.outreach_radar_preview('e3990000-0000-4000-8000-00000000000b'), null, 'no zones, no look');
select public.outreach_zones_from_ferreto('e3990000-0000-4000-8000-00000000000b',
  '[{"who":"Caterers","source":"maps","query":"catering company"}]'::jsonb, null);
select isnt(public.outreach_radar_preview('e3990000-0000-4000-8000-00000000000b'), null, 'a founder without a plan gets one look');
select is(public.outreach_radar_preview('e3990000-0000-4000-8000-00000000000b'), null, 'not two at once');
update public.tasks set status = 'running' where user_id = 'e3990000-0000-4000-8000-00000000000b';
select public.outreach_person_save(public.outreach_preview_task('e3990000-0000-4000-8000-00000000000b'),
  '{"source":"maps","site":"cater.test","name":"Cater","email":"hi@cater.test","email_label":"sure","state":"waiting"}'::jsonb);
select public.outreach_person_save(public.outreach_preview_task('e3990000-0000-4000-8000-00000000000b'),
  '{"source":"maps","site":"feast.test","name":"Feast","email":"hi@feast.test","email_label":"sure","state":"waiting"}'::jsonb);
select lives_ok($$ select public.outreach_radar_finish(public.outreach_preview_task('e3990000-0000-4000-8000-00000000000b'), 'short', '{}') $$, 'it ends');
select is((select count(*)::int from public.cmo_runs where user_id = 'e3990000-0000-4000-8000-00000000000b' and kind = 'outreach_draft'), 1,
  'and their emails are written');
select is((select count(*)::int from public.credit_ledger where user_id = 'e3990000-0000-4000-8000-00000000000b'), 0, 'no credits move');
update public.tasks set status = 'done' where user_id = 'e3990000-0000-4000-8000-00000000000b';
update public.cmo_runs set status = 'done' where user_id = 'e3990000-0000-4000-8000-00000000000b';
select is(public.outreach_radar_preview('e3990000-0000-4000-8000-00000000000b'), null, 'one look per account');
select public.outreach_draft_save('e3990000-0000-4000-8000-00000000000b', id, 'Hi ' || name, 'Body', name || ' cooks', 'Why', 'yes')
  from public.outreach_people where user_id = 'e3990000-0000-4000-8000-00000000000b';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3990000-0000-4000-8000-00000000000b"}';
select is((select count(*)::int from public.outreach_demo_people()), 2, 'demo mode shows both people');
select is((select array_agg(distinct p->>'draft_body') from public.outreach_demo_people() p), array['Body'], 'with the whole email');
select is((select array_agg(p->>'email' order by p->>'email') from public.outreach_demo_people() p), array['h•••@cater.test', 'h•••@feast.test'],
  'and the address masked');
select is((select count(*)::int from public.outreach_people), 0, 'and the rows themselves are closed without a plan');
select throws_ok($$ select public.outreach_draft_redo('e3991000-0000-4000-8000-000000000001') $$, 'P0402', null, 'no new emails without credits');
reset role;

-- The plan starts, and so does the radar -----------------------------------------------------------------------------
insert into public.credit_ledger (user_id, delta, reason) values ('e3990000-0000-4000-8000-00000000000b', 10000, 'test top-up');
update public.profiles set plan = 'starter' where id = 'e3990000-0000-4000-8000-00000000000b';
select is((select payload->>'need' from public.tasks where user_id = 'e3990000-0000-4000-8000-00000000000b' and status = 'queued'), '8',
  'the first real search starts at once, beside the two already found');
insert into public.cmo_runs (user_id, kind, status, input) values
  ('e3990000-0000-4000-8000-00000000000c', 'onboard', 'done', '{"site":"https://c.test"}');
update public.profiles set plan = 'starter' where id = 'e3990000-0000-4000-8000-00000000000c';
select is((select count(*)::int from public.cmo_runs where user_id = 'e3990000-0000-4000-8000-00000000000c' and kind = 'outreach_zones'), 1,
  'without zones, the website is read first');

select * from finish();
rollback;
