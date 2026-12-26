-- 20270226020000: a demo account gets one scan and what it pays for, once; everything else that costs money is closed.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(17);

insert into auth.users (id, email) values ('e4010000-0000-4000-8000-00000000000a', 'demo@test.local');
insert into public.marketing_documents (user_id, kind, version, body, created_by) values
  ('e4010000-0000-4000-8000-00000000000a', 'product', 1, '{"name":"X"}', 'agent');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e4010000-0000-4000-8000-00000000000a","role":"authenticated"}';

select is((select credits from public.enqueue_cmo_run('plan_week', '{}')), 0, 'the week''s plan is part of the scan');
select is((select credits from public.enqueue_cmo_run('post_draft', '{}')), 0, 'its first draft too');
select is((select credits from public.enqueue_cmo_run('reddit_scan', '{"subs":["saas"]}')), 0, 'one community');
select is((select credits from public.enqueue_cmo_run('reddit_draft', '{}')), 0, 'one Reddit draft');
select is((select credits from public.enqueue_cmo_run('outreach_zones', '{}')), 0, 'and who buys from them');
reset role;
update public.cmo_runs set status = 'done', output = '{"verdict":"none"}' where user_id = 'e4010000-0000-4000-8000-00000000000a';
set local role authenticated;
select throws_ok($$ select public.enqueue_cmo_run('plan_week', '{}') $$, 'P0402', null, 'no second plan');
select throws_ok($$ select public.enqueue_cmo_run('post_draft', '{}') $$, 'P0402', null, 'no second draft');
select throws_ok($$ select public.enqueue_cmo_run('reddit_scan', '{"subs":["startups"]}') $$, 'P0402', null, 'no second community, even when the first found nothing');
select throws_ok($$ select public.enqueue_cmo_run('reddit_draft', '{}') $$, 'P0402', null, 'no second Reddit draft');
select throws_ok($$ select public.enqueue_cmo_run('outreach_zones', '{}') $$, 'P0402', null, 'no second look at who buys');
select throws_ok($$ select public.enqueue_cmo_run('compose_check', '{}') $$, 'P0402', null, 'work outside the scan never runs');
select throws_ok($$ select public.capture_create('https://example.com') $$, 'P0402', null, 'no page capture');
select throws_ok($$ select public.reserve_upload('media', 'x', 1, 'video/mp4', gen_random_uuid()) $$, 'P0402', null, 'no upload');
select throws_ok($$ select public.request_media_transcript(gen_random_uuid()) $$, 'P0402', null, 'no transcript');
select lives_ok($$ select public.start_cmo_run('onboard', '{"site":"example.com"}') $$, 'one website');
reset role;
update public.cmo_runs set status = 'done' where user_id = 'e4010000-0000-4000-8000-00000000000a' and kind = 'onboard';
set local role authenticated;
select throws_ok($$ select public.start_cmo_run('onboard', '{"site":"example.com"}') $$, 'P0402', null, 'once');
select is((select count(*)::int from public.credit_ledger), 0, 'and no credits move');

select * from finish();
rollback;
