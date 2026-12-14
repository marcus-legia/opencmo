-- 20270216010000: twenty post drafts a day, and every other job's cap left where it was.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(5);

select is(public.cmo_job_daily_limit('post_draft'), 20, 'twenty post drafts a day');
-- The caps that share the function: `create or replace` rewrites the whole body, so a change to one can drop another.
select is(public.cmo_job_daily_limit('plan_week'), 5, 'the week is still planned five times a day');
select is(public.cmo_job_daily_limit('sales_scan'), 3, 'a Sales scan is still three');
select is(public.cmo_job_daily_limit('publish_post'), 100, 'publishing is still a hundred');
-- An unknown kind has no cap, which `enqueue_cmo_run` reads as "unknown task" and refuses.
select is(public.cmo_job_daily_limit('not_a_job'), 0, 'an unknown kind stays at zero');

select * from finish();
rollback;
