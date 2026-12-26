-- 20270222030000: the first emails. Queued when people wait without one, saved by the job, edited by the founder,
-- never written over once edited, written again on request.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(17);

insert into auth.users (id, email) values
  ('e3900000-0000-4000-8000-00000000000a', 'draft-a@test.local'),
  ('e3900000-0000-4000-8000-00000000000b', 'draft-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3900000-0000-4000-8000-00000000000a', 'draft-a@test.local', 'UTC', 'creator'),
  ('e3900000-0000-4000-8000-00000000000b', 'draft-b@test.local', 'UTC', 'free')
on conflict (id) do update set plan = excluded.plan;

select is(public.cmo_job_price('outreach_draft'), 0, 'drafting is free for now');
select is(public.outreach_drafts_start('e3900000-0000-4000-8000-00000000000a'), false, 'nobody waits: nothing queued');

insert into public.outreach_people (id, user_id, source, site, name, email, email_label, checked_at, state) values
  ('e3901000-0000-4000-8000-000000000001', 'e3900000-0000-4000-8000-00000000000a', 'maps', 'one.test', 'One',
   'hi@one.test', 'sure', now(), 'waiting'),
  ('e3901000-0000-4000-8000-000000000002', 'e3900000-0000-4000-8000-00000000000b', 'maps', 'two.test', 'Two',
   'hi@two.test', 'sure', now(), 'waiting');

select is(public.outreach_drafts_start('e3900000-0000-4000-8000-00000000000a'), true, 'someone waits: drafting is queued');
select is(public.outreach_drafts_start('e3900000-0000-4000-8000-00000000000a'), true, 'asking again is fine');
select is((select count(*)::int from public.cmo_runs where user_id = 'e3900000-0000-4000-8000-00000000000a'
  and kind = 'outreach_draft'), 1, 'and still one run');
select is(public.outreach_drafts_start('e3900000-0000-4000-8000-00000000000b'), false, 'an account without a plan gets no drafts');

select is(public.outreach_draft_save('e3900000-0000-4000-8000-00000000000a', 'e3901000-0000-4000-8000-000000000001',
  'Quick question', 'Hi there, ...'), true, 'the job saves a draft');
select is(public.outreach_draft_save('e3900000-0000-4000-8000-00000000000b', 'e3901000-0000-4000-8000-000000000001',
  'X', 'Y'), false, 'not into someone else''s person');
select throws_ok($$ select public.outreach_draft_save('e3900000-0000-4000-8000-00000000000a',
  'e3901000-0000-4000-8000-000000000001', ' ', 'body') $$, '22023', null, 'a draft needs a subject');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3900000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_draft_edit('e3901000-0000-4000-8000-000000000001', 'My subject', 'My words') $$,
  'the founder edits');
select throws_ok($$ select public.enqueue_cmo_run('outreach_draft', '{"x":1}'::jsonb) $$, '22023', null,
  'first emails are never queued with any input the founder likes');
select throws_ok($$ select public.outreach_draft_edit('e3901000-0000-4000-8000-000000000002', 'x', 'y') $$,
  'P0002', null, 'only their own people');
reset role;

select is(public.outreach_draft_save('e3900000-0000-4000-8000-00000000000a', 'e3901000-0000-4000-8000-000000000001',
  'Ferreto again', 'Again'), false, 'an edited draft is never written over');
select is((select draft_body from public.outreach_people where id = 'e3901000-0000-4000-8000-000000000001'), 'My words',
  'the founder''s words stay');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3900000-0000-4000-8000-00000000000a"}';
select lives_ok($$ select public.outreach_draft_redo('e3901000-0000-4000-8000-000000000001') $$, 'write it again');
reset role;
select is((select (draft_body is null and draft_edited_at is null) from public.outreach_people
  where id = 'e3901000-0000-4000-8000-000000000001'), true, 'the old draft is gone');
select is((select count(*)::int from public.cmo_runs where user_id = 'e3900000-0000-4000-8000-00000000000a'
  and kind = 'outreach_draft' and input ? 'person'), 1, 'and a run for that person is queued');

select * from finish();
rollback;
