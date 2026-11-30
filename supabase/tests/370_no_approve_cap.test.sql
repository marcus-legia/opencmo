-- 20270209010000 capped approvals at 10 per platform in 24 hours; 20270210010000 (owner, 2026-11-30) removed the cap:
-- the plan's posts a day cap the calendar, and a post past a full day moves to the next free one.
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

-- Twenty approvals on X in the last day.
insert into public.operation_log (user_id, platform, action, target)
select 'e3700000-0000-4000-8000-00000000000a', 'x', 'approve', 'seed-' || g from generate_series(1, 20) g;

insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3701000-0000-4000-8000-000000000001', 'e3700000-0000-4000-8000-00000000000a', 'post', 'x', current_date, 'One more', 'in_review', '{"text":"One more post."}'),
  ('e3701000-0000-4000-8000-000000000002', 'e3700000-0000-4000-8000-00000000000a', 'post', 'x', current_date, 'And another', 'in_review', '{"text":"And another post."}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3700000-0000-4000-8000-00000000000a"}';

select is((public.cmo_decide_post('e3701000-0000-4000-8000-000000000001', 'approve')).status, 'approved',
  'the twenty-first approval in a day goes through');
select is((public.cmo_decide_post('e3701000-0000-4000-8000-000000000002', 'approve')).status, 'approved',
  'and the next');
reset role;
select is((select count(*)::int from public.operation_log where user_id = 'e3700000-0000-4000-8000-00000000000a' and action = 'approve'), 22,
  'each approval is still logged');

select * from finish();
rollback;
