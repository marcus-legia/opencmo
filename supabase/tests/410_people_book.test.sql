-- 20270228010000: businesses the founder adds, a search they ask for, and the book of everyone (People tab, MCP `customers`).
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(65);

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4100000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('e4101000-0000-4000-8000-00000000000' || n)::uuid $$;
insert into auth.users (id, email) values (pg_temp.u(1), 'book-a@test.local'), (pg_temp.u(2), 'book-b@test.local'), (pg_temp.u(3), 'book-c@test.local');
insert into public.profiles (id, email, timezone, plan) values
  (pg_temp.u(1), 'book-a@test.local', 'UTC', 'starter'), (pg_temp.u(2), 'book-b@test.local', 'UTC', 'free'), (pg_temp.u(3), 'book-c@test.local', 'UTC', 'starter')
on conflict (id) do update set plan = excluded.plan, timezone = excluded.timezone;
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(1), 10000, 'test'), (pg_temp.u(3), 60, 'test');
create function pg_temp.bal(n int) returns int language sql as $$ select credit_balance::int from public.profiles where id = pg_temp.u(n) $$;
create temp table was as select pg_temp.bal(1) as a, pg_temp.bal(3) as c;
grant select on was to authenticated;
insert into public.email_invalid_addresses (email, reason) values ('dead@gone.test', 'bounced');
create function pg_temp.as_user(n int) returns void language sql as $$
  select set_config('role', 'authenticated', true), set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.u(n))::text, true);
$$;

-- Reading a website -------------------------------------------------------------------------------------------------------
select is(public.outreach_site_clean('https://www.Acme.test/about?x=1'), 'acme.test', 'a pasted link becomes a domain');
select is(public.outreach_site_clean('acme.test:8080/x'), 'acme.test', 'without its port');
select is(public.outreach_site_clean('not a site'), null, 'words are not a website');
select is(public.outreach_site_clean('localhost'), null, 'nor is a bare host');
select ok(public.outreach_free_mail('gmail.com') and public.outreach_free_mail('hotmail.co.uk') and not public.outreach_free_mail('gmail.acme.test'), 'free mailboxes');

-- Demo mode ---------------------------------------------------------------------------------------------------------------
select pg_temp.as_user(2);
select is(public.outreach_book() -> 'open', 'false'::jsonb, 'before the first top-up the book says it is closed, not empty');
select throws_ok($$ select public.outreach_people_add('[{"website":"a.test"}]') $$, 'P0402', null, 'and nothing can be added');
select throws_ok($$ select public.outreach_search_now(5) $$, 'P0402', null, 'or searched');
select throws_ok($$ select public.outreach_contact_check('a.test') $$, 'P0402', null, 'or checked');
select throws_ok($$ select public.outreach_book_person('a.test') $$, 'P0402', null, 'or opened');
reset role;

-- Adding --------------------------------------------------------------------------------------------------------------------
select pg_temp.as_user(1);
select public.outreach_block_set('blocked.test', true);
create temp table got as select public.outreach_people_add('[
  {"website":"https://www.Bakery.test/menu","name":"The Bakery","person":"Ana Lee","note":"Met at the fair"},
  {"email":"Sam@Plumber.test"},
  {"website":"bakery.test"},
  {"email":"joe@gmail.com"},
  {"website":"joes.test","email":"joe@gmail.com"},
  {"website":"blocked.test"},
  {"email":"x@blocked.test"},
  {"website":"gone.test","email":"dead@gone.test"},
  {"website":"not a site"},
  {"email":"nope"},
  {}]') as r;
select is((select string_agg(x->>'status', ',' order by n) from got, jsonb_array_elements(r->'people') with ordinality t(x, n)),
  'added,added,already,needs_website,added,blocked,blocked,bad_address,invalid,invalid,invalid', 'each line says what became of it');
select is((select (r->>'added')::int from got), 3, 'three added');
select isnt((select r->>'task' from got), null, 'and their check starts');
select is((select string_agg(site || '|' || coalesce(email, '-') || '|' || state || '|' || fit, ' ' order by site) from public.outreach_people),
  'bakery.test|-|checking|yes joes.test|joe@gmail.com|checking|yes plumber.test|sam@plumber.test|checking|yes', 'the rows');
select throws_ok($$ select public.outreach_people_add('[]') $$, '22023', null, 'an empty list is refused');
select throws_ok($$ select public.outreach_people_add('{"website":"a.test"}') $$, '22023', null, 'so is anything but a list');
reset role;
select is((select a - pg_temp.bal(1) from was), 150, 'three checks are held');
select is((select (payload->>'mode') || (payload->>'need') from public.tasks where user_id = pg_temp.u(1)), 'added3', 'one run for the three');
select is((select count(*)::int from public.outreach_people p join public.tasks t on t.id = p.task_id where p.user_id = pg_temp.u(1)), 3, 'each in that run');
select is(public.outreach_added_start(pg_temp.u(1)), null, 'nobody is checked twice');
select is(public.outreach_drafts_start(pg_temp.u(1)), false, 'no first email is written before there is an address');

-- The run saves two, cannot check the third
create function pg_temp.task(n int, p_mode text) returns uuid language sql as $$
  select id from public.tasks where user_id = pg_temp.u(n) and payload->>'mode' = p_mode order by created_at desc, id limit 1 $$;
update public.tasks set status = 'running' where id = pg_temp.task(1, 'added');
insert into public.outreach_settings (user_id, status, status_detail) values (pg_temp.u(1), 'enough', '{"found": 7}')
on conflict (user_id) do update set status = 'enough', status_detail = '{"found": 7}';
select public.outreach_person_save(pg_temp.task(1, 'added'), '{"source":"founder","site":"bakery.test","name":"The Bakery","person_name":"Ana Lee","signal":"Met at the fair","email":"ana@bakery.test","email_label":"sure","email_source":"on bakery.test","state":"waiting","checked_at":"2027-01-01"}');
select public.outreach_person_save(pg_temp.task(1, 'added'), '{"source":"founder","site":"plumber.test","name":"","state":"dropped","drop_reason":"mail server said invalid"}');
select public.outreach_radar_finish(pg_temp.task(1, 'added'), 'short', '{}');
select is((select a - pg_temp.bal(1) from was), 50, 'only the one with an address is charged');
select is((select status || (status_detail->>'found') from public.outreach_settings where user_id = pg_temp.u(1)), 'enough7', 'the radar''s own line stays');
select is((select task_id from public.outreach_people where site = 'joes.test'), null, 'the one not checked waits for the next run');
update public.tasks set status = 'done' where id = pg_temp.task(1, 'added');
select is(public.outreach_added_sweep(10), 1, 'which the hourly clock starts');
select is((select payload->>'need' from public.tasks where user_id = pg_temp.u(1) and status = 'queued'), '1', 'for that one alone');
update public.tasks set status = 'failed', error = 'down' where user_id = pg_temp.u(1) and status = 'queued';
select is((select a - pg_temp.bal(1) from was), 50, 'a failed check gives its credits back');
select is((select task_id is null and state = 'checking' from public.outreach_people where site = 'joes.test'), true, 'and is tried again');
select is((select status from public.outreach_settings where user_id = pg_temp.u(1)), 'enough', 'without a word on the radar''s line');
update public.outreach_people set updated_at = now() - interval '8 days' where site = 'joes.test';
select is(public.outreach_added_sweep(10), 0, 'after a week it stops trying');
select is((select state || coalesce(drop_reason, '') from public.outreach_people where site = 'joes.test'), 'droppedcould not be checked', 'and says so');

-- Added again with another address
select pg_temp.as_user(1);
select is(public.outreach_people_add('[{"website":"plumber.test","email":"office@plumber.test"}]') #>> '{people,0,status}', 'added', 'someone without a working address can be added again');
select is((select count(*)::int from public.outreach_people where site = 'plumber.test' and email = 'office@plumber.test' and state = 'checking'), 1, 'on the same row');
select is(public.outreach_people_add('[{"website":"bakery.test"}]') #>> '{people,0,state}', 'waiting', 'someone already there says where they stand');
reset role;
update public.tasks set status = 'cancelled' where user_id = pg_temp.u(1) and status = 'queued';

-- Short of credits: nothing is kept
select pg_temp.as_user(3);
select throws_ok($$ select public.outreach_people_add('[{"website":"a.test"},{"website":"b.test"}]') $$, 'P0402', null, 'two checks do not fit in 60');
select is((select count(*)::int from public.outreach_people), 0, 'and nobody is added');
reset role;

-- A search now ----------------------------------------------------------------------------------------------------------------
select pg_temp.as_user(1);
select throws_ok($$ select public.outreach_search_now(5) $$, 'P0001', 'Choose who to look for on the Radar tab first.', 'a search needs someone to look for');
reset role;
select public.outreach_zones_from_ferreto(pg_temp.u(1), '[{"who":"Caterers","source":"maps","query":"catering company"}]'::jsonb, null);
update public.outreach_settings set last_run_on = null where user_id = pg_temp.u(1);
select pg_temp.as_user(1);
select throws_ok($$ select public.outreach_search_now(26) $$, '22023', null, '25 at most');
select isnt(public.outreach_search_now(10), null, 'it starts');
select throws_ok($$ select public.outreach_search_now(10) $$, 'P0001', null, 'one at a time');
select is(public.outreach_book() -> 'searching', 'true'::jsonb, 'the book says a search runs');
reset role;
select is((select payload->>'held' from public.tasks where id = pg_temp.task(1, 'now')), '750', 'held at the radar''s price');
select is((select last_run_on from public.outreach_settings where user_id = pg_temp.u(1)), null, 'the morning''s own search still comes');
update public.tasks set status = 'running' where id = pg_temp.task(1, 'now');
select public.outreach_person_save(pg_temp.task(1, 'now'), '{"source":"maps","source_url":"https://maps.test/x","signal":"4.1 stars","site":"caterer.test","name":"Caterer","email":"hi@caterer.test","email_label":"sure","email_source":"on caterer.test","state":"waiting","checked_at":"2027-01-01"}');
select public.outreach_radar_finish(pg_temp.task(1, 'now'), 'short', '{}');
update public.tasks set status = 'done' where id = pg_temp.task(1, 'now');
select is((select a - pg_temp.bal(1) from was), 125, 'charged for what it found');

-- The book --------------------------------------------------------------------------------------------------------------------
insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state, replied_at, return_at, next_followup_at, won_at) values
  (pg_temp.p(1), pg_temp.u(1), 'maps', 'reply.test', 'Reply', 'r@reply.test', 'sure', now(), 'replied', now(), null, null, null),
  (pg_temp.p(2), pg_temp.u(1), 'maps', 'back.test', 'Back', 'b@back.test', 'sure', now(), 'not_now', now(), now() - interval '1 hour', null, null),
  (pg_temp.p(3), pg_temp.u(1), 'maps', 'later.test', 'Later', 'l@later.test', 'sure', now(), 'not_now', now(), now() + interval '30 days', null, null),
  (pg_temp.p(4), pg_temp.u(1), 'maps', 'due.test', 'Due_100%', 'd@due.test', 'sure', now(), 'sent', null, null, now() - interval '1 hour', null),
  (pg_temp.p(5), pg_temp.u(1), 'maps', 'no.test', 'No', 'n@no.test', 'sure', now(), 'declined', null, null, null, null),
  (pg_temp.p(6), pg_temp.u(1), 'maps', 'won.test', 'Won', 'w@won.test', 'sure', now(), 'won', null, null, null, now()),
  (pg_temp.p(7), pg_temp.u(1), 'maps', 'bounce.test', 'Bounce', 'x@bounce.test', 'sure', now(), 'bounced', null, null, null, null),
  (pg_temp.p(8), pg_temp.u(1), 'maps', 'nothing.test', 'Nothing', null, null, null, 'dropped', null, null, null, null),
  (pg_temp.p(9), pg_temp.u(3), 'maps', 'theirs.test', 'Theirs', 't@theirs.test', 'sure', now(), 'waiting', null, null, null, null);
insert into public.outreach_messages (user_id, person_id, kind, zernio_account_id, to_email, subject, body, status, sent_at, created_at)
  select user_id, id, 'first', 'acc', email, 'Hi', 'Body', 'sent', now() - interval '5 days', now() - interval '5 days'
  from public.outreach_people where id in (pg_temp.p(1), pg_temp.p(2), pg_temp.p(3), pg_temp.p(4), pg_temp.p(5));
insert into public.outreach_inbox (user_id, person_id, event, kind, status, zernio_account_id, provider_message_id, body, received_at) values
  (pg_temp.u(1), pg_temp.p(1), 'reply', 'reply', 'done', 'acc', 'in-1', 'What does it cost?', now() - interval '1 day');
select public.outreach_draft_save(pg_temp.u(1), id, 'Your menu', 'Hello') from public.outreach_people where site = 'bakery.test';

select pg_temp.as_user(1);
select is((select string_agg(x->>'site' || ':' || (x->>'stage'), ' ' order by n) from jsonb_array_elements(public.outreach_book('todo')->'people') with ordinality t(x, n)),
  'reply.test:answer back.test:back due.test:follow_up bakery.test:ready', 'the founder''s turn, the most urgent first');
select is(public.outreach_book()->'counts', '{"all": 11, "won": 1, "open": 3, "todo": 4, "closed": 3}'::jsonb, 'the counts; a website without an address is left out, unless the founder added it');
select is((select count(*)::int from jsonb_array_elements(public.outreach_book('all', null, 4, 4)->'people')), 4, 'a page at a time');
select is(public.outreach_book('all', 'bAkEr')#>>'{people,0,site}', 'bakery.test', 'search by name');
select is((public.outreach_book('all', '_100%')->>'total')::int, 1, 'a wildcard is only a character');
select ok(public.outreach_book()::text !~ 'maps|4\.1 stars|source|signal|zone', 'how the radar found someone is not in it');
select ok(public.outreach_book_person('caterer.test')::text !~ 'maps|4\.1 stars|source|signal|zone', 'nor on one person');
select is(public.outreach_book_person('ana@bakery.test')->>'note', 'Met at the fair', 'the founder''s own note is');
select is((select string_agg(x->>'kind', ',') from jsonb_array_elements(public.outreach_book_person(pg_temp.p(1)::text)->'history') x), 'first,reply,found', 'what was said, in order');
select is(public.outreach_book_person('theirs.test'), null, 'someone else''s person is not there');
select is(public.outreach_book_person('nothing.test'), null, 'nor a website with no address');

-- May I write to them? ----------------------------------------------------------------------------------------------------------
create function pg_temp.may(p text) returns text language sql as $$
  select coalesce(r->>'allowed', 'null') || ' ' || (r->>'reason') from public.outreach_contact_check(p) r $$;
select is(pg_temp.may('someone@new.test'), 'null unknown', 'nobody Ferreto knows: never a yes');
select is(pg_temp.may('ana@bakery.test'), 'true ok', 'a yes');
select is(pg_temp.may('N@No.test'), 'false declined', 'they said no');
select is(pg_temp.may('colleague@no.test'), 'false declined', 'so their colleague is not asked either');
select is(pg_temp.may('anyone@blocked.test'), 'false blocked', 'a blocked domain blocks everyone at it');
select is(pg_temp.may('dead@gone.test'), 'false bounced', 'a dead address');
select is(pg_temp.may('l@later.test'), 'false asked_to_wait', 'not before the day they gave');
select is(pg_temp.may('back.test'), 'true ok', 'that day has come');
select is(pg_temp.may('won.test') || pg_temp.may('due.test') || pg_temp.may('reply.test'), 'false customerfalse contacted_recentlytrue in_conversation', 'a customer, someone waiting for a follow-up, someone who wrote back');
select throws_ok($$ select public.outreach_contact_check('hello') $$, '22023', null, 'a word is not an address');
reset role;

select * from finish();
rollback;
