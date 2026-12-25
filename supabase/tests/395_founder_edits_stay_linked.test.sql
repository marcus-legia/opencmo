-- 20270223060000: a draft rewritten in the Composer keeps the topic, idea and format it was planned with, so the
-- weekly review and the next plan still count it; the founder's own idea outlives the two-day clean-up.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(8);

insert into auth.users (id, email) values ('e3950000-0000-4000-8000-00000000000a', 'linked@test.local');
insert into public.profiles (id, email) values ('e3950000-0000-4000-8000-00000000000a', 'linked@test.local')
on conflict (id) do nothing;
update public.profiles set plan = 'starter' where id = 'e3950000-0000-4000-8000-00000000000a';
insert into public.social_accounts (id, user_id, platform, handle, zernio_account_id) values
  ('e3951100-0000-4000-8000-00000000000a', 'e3950000-0000-4000-8000-00000000000a', 'x', '@founder', 'z-x-395');

insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e3952000-0000-4000-8000-000000000001', 'e3950000-0000-4000-8000-00000000000a', 'post', 'X', current_date, 'Cold water first', 'in_review',
   '{"text":"The draft.","targets":["x"],"slot":0,"format":"steps","again":"e3952000-0000-4000-8000-0000000000ff",
     "from":{"topic":"Stains","line":"Cold water first","kind":"tip"},"pillar":{"id":"stains","name":"Stains","evidence":["Cold water first"]}}'),
  ('e3952000-0000-4000-8000-000000000002', 'e3950000-0000-4000-8000-00000000000a', 'post', 'X', current_date - 5, 'My own idea', 'planned', '{"source":"founder","slot":0,"targets":["x"]}'),
  ('e3952000-0000-4000-8000-000000000003', 'e3950000-0000-4000-8000-00000000000a', 'post', 'X', current_date - 5, 'The plan''s idea', 'planned', '{"slot":1,"targets":["x"]}'),
  ('e3952000-0000-4000-8000-000000000004', 'e3950000-0000-4000-8000-00000000000a', 'post', 'X', current_date - 31, 'My old idea', 'planned', '{"source":"founder","slot":0,"targets":["x"]}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3950000-0000-4000-8000-00000000000a","role":"authenticated"}';
create temp table rewrite on commit drop as
  select public.composer_schedule('x', 'My rewrite.', null, now() + interval '2 days', 'e3952000-0000-4000-8000-000000000001') as r;
create temp table plain on commit drop as
  select public.composer_schedule('x', 'A post of its own.', null, now() + interval '4 days') as r;
reset role;

create temp table item on commit drop as select * from public.content_items where id = (select (r->>'item_id')::uuid from rewrite);
select is((select body->'pillar'->>'id' from item), 'stains', 'a rewrite keeps its topic');
select is((select body->>'format' from item), 'steps', 'and its format');
select is((select body->'from'->>'line' || ' / ' || (body->>'again') from item), 'Cold water first / e3952000-0000-4000-8000-0000000000ff', 'and where its idea came from');
select is((select body->>'text' || ' / ' || (body->>'source') from item), 'My rewrite. / composer', 'with the founder''s words, as theirs');

update public.content_items set status = 'published', published_at = now() - interval '3 days' where id = (select id from item);
select is((select pillar_id || '/' || format from public.cmo_review_posts('e3950000-0000-4000-8000-00000000000a', now())
           where item_id = (select id from item)), 'stains/steps', 'so the weekly review counts it');
select ok((select not body ?| array['pillar', 'format', 'from', 'again'] from public.content_items
           where id = (select (r->>'item_id')::uuid from plain)), 'a post that replaces no draft has none of them');

select is(public.cmo_expire_planned(), 2, 'the late post of the plan and a month-old idea are dropped');
select is((select status from public.content_items where id = 'e3952000-0000-4000-8000-000000000002'), 'planned',
  'the founder''s own idea waits');

select * from finish();
rollback;
