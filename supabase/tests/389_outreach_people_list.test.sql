-- 20270222020000: the people list. Skip, not a fit with a reason, back, another address; only one's own people.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(16);

insert into auth.users (id, email) values
  ('e3890000-0000-4000-8000-00000000000a', 'list-a@test.local'),
  ('e3890000-0000-4000-8000-00000000000b', 'list-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3890000-0000-4000-8000-00000000000a', 'list-a@test.local', 'UTC', 'creator'),
  ('e3890000-0000-4000-8000-00000000000b', 'list-b@test.local', 'UTC', 'creator')
on conflict (id) do update set plan = excluded.plan;
insert into public.outreach_settings (user_id, per_day) values ('e3890000-0000-4000-8000-00000000000a', 10);

insert into public.outreach_people (id, user_id, source, site, name, email, email_label, email_source, backups, checked_at, state, drop_reason) values
  ('e3891000-0000-4000-8000-000000000001', 'e3890000-0000-4000-8000-00000000000a', 'maps', 'venue-one.test', 'Venue One',
   'hello@venue-one.test', 'sure', 'on venue-one.test/contact', '["events@venue-one.test","gone@venue-one.test"]', now(), 'waiting', null),
  ('e3891000-0000-4000-8000-000000000002', 'e3890000-0000-4000-8000-00000000000a', 'maps', 'venue-two.test', 'Venue Two',
   'hi@venue-two.test', 'unclear', 'on venue-two.test', '[]', null, 'unchecked', null),
  ('e3891000-0000-4000-8000-000000000003', 'e3890000-0000-4000-8000-00000000000a', 'maps', 'venue-three.test', 'Venue Three',
   null, null, '', '[]', null, 'dropped', 'no address on the site'),
  ('e3891000-0000-4000-8000-000000000004', 'e3890000-0000-4000-8000-00000000000b', 'maps', 'venue-four.test', 'Venue Four',
   'hi@venue-four.test', 'sure', '', '[]', now(), 'waiting', null);
insert into public.email_invalid_addresses (email, reason) values ('gone@venue-one.test', 'bounced');

select is(public.outreach_radar_need('e3890000-0000-4000-8000-00000000000a'), 8, 'two wait, so the radar needs eight');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3890000-0000-4000-8000-00000000000a"}';

select lives_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000001', 'skip', null) $$, 'skip');
select is((select state from public.outreach_people where id = 'e3891000-0000-4000-8000-000000000001'), 'skipped', 'skipped');
select lives_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000002', 'not_fit', 'too_big') $$,
  'not a fit, with a reason');
select is((select not_fit_reason from public.outreach_people where id = 'e3891000-0000-4000-8000-000000000002'), 'too_big',
  'the reason is kept');
select throws_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000001', 'skip', 'too_big') $$,
  '22023', null, 'a reason goes only with not a fit');
select throws_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000003', 'skip', null) $$,
  '22023', null, 'a dropped person cannot be skipped');
select throws_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000004', 'skip', null) $$,
  'P0002', null, 'someone else''s person is not found');

reset role;
select is(public.outreach_radar_need('e3890000-0000-4000-8000-00000000000a'), 10, 'nobody waits now: the radar finds ten');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3890000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000002', 'back', null) $$, 'back');
select is((select state || '/' || coalesce(not_fit_reason, '-') from public.outreach_people
  where id = 'e3891000-0000-4000-8000-000000000002'), 'unchecked/-', 'back as the radar left them, reason gone');
select lives_ok($$ select public.outreach_person_decide('e3891000-0000-4000-8000-000000000001', 'back', null) $$, 'back again');

select throws_ok($$ select public.outreach_person_use_email('e3891000-0000-4000-8000-000000000001', 'gone@venue-one.test') $$,
  '22023', null, 'an address on the invalid list is refused');
select throws_ok($$ select public.outreach_person_use_email('e3891000-0000-4000-8000-000000000001', 'made@up.test') $$,
  '22023', null, 'only an address the radar found');
select lives_ok($$ select public.outreach_person_use_email('e3891000-0000-4000-8000-000000000001', 'Events@venue-one.test') $$,
  'switch to the backup');
select is((select email || ' ' || email_label || ' ' || backups::text from public.outreach_people
  where id = 'e3891000-0000-4000-8000-000000000001'),
  'events@venue-one.test unclear ["gone@venue-one.test", "hello@venue-one.test"]', 'unclear, and the old one is a backup');

select * from finish();
rollback;
