-- 20270222090000: more ways of searching (news, reddit, tiktok) and customers who replied as seeds (spec 08 §6).
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(8);

insert into auth.users (id, email) values
  ('e3970000-0000-4000-8000-00000000000a', 'seeds-a@test.local'),
  ('e3970000-0000-4000-8000-00000000000b', 'seeds-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3970000-0000-4000-8000-00000000000a', 'seeds-a@test.local', 'UTC', 'creator'),
  ('e3970000-0000-4000-8000-00000000000b', 'seeds-b@test.local', 'UTC', 'creator')
on conflict (id) do update set timezone = excluded.timezone, plan = excluded.plan;

select is(public.outreach_sources(), array['maps', 'launches', 'hiring', 'google', 'instagram', 'youtube', 'meta_ads',
  'fb_events', 'news', 'reddit', 'tiktok', 'similar'], 'twelve ways to search');

select is(public.outreach_zones_from_ferreto('e3970000-0000-4000-8000-00000000000a',
  '[{"who":"Florists","plans":[{"source":"tiktok","query":"flower arrangements"},{"source":"news","query":"opens flower shop"},
    {"source":"reddit","query":"my flower shop"}]}]'::jsonb, null), true, 'tiktok, news and reddit are ways to search');
select throws_ok($$ select public.outreach_zones_from_ferreto('e3970000-0000-4000-8000-00000000000b',
  '[{"who":"X","plans":[{"source":"similar","query":"someone"}]}]'::jsonb, null) $$, '22023', null,
  'similar is the radar''s own, never picked');

-- People of zone A: two replied on Instagram (one twice), one declined, one replied from Maps, one still waiting.
insert into public.outreach_people (user_id, zone_id, source, site, source_url, state, replied_at, email, email_label)
select 'e3970000-0000-4000-8000-00000000000a', z.id, v.source, v.site, v.url, v.state, v.at, 'hi@' || v.site, 'sure'
from (select id from public.outreach_zones where user_id = 'e3970000-0000-4000-8000-00000000000a' limit 1) z,
  (values ('instagram', 'bloom.test', 'https://www.instagram.com/BloomAndStem/', 'replied', now() - interval '2 days'),
          ('similar', 'petals.test', 'https://instagram.com/petals.co', 'replied', now() - interval '1 day'),
          ('similar', 'petals2.test', 'https://instagram.com/petals.co/', 'done', now() - interval '3 days'),
          ('instagram', 'no.test', 'https://www.instagram.com/declined_one/', 'declined', now()),
          ('maps', 'shop.test', 'https://shop.test', 'replied', now()),
          ('instagram', 'wait.test', 'https://www.instagram.com/waiting/', 'sent', null),
          ('instagram', 'post.test', 'https://www.instagram.com/p/', 'replied', now())) v(source, site, url, state, at);

select is(public.outreach_radar_context('e3970000-0000-4000-8000-00000000000a')->'zones'->0->'seeds',
  '["petals.co", "bloomandstem"]'::jsonb, 'customers who replied on Instagram, newest first, each once');
select is(jsonb_array_length(public.outreach_radar_context('e3970000-0000-4000-8000-00000000000b')->'zones'), 0,
  'another founder sees nothing of it');

-- At most five seeds a zone.
insert into public.outreach_people (user_id, zone_id, source, site, source_url, state, replied_at, email, email_label)
select 'e3970000-0000-4000-8000-00000000000a', z.id, 'instagram', 'seed' || i || '.test',
  'https://www.instagram.com/seed' || i || '/', 'replied', now() + make_interval(mins => i), 'hi@seed' || i || '.test', 'sure'
from (select id from public.outreach_zones where user_id = 'e3970000-0000-4000-8000-00000000000a' limit 1) z,
  generate_series(1, 6) i;
select is(jsonb_array_length(public.outreach_radar_context('e3970000-0000-4000-8000-00000000000a')->'zones'->0->'seeds'), 5,
  'at most five seeds');
select is(public.outreach_radar_context('e3970000-0000-4000-8000-00000000000a')->'zones'->0->'seeds'->>0, 'seed6',
  'the newest reply first');

select is(jsonb_array_length(public.outreach_radar_context('e3970000-0000-4000-8000-00000000000a')->'zones'->0->'plans'), 3,
  'the zone keeps its own three ways');

select * from finish();
rollback;
