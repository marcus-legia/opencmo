-- Wave 2 A3 (20270131020001): reply drafts cost 0 and stay paid work.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(4);

insert into auth.users (id, email) values
  ('e3300000-0000-4000-8000-00000000000a', 'rs-none@test.local'),
  ('e3300000-0000-4000-8000-00000000000c', 'rs-paid@test.local');
update public.profiles set plan = 'starter', credit_balance = 10 where id = 'e3300000-0000-4000-8000-00000000000c';

-- Reply drafts.
select is(public.cmo_job_price('sales_reply_drafts'), 0, 'reply drafts cost 0');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3300000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$ select public.enqueue_cmo_run('sales_reply_drafts', '{}') $$, 'P0402', null,
  'an unpaid account still needs a plan for them');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3300000-0000-4000-8000-00000000000c","role":"authenticated"}';
select is((select credits from public.enqueue_cmo_run('sales_reply_drafts', '{}')), 0, 'a paid account starts them at 0');
reset role;
select is((select credit_balance from public.profiles where id = 'e3300000-0000-4000-8000-00000000000c'), 10, 'nothing is held');

select * from finish();
rollback;
