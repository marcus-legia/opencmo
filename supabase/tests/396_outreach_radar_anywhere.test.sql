-- 20270222080000: the radar finds people anywhere (cold outreach spec 08). Ways of searching, places, the book.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(26);

insert into auth.users (id, email) values
  ('e3960000-0000-4000-8000-00000000000a', 'anywhere-a@test.local'),
  ('e3960000-0000-4000-8000-00000000000b', 'anywhere-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3960000-0000-4000-8000-00000000000a', 'anywhere-a@test.local', 'UTC', 'creator'),
  ('e3960000-0000-4000-8000-00000000000b', 'anywhere-b@test.local', 'UTC', 'creator')
on conflict (id) do update set timezone = excluded.timezone, plan = excluded.plan;

-- Sources and places.
select ok('maps' = any (public.outreach_sources()), 'maps is a way to search (397 counts them all)');
select throws_ok($$ insert into public.outreach_people (user_id, source, site, state)
  values ('e3960000-0000-4000-8000-00000000000a', 'carrier_pigeon', 'x.test', 'dropped') $$, '23514', null,
  'a person from an unknown source is refused');
select ok((select count(*) from public.geo_places where level = 'city') > 3000, 'the cities of the US and the UK are there');
select is((select array_agg(id order by id) from public.geo_places where level = 'country' and open), array['GB', 'US'],
  'only the US and the UK are searched yet');
select is((select id from public.geo_places_search('austin', 1)), 'US-TX-4671654', 'the biggest Austin comes first');
select is(public.geo_resolve('[{"country":"US","region":"Texas","city":"Austin"},{"country":"GB","region":"England"},
  {"country":"CA","region":"Ontario"}]'), array['GB-ENG', 'US-TX-4671654'], 'names become ids; Canada is not searched');

-- Ferreto writes zones the old way and the new way.
select is(public.outreach_zones_from_ferreto('e3960000-0000-4000-8000-00000000000a',
  '[{"who":"Venues","source":"maps","query":"event venue"},
    {"who":"Associations","why":"They hold a conference a year","plans":[
      {"source":"google","query":"association annual conference"},{"source":"fb_events","query":"conference"},
      {"source":"google","query":"Association Annual Conference"}]}]'::jsonb,
  'Austin, Texas', array['US-TX'], 'US-TX-4671654'), true, 'Ferreto writes zones with their places and the office');
select is((select plans from public.outreach_zones where user_id = 'e3960000-0000-4000-8000-00000000000a' and position = 0),
  '[{"query": "event venue", "source": "maps", "enabled": true}]'::jsonb, 'an old zone is a zone with one plan');
select is((select jsonb_array_length(plans) from public.outreach_zones
  where user_id = 'e3960000-0000-4000-8000-00000000000a' and position = 1), 2, 'the same search twice is kept once');
select is((select source || '/' || query from public.outreach_zones
  where user_id = 'e3960000-0000-4000-8000-00000000000a' and position = 1), 'google/association annual conference',
  'the first plan stays on the row for what reads it');
select is((select scope from public.outreach_settings where user_id = 'e3960000-0000-4000-8000-00000000000a'),
  array['US-TX'], 'the radar looks in Texas');
select is((select home_place from public.outreach_settings where user_id = 'e3960000-0000-4000-8000-00000000000a'),
  'US-TX-4671654', 'the office is in Austin');
select throws_ok($$ select public.outreach_zones_from_ferreto('e3960000-0000-4000-8000-00000000000b',
  '[{"who":"X","plans":[{"source":"carrier_pigeon","query":"y"}]}]'::jsonb, null) $$, '22023', null, 'an unknown way is refused');
select throws_ok($$ select public.outreach_zones_from_ferreto('e3960000-0000-4000-8000-00000000000b',
  (select jsonb_build_array(jsonb_build_object('who','w','plans',jsonb_agg(jsonb_build_object('source','google','query','q' || i))))
   from generate_series(1, 7) i), null) $$, '22023', null, 'at most six ways a zone');
select throws_ok($$ select public.outreach_zones_from_ferreto('e3960000-0000-4000-8000-00000000000b',
  '[{"who":"X","source":"maps","query":"y","scope":["CA-ON"]}]'::jsonb, null) $$, '22023', null,
  'a place the radar does not search is refused');

-- What a run reads: cities nearest the office first.
select is((public.outreach_radar_context('e3960000-0000-4000-8000-00000000000a')->'zones'->0->'cities'->0->>'id'),
  'US-TX-4671654', 'Austin first, the office is there');
select is((select count(*)::int from jsonb_array_elements(public.outreach_radar_context('e3960000-0000-4000-8000-00000000000a')
  ->'zones'->0->'cities') c where c->>'id' not like 'US-TX-%'), 0, 'only cities in Texas');
select is(jsonb_array_length(public.outreach_radar_context('e3960000-0000-4000-8000-00000000000a')->'zones'->0->'cities'), 60,
  'at most 60 cities');

-- The book.
insert into public.tasks (id, user_id, kind, payload, status, request_id) values
  ('e3962000-0000-4000-8000-000000000001', 'e3960000-0000-4000-8000-00000000000a', 'outreach_radar', '{}', 'running', gen_random_uuid()),
  ('e3962000-0000-4000-8000-000000000002', 'e3960000-0000-4000-8000-00000000000a', 'outreach_radar', '{}', 'done', gen_random_uuid());
select is(public.outreach_coverage_save('e3962000-0000-4000-8000-000000000001', jsonb_build_array(
  jsonb_build_object('zone_id', (select id from public.outreach_zones where user_id = 'e3960000-0000-4000-8000-00000000000a' and position = 0),
    'plan_key', 'maps:event venue', 'place_key', 'US-TX-4671654', 'cursor', 4, 'done', false, 'last_at', 1766500000,
    'pages', 3, 'leads', 60, 'found', 30, 'credits', 3),
  jsonb_build_object('zone_id', 'e3960000-0000-4000-8000-0000000000ff', 'plan_key', 'maps:x', 'place_key', '*'))), 1,
  'a run writes its cells; a zone that is not this founder''s is skipped');
select lives_ok($$ select public.outreach_coverage_save('e3962000-0000-4000-8000-000000000001', jsonb_build_array(
  jsonb_build_object('zone_id', (select id from public.outreach_zones where user_id = 'e3960000-0000-4000-8000-00000000000a' and position = 0),
    'plan_key', 'maps:event venue', 'place_key', 'US-TX-4671654', 'cursor', 6, 'done', false, 'pages', 5, 'found', 40))) $$,
  'the next run writes the same cell again');
select is((select (cursor)::int || '/' || found from public.outreach_coverage where place_key = 'US-TX-4671654'), '6/40',
  'one row a cell, the newest');
select is((public.outreach_radar_context('e3960000-0000-4000-8000-00000000000a')->'book'->0->>'cursor'), '6', 'the book comes back');
select throws_ok($$ select public.outreach_coverage_save('e3962000-0000-4000-8000-000000000002', '[]'::jsonb) $$, 'P0002', null,
  'only a running radar task writes the book');

-- The founder side, under RLS.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3960000-0000-4000-8000-00000000000b"}';
select is((select count(*)::int from public.outreach_coverage), 0, 'B sees none of A''s book');
select lives_ok($$ select public.outreach_settings_set(true, 30, null, '["GB-ENG", "US-NY-5128581"]'::jsonb) $$,
  'B chooses England and New York City');
select is((select scope from public.outreach_settings), array['GB-ENG', 'US-NY-5128581'], 'and sees them');
reset role;

select * from finish();
rollback;
