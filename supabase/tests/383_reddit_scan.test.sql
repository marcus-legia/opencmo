-- 20270218020000: `reddit_scan` joins the run kinds, at one credit and ten a day.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(6);

select is(public.cmo_job_price('reddit_scan'), 125, 'reading a community costs one credit');
select is(public.cmo_job_daily_limit('reddit_scan'), 10, 'ten a day: the rules stay fresh for a week anyway');
-- The Sales scan is still a kind while its code is in the tree, and its price is untouched by this migration.
select is(public.cmo_job_price('sales_scan'), 625, 'the Sales scan keeps its price here');
select is(public.cmo_job_price('reddit_draft'), 209, 'and a Reddit post keeps its own');

insert into auth.users (id, email) values ('e3830000-0000-4000-8000-00000000000a', 'reddit-scan@test.local');
insert into public.profiles (id, email) values ('e3830000-0000-4000-8000-00000000000a', 'reddit-scan@test.local')
on conflict (id) do nothing;

-- The kind is accepted by the constraint.
select lives_ok($$
  insert into public.cmo_runs (user_id, kind, input, status)
  values ('e3830000-0000-4000-8000-00000000000a', 'reddit_scan', '{"subs":["saas"],"window":"three_days"}'::jsonb, 'queued')
$$, 'a reddit_scan run is accepted');

select throws_ok($$
  insert into public.cmo_runs (user_id, kind, input, status)
  values ('e3830000-0000-4000-8000-00000000000a', 'reddit_scanner', '{}'::jsonb, 'queued')
$$, '23514', null, 'and a kind nobody registered is not');

select * from finish();
rollback;
