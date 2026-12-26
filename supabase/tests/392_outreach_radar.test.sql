-- 20270222015000: the outreach radar. Zones, the daily start, people saved once, credits, the shared invalid list.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(30);

insert into auth.users (id, email) values
  ('e3880000-0000-4000-8000-00000000000a', 'radar-a@test.local'),
  ('e3880000-0000-4000-8000-00000000000b', 'radar-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3880000-0000-4000-8000-00000000000a', 'radar-a@test.local', 'UTC', 'creator'),
  ('e3880000-0000-4000-8000-00000000000b', 'radar-b@test.local', 'Not/AZone', 'free')
on conflict (id) do update set timezone = excluded.timezone, plan = excluded.plan;

insert into public.credit_ledger (user_id, delta, reason) values ('e3880000-0000-4000-8000-00000000000a', 20000, 'test grant');

-- Kinds and prices.
select is(public.cmo_job_price('outreach_zones'), 0, 'reading the business into zones is free');
select is(public.outreach_radar_price(), 75, 'a person found costs 0.075 credits, the first email included');
select is((public.outreach_local_now('e3880000-0000-4000-8000-00000000000b'))::date, (now() at time zone 'UTC')::date,
  'an unknown time zone counts as UTC');

-- Ferreto writes the zones of a founder who has none.
select is(public.outreach_zones_from_ferreto('e3880000-0000-4000-8000-00000000000a',
  '[{"who":"Wedding venues","why":"Need chairs","source":"maps","query":"wedding venue"},
    {"who":"Caterers","source":"maps","query":"catering company"}]'::jsonb, 'Austin, Texas'), true, 'Ferreto writes zones');
select is((select count(*)::int from public.outreach_zones where user_id = 'e3880000-0000-4000-8000-00000000000a'), 2, 'two zones');
select is((select location from public.outreach_settings where user_id = 'e3880000-0000-4000-8000-00000000000a'),
  'Austin, Texas', 'the location comes with them');

select throws_ok($$ select public.outreach_zones_from_ferreto('e3880000-0000-4000-8000-00000000000a',
  '[{"who":"X","source":"carrier_pigeon","query":"y"}]'::jsonb, null) $$, '22023', null, 'an unknown source is refused');
select throws_ok($$ select public.outreach_zones_from_ferreto('e3880000-0000-4000-8000-00000000000a',
  (select jsonb_agg(jsonb_build_object('who','w','source','maps','query','q')) from generate_series(1,13)), null) $$,
  '22023', null, 'thirteen zones are too many');

-- An account with no plan and no credits: the radar spends Ferreto's money, so it does not start.
select is(public.outreach_zones_from_ferreto('e3880000-0000-4000-8000-00000000000b',
  '[{"who":"Caterers","source":"maps","query":"catering company"}]'::jsonb, null), true, 'a free account has zones');
select is(public.outreach_radar_start('e3880000-0000-4000-8000-00000000000b', true), null, 'but no run starts without a plan');

-- The first run starts at any hour; a second the same day does not.
select isnt(public.outreach_radar_start('e3880000-0000-4000-8000-00000000000a', true), null, 'the first run starts');
select is((select payload->>'need' from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), '10', 'it looks for 10 people');
select is((select status from public.outreach_settings where user_id = 'e3880000-0000-4000-8000-00000000000a'), 'running',
  'the status line says running');
select is(public.outreach_radar_start('e3880000-0000-4000-8000-00000000000a', true), null, 'not twice a day');

-- The worker saves people as it reads them.
update public.tasks set status = 'running' where user_id = 'e3880000-0000-4000-8000-00000000000a' and kind = 'outreach_radar';
select isnt(public.outreach_person_save((select id from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), '{"source":"maps","site":"venue.com","name":"Venue","email":"Rosa@venue.com",
  "email_label":"sure","state":"waiting","email_source":"on venue.com/contact"}'::jsonb), null, 'a person is saved');
select lives_ok($$ select public.outreach_person_save((select id from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), '{"source":"maps","site":"venue.com","name":"Venue again","email":"rosa@venue.com",
  "email_label":"sure","state":"waiting"}'::jsonb) $$, 'the same site saved again');
select is((select count(*)::int from public.outreach_people where user_id = 'e3880000-0000-4000-8000-00000000000a'), 1,
  'is still one person');
select is((select email from public.outreach_people where site = 'venue.com'), 'rosa@venue.com', 'addresses are lower case');
select throws_ok($$ select public.outreach_person_save((select id from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), '{"source":"maps","site":"noemail.com","state":"waiting"}'::jsonb) $$, '23514', null,
  'a waiting person needs an address');
-- What the worker sends for a person with no address: JSON nulls, not missing keys (found running it, 2026-12-22).
select lives_ok($$ select public.outreach_person_save((select id from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), '{"source":"maps","site":"nomail.com","name":"No mail","email":null,"email_label":null,
  "verify":null,"backups":[],"checked_at":null,"person_name":null,"source_url":null,"state":"dropped",
  "drop_reason":"no address on the site"}'::jsonb) $$, 'JSON nulls save as nulls');

update public.outreach_people set state = 'sent' where site = 'venue.com';
select lives_ok($$ select public.outreach_person_save((select id from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), '{"source":"maps","site":"venue.com","name":"Changed","state":"dropped","drop_reason":"x"}'::jsonb) $$,
  'saving over a sent person');
select is((select name || '/' || state from public.outreach_people where site = 'venue.com'), 'Venue again/sent',
  'does not touch it');

select lives_ok($$ select public.outreach_radar_finish((select id from public.tasks where user_id = 'e3880000-0000-4000-8000-00000000000a'
  and kind = 'outreach_radar'), 'short', '{"zones":2}'::jsonb) $$, 'a run finishes short');
select is((select status from public.outreach_settings where user_id = 'e3880000-0000-4000-8000-00000000000a'), 'short',
  'and the status line says so');

-- A full list rests the radar without a task.
update public.outreach_settings set last_run_on = null, per_day = 1 where user_id = 'e3880000-0000-4000-8000-00000000000a';
update public.tasks set status = 'done' where user_id = 'e3880000-0000-4000-8000-00000000000a' and kind = 'outreach_radar';
insert into public.outreach_people (user_id, source, site, email, email_label, state)
values ('e3880000-0000-4000-8000-00000000000a', 'maps', 'waiting.com', 'a@waiting.com', 'unclear', 'waiting');
select is(public.outreach_radar_start('e3880000-0000-4000-8000-00000000000a', true), null, 'nothing to find');
select is((select status from public.outreach_settings where user_id = 'e3880000-0000-4000-8000-00000000000a'),
  'waiting_for_you', 'the radar waits for the founder');

-- The shared invalid list holds the address only.
select public.email_invalid_add(' Jane@X.com ', 'reoon_invalid');
select is((select email from public.email_invalid_addresses), 'jane@x.com', 'one shared address, lower case');

-- The founder side, under RLS.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3880000-0000-4000-8000-00000000000b"}';
select is((select count(*)::int from public.outreach_people), 0, 'B sees none of A''s people');
select throws_ok($$ select count(*) from public.email_invalid_addresses $$, '42501', null, 'nor the shared list');
select lives_ok($$ select public.outreach_zones_save('[{"who":"Law firms","source":"maps","query":"law firm"}]'::jsonb) $$,
  'B saves a zone of their own');
reset role;

select * from finish();
rollback;
