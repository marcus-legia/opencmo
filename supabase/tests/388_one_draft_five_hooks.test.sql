-- 20270222010000: one draft with five first lines, and LinkedIn and Facebook always on slots of their own.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(16);

insert into auth.users (id, email) values ('e3880000-0000-4000-8000-00000000000a', 'five-hooks@test.local');
insert into public.profiles (id, email) values ('e3880000-0000-4000-8000-00000000000a', 'five-hooks@test.local')
on conflict (id) do nothing;
update public.profiles set plan = 'starter' where id = 'e3880000-0000-4000-8000-00000000000a';

insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3881000-0000-4000-8000-000000000001', 'e3880000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Five', 'in_review',
   '{"text":"First opening.\n\nThe body.","alternates":["Second opening.\n\nThe body.","Third opening.\n\nThe body.","Fourth opening.\n\nThe body.","A last and quite different way in.\n\nThe body."],
     "format":"steps","hooks":["BELIEF CORRECTION","QUESTION","","NUMBER","STAKES"]}'),
  ('e3881000-0000-4000-8000-000000000002', 'e3880000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Plain', 'in_review',
   '{"text":"A post from before formats."}'),
  ('e3881000-0000-4000-8000-000000000003', 'e3880000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Odd', 'in_review',
   '{"text":"A post with odd keys.","format":7,"hooks":"nope"}'),
  -- Two posts planned for tomorrow while LinkedIn still shared the first slot.
  ('e3881000-0000-4000-8000-000000000011', 'e3880000-0000-4000-8000-00000000000a', 'post', 'X', current_date + 1, 'One', 'planned', '{"slot":0,"targets":["x","threads","linkedin"]}'),
  ('e3881000-0000-4000-8000-000000000012', 'e3880000-0000-4000-8000-00000000000a', 'post', 'X', current_date + 1, 'Two', 'planned', '{"slot":1,"targets":["x"]}');

-- The card shows the format and each version's opening; an older post keeps its card, and so its hash.
select is(public.approval_snapshot('content_item', 'e3881000-0000-4000-8000-000000000001')->>'format', 'steps', 'the card carries the format');
select is(public.approval_snapshot('content_item', 'e3881000-0000-4000-8000-000000000001')->'hooks',
  '["BELIEF CORRECTION","QUESTION","","NUMBER","STAKES"]'::jsonb, 'and the opening of each version');
select ok(not public.approval_snapshot('content_item', 'e3881000-0000-4000-8000-000000000002') ?| array['format', 'hooks'], 'a post without them has neither key');
select ok(not public.approval_snapshot('content_item', 'e3881000-0000-4000-8000-000000000003') ?| array['format', 'hooks'], 'a key of the wrong type is left out');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3880000-0000-4000-8000-00000000000a","role":"authenticated"}';

select lives_ok($$ select public.cmo_rate_drafts('[{"item_id":"e3881000-0000-4000-8000-000000000001","version":4,"verdict":"up"}]') $$, 'the fifth version can be rated');
select is((select words from public.cmo_draft_ratings where item_id = 'e3881000-0000-4000-8000-000000000001'),
  E'A last and quite different way in.\n\nThe body.', 'and its own words are kept');

select lives_ok($$ select public.cmo_decide_post('e3881000-0000-4000-8000-000000000001', 'approve', E'A last and quite different way in.\n\nThe body.') $$, 'the fifth version is approved');
reset role;
select results_eq($$ select chosen_version::int, similarity from public.cmo_draft_outcomes where item_id = 'e3881000-0000-4000-8000-000000000001' $$,
  $$ values (4, 1::real) $$, 'and recorded as the one picked');
select throws_ok($$ update public.cmo_draft_outcomes set chosen_version = 5 where item_id = 'e3881000-0000-4000-8000-000000000001' $$, '23514', null, 'there is no sixth version');

-- LinkedIn and Facebook own their slots without any switch.
insert into public.social_accounts (user_id, platform, handle, zernio_account_id) values
  ('e3880000-0000-4000-8000-00000000000a', 'x', '@f', 'z-x-388'), ('e3880000-0000-4000-8000-00000000000a', 'threads', '@f', 'z-t-388'),
  ('e3880000-0000-4000-8000-00000000000a', 'linkedin', 'F', 'z-l-388');
set local role authenticated;
select lives_ok($$ select public.save_posting_plan('{"text":{"x":1,"threads":1,"linkedin":1,"facebook":0},"video":{"tiktok":0,"instagram":0,"youtube":0}}'::jsonb) $$, 'the plan saves');
reset role;
select is((select body->'targets' from public.content_items where id = 'e3881000-0000-4000-8000-000000000011'), '["x", "threads"]'::jsonb, 'X and Threads share the short post');
select is((select body->'targets' from public.content_items where user_id = 'e3880000-0000-4000-8000-00000000000a' and day = current_date + 1 and (body->>'slot')::int = 1), '["linkedin"]'::jsonb, 'LinkedIn takes its own');
select is((select platform from public.content_items where user_id = 'e3880000-0000-4000-8000-00000000000a' and day = current_date + 1 and (body->>'slot')::int = 1), 'LinkedIn', 'under its own name');

-- Opus 5.6 has its own price; 5 and 5.5 keep theirs.
select is(public.agent_micro_usd('claude-opus-5-6', 1000, 100, 0, 0), 6000::bigint, 'Opus 5.6: 1000x4 + 100x20');
select is(public.agent_micro_usd('claude-opus-5-6', 0, 0, 1000, 1000), 5200::bigint, 'its cache: 0.20 read, 5 write');
select is(public.agent_micro_usd('claude-opus-5-5', 1000, 100, 0, 0), 7500::bigint, 'Opus 5.5 is unchanged');

select * from finish();
rollback;
