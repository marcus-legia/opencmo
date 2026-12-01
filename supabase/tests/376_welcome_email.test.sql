-- 20270214010000: the welcome email is claimed once, for a new account only, never by a user, and a failed send lets
-- the next sign-in try again.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(9);

insert into auth.users (id, email) values
  ('e3760000-0000-4000-8000-00000000000a', 'welcome-new@test.local'),
  ('e3760000-0000-4000-8000-00000000000b', 'welcome-old@test.local');
-- An account from before this shipped.
update public.profiles set created_at = now() - interval '30 days' where id = 'e3760000-0000-4000-8000-00000000000b';

create temp table w (log_id uuid, approval_ids uuid[]) on commit drop;
insert into w select * from public.email_log_claim('e3760000-0000-4000-8000-00000000000a', 'welcome', null, 'Welcome to Ferreto');
select is((select count(*)::int from w), 1, 'a new account claims its welcome');
select is((select approval_ids from w), '{}'::uuid[], 'a welcome holds no cards');
select is((select count(*)::int from public.email_log_claim('e3760000-0000-4000-8000-00000000000a', 'welcome', null)), 0,
  'a second sign-in sends nothing');

-- A failed send frees it.
select lives_ok($$ select public.email_log_done((select log_id from w), null, 'provider down') $$, 'a failed send');
select is((select count(*)::int from public.email_log where user_id = 'e3760000-0000-4000-8000-00000000000a' and kind = 'welcome'), 0,
  'a failed welcome leaves no row');
select is((select count(*)::int from public.email_log_claim('e3760000-0000-4000-8000-00000000000a', 'welcome', null)), 1,
  'the next sign-in tries again');

select is((select count(*)::int from public.email_log_claim('e3760000-0000-4000-8000-00000000000b', 'welcome', null)), 0,
  'an older account gets no late welcome');

-- Users cannot claim emails.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3760000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select * from public.email_log_claim('e3760000-0000-4000-8000-00000000000a', 'welcome', null) $$,
  '42501', null, 'a signed-in user cannot claim an email');
reset role;

select throws_ok($$ select * from public.email_log_claim('e3760000-0000-4000-8000-00000000000a', 'hello', null) $$,
  '22023', 'Unknown email kind.', 'an unknown kind is refused');

select * from finish();
rollback;
