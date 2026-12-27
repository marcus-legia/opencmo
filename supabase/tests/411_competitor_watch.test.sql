-- 20270228020000: competitors' public pages read once a week, their customers, the agencies behind the founder's own
-- list, and notes on a person. What the reader saves, what is news, and what a founder may see and change.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4100000-0000-4000-8000-00000000000' || n)::uuid $$;
-- 1 and 2 have paid; 3 is in demo mode.
insert into auth.users (id, email) select pg_temp.u(n), 'watch-' || n || '@test.local' from generate_series(1, 3) n;
insert into public.profiles (id, email, plan) select pg_temp.u(n), 'watch-' || n || '@test.local', case when n < 3 then 'creator' else 'free' end from generate_series(1, 3) n
on conflict (id) do update set plan = excluded.plan;
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(1), 500000, 'test grant'), (pg_temp.u(2), 500000, 'test grant');
insert into public.outreach_settings (user_id) values (pg_temp.u(1)), (pg_temp.u(2)) on conflict do nothing;
insert into public.competitors (id, user_id, site, name) values
  (pg_temp.u(5), pg_temp.u(1), 'rival.test', 'Rival'), (pg_temp.u(6), pg_temp.u(2), 'other.test', 'Other'), (pg_temp.u(7), pg_temp.u(3), 'demo.test', 'Demo');

create function pg_temp.act(n int) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.claim(again boolean default true) returns jsonb language sql as $$ select public.competitor_watch_claim(50, 12, pg_temp.u(5), again) $$;
create function pg_temp.home() returns uuid language sql as $$ select id from public.competitor_pages where competitor_id = pg_temp.u(5) and url = 'https://rival.test/' $$;
create function pg_temp.c(k text) returns public.competitor_customers language sql as $$ select * from public.competitor_customers where competitor_id = pg_temp.u(5) and key = k $$;

-- Claiming -----------------------------------------------------------------------------------------------------------
create temp table first as select public.competitor_watch_claim(50) as w;
select is((select count(*)::int from first, jsonb_array_elements(w) x where x->>'kind' = 'page' and (x->>'user')::uuid in (pg_temp.u(1), pg_temp.u(2))), 2, 'a home page for each competitor of an account with credits');
select is((select count(*)::int from public.competitor_pages where user_id = pg_temp.u(3)), 0, 'nothing is read for a demo account');
select is((select x->>'baseline' from first, jsonb_array_elements(w) x where x->>'id' = pg_temp.home()::text), 'true', 'the first reading is where it starts');
select is((select count(*)::int from jsonb_array_elements(public.competitor_watch_claim(50)) x where (x->>'user')::uuid = pg_temp.u(1)), 0, 'what is claimed is not claimed twice');
select is(jsonb_array_length(pg_temp.claim(false)), 0, 'a second round takes only what is new');
select is(jsonb_array_length(pg_temp.claim()), 1, 'the founder can ask for a check');

-- A page -------------------------------------------------------------------------------------------------------------
select public.competitor_page_save(pg_temp.home(), null, '[{"t": "Hello"}]', '[{"kind": "added", "text": "Hello"}]', '{https://rival.test/work}',
  '[{"key": "bakery.test", "name": "Bakery", "site": "bakery.test", "how": "linked", "evidence": "Linked", "url": "https://rival.test/"},
    {"key": "story:dentist", "name": "Dentist", "site": null, "how": "case_study", "evidence": "Has a story", "url": "https://rival.test/work/dentist"}]');
select is((select count(*)::int from public.competitor_events where user_id = pg_temp.u(1)), 0, 'a first reading is not news');
select is((select count(*)::int from public.competitor_customers where user_id = pg_temp.u(1)), 2, 'and its customers are kept');
select is((select array_agg(x->>'kind' order by x->>'kind') from jsonb_array_elements(pg_temp.claim(false)) x), array['customer', 'customer', 'page'], 'the next round reads what this one found');
select is(jsonb_array_length(pg_temp.claim()), 2 + 1, 'the page just read waits ten minutes');
select public.competitor_page_save(pg_temp.home(), 'The page did not open.');
select is((select lines from public.competitor_pages where id = pg_temp.home()), '[{"t": "Hello"}]', 'an error changes nothing that was known');
select public.competitor_page_save(pg_temp.home(), null, '[{"t": "Hello", "m": "2027-01-01"}, {"t": "From $900"}]', '[{"kind": "price", "text": "From $900"}]', '{}',
  '[{"key": "gym.test", "name": "Gym", "site": "gym.test", "how": "linked", "evidence": "Linked", "url": "https://rival.test/"},
    {"key": "bakery.test", "name": "Bakery", "site": "bakery.test", "how": "linked", "evidence": "Linked", "url": "https://rival.test/"}]');
select is((select array_agg(kind || ':' || coalesce(site, '') order by kind) from public.competitor_events where user_id = pg_temp.u(1)), array['new_customer:gym.test', 'price:'], 'later, a price and a new customer are');
select is((select last_error from public.competitor_pages where id = pg_temp.home()), null, 'a good reading clears the error');
select ok((select next_read_at < now() + interval '4 days' from public.competitor_pages where id = pg_temp.home()), 'a line that went missing is looked at again in three days');

select public.competitor_page_save(pg_temp.home(), null, '[]', '[{"kind": "price", "text": "Twice"}]', '{}', '[]', now() - interval '1 hour');
select is((select count(*)::int from public.competitor_events where text = 'Twice'), 0, 'a reader that was overtaken saves nothing');
-- Two readings of a long list: what is stored already takes no place from what is new.
insert into public.competitors (id, user_id, site, name) values (pg_temp.u(9), pg_temp.u(1), 'long.test', 'Long');
select public.competitor_watch_claim(1, 1, pg_temp.u(9));
create function pg_temp.long(n int) returns void language sql as $$
  select public.competitor_page_save((select id from public.competitor_pages where competitor_id = pg_temp.u(9) and url = 'https://long.test/'), null, '[]', '[]',
    '{}', (select jsonb_agg(jsonb_build_object('key', 'c' || i || '.test', 'name', 'C' || i, 'site', 'c' || i || '.test', 'how', 'linked', 'evidence', 'Linked', 'url', 'https://long.test/') order by i) from generate_series(1, n) i)) $$;
select pg_temp.long(50);
select pg_temp.long(51);
select is((select count(*)::int from public.competitor_customers where competitor_id = pg_temp.u(9)), 51, 'the fifty-first is kept');
select is((select count(*)::int from public.competitor_events where competitor_id = pg_temp.u(9)), 1, 'and is the only news');
delete from public.competitors where id = pg_temp.u(9);

-- The website behind a story -----------------------------------------------------------------------------------------
select public.competitor_customer_site((pg_temp.c('story:dentist')).id, 'dentist.test');
select is((pg_temp.c('story:dentist')).site, 'dentist.test', 'the story gives the website');
insert into public.competitor_customers (id, user_id, competitor_id, key, name, how, evidence, evidence_url)
values (pg_temp.u(8), pg_temp.u(1), pg_temp.u(5), 'story:bakery', 'The bakery', 'case_study', 'Has a story', 'https://rival.test/work/bakery');
select public.competitor_customer_site(pg_temp.u(8), 'bakery.test');
select ok((select hidden_at is not null from public.competitor_customers where id = pg_temp.u(8)), 'a business already there is not shown twice, nor news again');

-- A customer's own website -------------------------------------------------------------------------------------------
select public.competitor_customer_save((pg_temp.c('bakery.test')).id, null, 'Website by Rival', '[{"id": "not_mobile"}]', 'ana@bakery.test');
select is((pg_temp.c('bakery.test')).how, 'credit', 'their site names the competitor');
select public.competitor_customer_save((pg_temp.c('bakery.test')).id, 'The page did not open.');
select is((pg_temp.c('bakery.test')).missing_since, null, 'a site that did not open says nothing about the name');
select public.competitor_customer_save((pg_temp.c('bakery.test')).id, null, null, '[]', 'ana@bakery.test');
select ok((pg_temp.c('bakery.test')).missing_since is not null and (pg_temp.c('bakery.test')).gone_at is null, 'missing once is not gone');
select public.competitor_customer_save((pg_temp.c('bakery.test')).id, null, null, '[]', 'ana@bakery.test');
select is((pg_temp.c('bakery.test')).gone_at, null, 'nor twice on one day');
update public.competitor_customers set missing_since = now() - interval '4 days' where key = 'bakery.test' and user_id = pg_temp.u(1);
select public.competitor_customer_save((pg_temp.c('bakery.test')).id, null, null, '[{"id": "old_footer", "year": 2021}]', 'ana@bakery.test');
select ok((pg_temp.c('bakery.test')).gone_at is not null, 'gone after two readings days apart');
select is((select text from public.competitor_events where kind = 'credit_gone' and user_id = pg_temp.u(1)), 'bakery.test no longer names Rival. It used to say: Website by Rival', 'and told once, with what it said');
select public.competitor_customer_save((pg_temp.c('gym.test')).id, null, null, '[]', null);
select is((pg_temp.c('gym.test')).missing_since, null, 'a site that never named them cannot lose the name');

-- Agencies behind the founder's own list -----------------------------------------------------------------------------
insert into public.outreach_people (user_id, source, site, name, email, email_label, state)
select pg_temp.u(1), 'maps', s, initcap(split_part(s, '.', 1)), 'hi@' || s, 'sure', 'waiting' from unnest(array['cafe.test', 'vet.test', 'salon.test']) s;
select public.competitor_watch_claim(50);
select public.site_maker_save(pg_temp.u(1), 'cafe.test', null, 'studio.test', 'Studio', 'Site by Studio');
select public.site_maker_save(pg_temp.u(1), 'vet.test', null, 'studio.test', 'Studio', 'Site by Studio');
select public.site_maker_save(pg_temp.u(1), 'salon.test', null, 'rival.test', 'Rival', 'Built by Rival');
select is((pg_temp.c('salon.test')).how, 'credit', 'signed by a competitor they keep: that competitor''s customer');

insert into public.competitors (id, user_id, site, name) values (pg_temp.u(9), pg_temp.u(1), 'studio.test', 'Studio');
select public.competitor_watch_claim(1, 1, pg_temp.u(9));
select is((select count(*)::int from public.competitor_customers where competitor_id = pg_temp.u(9)), 2, 'an agency the founder starts to watch brings the businesses it signed');
delete from public.competitors where id = pg_temp.u(9);

set local role authenticated;
select pg_temp.act(1);
select results_eq('select site, name, businesses from public.competitor_ideas()', $$values ('studio.test', 'Studio', 2)$$, 'an agency seen twice, never one they already keep');
select lives_ok($$select public.competitor_idea_hide('studio.test')$$, 'the founder hides it');
select is((select count(*)::int from public.competitor_ideas()), 0, 'and it stays hidden');

-- The founder's list -------------------------------------------------------------------------------------------------
create temp table ids as select key, id from public.competitor_customers;
grant select on ids to public;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from ids where key = k $$;
select lives_ok($$select public.competitor_customer_hide(pg_temp.id('gym.test'))$$, 'one can be hidden');

-- Notes --------------------------------------------------------------------------------------------------------------
reset role;
create temp table person as select id from public.outreach_people where user_id = pg_temp.u(1) and site = 'cafe.test';
grant select on person to public;
set local role authenticated;
select lives_ok($$select public.outreach_note_add((select id from person), '  Asked about bookings  ', 'claude')$$, 'a note');
select results_eq('select body, via from public.outreach_notes', $$values ('Asked about bookings', 'claude')$$, 'kept trimmed, with who wrote it');
select throws_ok($$select public.outreach_note_add((select id from person), '   ')$$, '22023', null, 'never an empty one');
select throws_ok($$select public.outreach_note_add((select id from person), 'x', 'robot')$$, '22023', null, 'nor an unknown writer');

-- An email Gmail never confirmed counts as written ----------------------------------------------------------------
select is(public.outreach_contact_check('hi@vet.test')->>'reason', 'ok', 'nobody wrote to them');
reset role;
insert into public.outreach_messages (user_id, person_id, kind, zernio_account_id, to_email, subject, body, status)
select pg_temp.u(1), id, 'first', 'acc', email, 'Hi', 'Hello', 'unknown' from public.outreach_people where user_id = pg_temp.u(1) and site = 'vet.test';
set local role authenticated;
select is(public.outreach_contact_check('hi@vet.test')->>'reason', 'contacted_recently', 'one that may have gone out is not sent again');

-- Someone else, and demo mode ----------------------------------------------------------------------------------------
create temp table note as select id from public.outreach_notes;
grant select on note to public;
select pg_temp.act(2);
select is((select count(*)::int from public.competitor_customers) + (select count(*)::int from public.competitor_events) + (select count(*)::int from public.site_makers)
  + (select count(*)::int from public.outreach_notes), 0, 'another founder sees none of it');
select throws_like($$select public.competitor_customer_hide(pg_temp.id('bakery.test'))$$, '%no longer on this list%', 'nor hides on it');
select throws_like($$select public.outreach_note_add((select id from person), 'x')$$, '%no longer on your list%', 'nor writes a note there');
select is(public.outreach_note_remove((select id from note)), false, 'nor removes one');
select pg_temp.act(3);
select throws_ok($$select public.outreach_note_add((select id from person), 'x')$$, 'P0402', null, 'and writes no note');
select throws_ok($$select public.competitor_watch_claim(1)$$, '42501', null, 'the reader''s functions are closed to founders');
select pg_temp.act(1);
select is(public.outreach_note_remove((select id from note)), true, 'the founder removes their own note');
reset role;

delete from public.competitors where id = pg_temp.u(5);
select is((select count(*)::int from public.competitor_customers where user_id = pg_temp.u(1)) + (select count(*)::int from public.competitor_pages where user_id = pg_temp.u(1))
  + (select count(*)::int from public.competitor_events where user_id = pg_temp.u(1)), 0, 'removing a competitor removes what was read about them');

select * from finish();
rollback;
