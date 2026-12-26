-- 20270218030000: the free first run is a Reddit scan, and the old Sales scan still counts against it.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(7);

insert into auth.users (id, email) values ('e3840000-0000-4000-8000-00000000000a', 'free-run@test.local');
insert into public.profiles (id, email, plan) values ('e3840000-0000-4000-8000-00000000000a', 'free-run@test.local', 'free')
on conflict (id) do update set plan = 'free';

-- No product document yet: onboarding has not written one, so there is nothing to read a community from.
select ok(not public.cmo_first_run_free('e3840000-0000-4000-8000-00000000000a', 'reddit_scan'),
  'no documents, no free run');

insert into public.marketing_documents (user_id, kind, version, created_by, body)
values ('e3840000-0000-4000-8000-00000000000a', 'product', 1, 'agent', '{"name":"Paylane"}'::jsonb);

select ok(public.cmo_first_run_free('e3840000-0000-4000-8000-00000000000a', 'reddit_scan'),
  'with the product document the free Reddit scan is available');
select ok(public.cmo_first_run_free('e3840000-0000-4000-8000-00000000000a', 'post_draft'),
  'and the free post draft is untouched');
select ok(not public.cmo_first_run_free('e3840000-0000-4000-8000-00000000000a', 'compose_check'),
  'a kind that was never free stays priced');

-- One run of the old kind: a founder who used their free scan before 2026-12-18 gets no second free run.
insert into public.cmo_runs (user_id, kind, input, status)
values ('e3840000-0000-4000-8000-00000000000a', 'sales_scan', '{}'::jsonb, 'done');
select ok(not public.cmo_first_run_free('e3840000-0000-4000-8000-00000000000a', 'reddit_scan'),
  'the Sales scan already used counts against the Reddit one');

-- A paid account never gets a free run, whatever it has or has not run.
insert into auth.users (id, email) values ('e3840000-0000-4000-8000-00000000000b', 'paid-run@test.local');
insert into public.profiles (id, email, plan) values ('e3840000-0000-4000-8000-00000000000b', 'paid-run@test.local', 'starter')
on conflict (id) do update set plan = 'starter';
insert into public.marketing_documents (user_id, kind, version, created_by, body)
values ('e3840000-0000-4000-8000-00000000000b', 'product', 1, 'agent', '{"name":"Paylane"}'::jsonb);
select ok(not public.cmo_first_run_free('e3840000-0000-4000-8000-00000000000b', 'reddit_scan'),
  'a paid account pays for its runs');

-- The price itself did not move: the waiver is what makes the first one free.
select is(public.cmo_job_price('reddit_scan'), 125, 'and the scan still costs one credit when it is not the free one');

select * from finish();
rollback;
