-- 20270209010000: a founder can approve 10 posts per platform in 24 hours (was 5); the 11th is refused.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(3);

insert into auth.users (id, email) values
  ('e3700000-0000-4000-8000-00000000000a', 'approve-cap@test.local');
insert into public.profiles (id, email) values
  ('e3700000-0000-4000-8000-00000000000a', 'approve-cap@test.local')
on conflict (id) do nothing;
update public.profiles set plan = 'starter' where id = 'e3700000-0000-4000-8000-00000000000a';

-- Nine approvals on X in the last day, one older than a day (it no longer counts).
insert into public.operation_log (user_id, platform, action, target)
select 'e3700000-0000-4000-8000-00000000000a', 'x', 'approve', 'seed-' || g from generate_series(1, 9) g;
insert into public.operation_log (user_id, platform, action, target, at)
values ('e3700000-0000-4000-8000-00000000000a', 'x', 'approve', 'old', now() - interval '25 hours');

insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3701000-0000-4000-8000-000000000001', 'e3700000-0000-4000-8000-00000000000a', 'post', 'x', current_date, 'Tenth', 'in_review', '{"text":"The tenth post."}'),
  ('e3701000-0000-4000-8000-000000000002', 'e3700000-0000-4000-8000-00000000000a', 'post', 'x', current_date, 'Eleventh', 'in_review', '{"text":"The eleventh post."}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3700000-0000-4000-8000-00000000000a"}';

select is((public.cmo_decide_post('e3701000-0000-4000-8000-000000000001', 'approve')).status, 'approved',
  'the tenth approval in a day goes through');
select throws_ok($$ select public.cmo_decide_post('e3701000-0000-4000-8000-000000000002', 'approve') $$,
  'P0001', 'You can approve 10 posts for X a day. Try again tomorrow.', 'the eleventh is refused');
select is((public.cmo_decide_post('e3701000-0000-4000-8000-000000000002', 'skip')).status, 'skipped',
  'skipping is never capped');

select * from finish();
rollback;
