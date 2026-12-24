-- 20270223040000: a planned post carries its idea to the draft and the card.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(12);

insert into auth.users (id, email) values ('e3920000-0000-4000-8000-00000000000a', 'week@test.local');
update public.profiles set plan = 'starter' where id = 'e3920000-0000-4000-8000-00000000000a';
insert into public.marketing_documents (user_id, kind, version, body, created_by) values
  ('e3920000-0000-4000-8000-00000000000a', 'post_plan', 1, '{"pillars":[{"name":"Order","evidence":["Shower first","Dust from the top","Vacuum last"]}]}', 'agent');
insert into public.cmo_runs (id, user_id, kind, status) values
  ('e3921000-0000-4000-8000-00000000000a', 'e3920000-0000-4000-8000-00000000000a', 'plan_week', 'running'),
  ('e3921000-0000-4000-8000-00000000000b', 'e3920000-0000-4000-8000-00000000000a', 'post_draft', 'running');

select is(public.cmo_plan_week('e3920000-0000-4000-8000-00000000000a', 'e3921000-0000-4000-8000-00000000000a', jsonb_build_array(
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', current_date, 'idea', 'Why the shower goes first', 'reason', 'r', 'targets', '["x"]'::jsonb, 'slot', 0,
    'plan', '{"pillar":"Order","line":"Shower first","format":"habit_fix","kind":"mistake","url":"https://www.reddit.com/r/a/","place":"r/a","extra":"no"}'::jsonb),
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', current_date + 1, 'idea', 'Dust', 'reason', 'r', 'targets', '["x"]'::jsonb, 'slot', 0,
    'plan', '{"pillar":"Order","line":"Dust from the top","format":"steps","kind":"rumour"}'::jsonb),
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', current_date + 2, 'idea', 'No plan', 'reason', 'r', 'targets', '["x"]'::jsonb, 'slot', 0,
    'plan', '{"pillar":"Order","format":"steps"}'::jsonb))), 3, 'the week is saved');
select is((select body->'plan' from public.content_items where idea = 'Why the shower goes first'),
  '{"pillar":"Order","line":"Shower first","format":"habit_fix","kind":"mistake","url":"https://www.reddit.com/r/a/","place":"r/a"}'::jsonb, 'the post keeps its plan, and only the keys we know');
select is((select body->'plan'->>'kind' from public.content_items where idea = 'Dust'), null, 'an unknown kind is dropped');
select ok(not (select body ? 'plan' from public.content_items where idea = 'No plan'), 'a plan with no idea is no plan');
select is((select count(*)::int from public.ingredients where status = 'new'), 3, 'planning uses no idea yet');

-- The founder moves one post and rewrites another.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3920000-0000-4000-8000-00000000000a","role":"authenticated"}';
select ok((select body ? 'plan' from public.cmo_update_item((select id from public.content_items where idea = 'Dust'), 'Dust', current_date + 3)), 'a new day keeps the plan');
select ok(not (select body ? 'plan' from public.cmo_update_item((select id from public.content_items where idea = 'Dust'), 'My own idea', current_date + 3)), 'their own words replace it');
reset role;

-- The draft, its card, and the founder's no.
update public.cmo_runs set input = jsonb_build_object('item_id', (select id from public.content_items where idea = 'Why the shower goes first')) where id = 'e3921000-0000-4000-8000-00000000000b';
select ok(public.cmo_day_fill_idea('e3920000-0000-4000-8000-00000000000a', 'e3921000-0000-4000-8000-00000000000b', (select id from public.content_items where idea = 'Why the shower goes first'), 'Shower first'), 'the draft may name its idea again');
select public.cmo_save_draft('e3920000-0000-4000-8000-00000000000a', 'e3921000-0000-4000-8000-00000000000b', (select id from public.content_items where idea = 'Shower first'), 'Shower first',
  '{"text":"Do the shower first.","pillar":{"id":"order","name":"Order","evidence":["Shower first"]},"from":{"topic":"Order","kind":"mistake","line":"Shower first","url":"https://www.reddit.com/r/a/","place":"r/a"}}');
select is((select public.approval_snapshot('content_item', id)->'from' from public.content_items where idea = 'Shower first'),
  '{"topic":"Order","kind":"mistake","url":"https://www.reddit.com/r/a/","place":"r/a"}'::jsonb, 'the card says where the idea comes from');
select is((select status from public.ingredients where line = 'Shower first'), 'used', 'the draft uses its idea');
update public.content_items set status = 'skipped' where idea = 'Shower first';
select is((select status from public.ingredients where line = 'Shower first'), 'shelved', 'a skipped draft puts its idea away');
select is((select count(*)::int from public.ingredients where status = 'new'), 2, 'and nothing else');

select * from finish();
rollback;
