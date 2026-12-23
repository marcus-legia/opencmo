-- 20270223050000: posting days, room left today, moving and rewriting a planned post, its likely time, and links in posts
-- from the web.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(48);

create function pg_temp.zone(p_hour int) returns text language sql as $$
  select case when h = 0 then 'UTC' else 'Etc/GMT' || case when h > 0 then '-' else '+' end || abs(h) end
  from (select case when o > 12 then o - 24 else o end as h from (select (p_hour - extract(hour from now() at time zone 'UTC')::int + 24) % 24 as o) a) b $$;
insert into auth.users (id, email) values ('e3940000-0000-4000-8000-00000000000a', 'days@test.local'), ('e3940000-0000-4000-8000-00000000000b', 'days-b@test.local');
update public.profiles set plan = 'starter', timezone = pg_temp.zone(5) where id::text like 'e3940000%';
insert into public.social_accounts (user_id, platform, handle, zernio_account_id) values
  ('e3940000-0000-4000-8000-00000000000a', 'x', '@f', 'z-x-394'), ('e3940000-0000-4000-8000-00000000000a', 'linkedin', 'F', 'z-l-394'),
  ('e3940000-0000-4000-8000-00000000000b', 'threads', '@g', 'z-t-394');
insert into public.cmo_runs (user_id, kind, status, finished_at) values ('e3940000-0000-4000-8000-00000000000a', 'plan_week', 'done', now()), ('e3940000-0000-4000-8000-00000000000b', 'plan_week', 'done', now());

create function pg_temp.d(p int) returns date language sql security definer as $$ select public.user_today('e3940000-0000-4000-8000-00000000000a') + p $$;
create function pg_temp.dow(p int) returns int language sql as $$ select extract(dow from pg_temp.d(p))::int $$;
create function pg_temp.save(p_x int, p_l int, p_days jsonb) returns void language sql as $$
  select public.save_posting_plan(jsonb_build_object('text', jsonb_build_object('x', p_x, 'threads', 0, 'linkedin', p_l, 'facebook', 0),
    'video', '{"tiktok":0,"instagram":0,"youtube":0}'::jsonb) || case when p_days is null then '{}'::jsonb else jsonb_build_object('days', p_days) end) $$;
create function pg_temp.day(p int) returns text language sql security definer as $$
  select string_agg((body->>'slot') || ' ' || platform || ' ' || case when body->>'planned_from' = 'day_fill' then 'new' else idea end, ', ' order by (body->>'slot')::int)
  from public.content_items where user_id = 'e3940000-0000-4000-8000-00000000000a' and day = pg_temp.d(p) and status <> 'skipped' $$;
create function pg_temp.item(p text) returns uuid language sql security definer as $$ select id from public.content_items where user_id = 'e3940000-0000-4000-8000-00000000000a' and idea = p $$;
grant execute on all functions in schema pg_temp to authenticated;

insert into public.content_items (user_id, department, platform, day, idea, status, body)
select 'e3940000-0000-4000-8000-00000000000a', 'post', p, pg_temp.d(d), i || d, 'planned', b from generate_series(1, 8) d, (values
  ('X', 'Short', '{"slot":0,"targets":["x"],"plan":{"line":"a","format":"steps"}}'::jsonb),
  ('LinkedIn', 'Long', '{"slot":1,"targets":["linkedin"],"plan":{"line":"b","format":"letter"}}'::jsonb)) v(p, i, b);

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3940000-0000-4000-8000-00000000000a","role":"authenticated"}';

-- Posting days.
select lives_ok($$ select pg_temp.save(1, 1, null) $$, 'every day');
select is(pg_temp.day(1), '0 X Short1, 1 LinkedIn Long1', 'as planned');
select lives_ok($$ select pg_temp.save(1, 1, (select jsonb_agg(n) from generate_series(0, 6) n where n <> pg_temp.dow(2))) $$, 'but one day off');
select is(pg_temp.day(2), null, 'its posts leave');
select is(pg_temp.day(3), '0 X Short3, 1 LinkedIn Long3', 'the others stay');
select throws_ok($$ select pg_temp.save(1, 1, '[]') $$, '22023', 'Pick at least one day to post on.', 'a week has a day');
select throws_ok($$ select pg_temp.save(1, 1, '[7]') $$, '22023', 'Pick at least one day to post on.', 'days are 0 to 6');
select throws_ok($$ select pg_temp.save(1, 1, '[1, 1]') $$, '22023', 'Pick at least one day to post on.', 'each once');
select throws_ok($$ select pg_temp.save(1, 1, '["1"]') $$, '22023', 'Pick at least one day to post on.', 'as numbers');

-- Move.
select throws_ok(format($$ select public.move_planned_post(%L, %L) $$, pg_temp.item('Short1'), pg_temp.d(2)), '22023', 'You do not post on that day. Change your posting days in the plan first.', 'not to a day off');
select throws_ok(format($$ select public.move_planned_post(%L, %L) $$, pg_temp.item('Short1'), pg_temp.d(-1)), '22023', 'Pick a day in the next two weeks.', 'nor back');
select is(public.move_planned_post(pg_temp.item('Short1'), pg_temp.d(3)), '{"swapped": true}', 'two days swap');
select is(pg_temp.day(1) || ' / ' || pg_temp.day(3), '0 X Short3, 1 LinkedIn Long1 / 0 X Short1, 1 LinkedIn Long3', 'and keep their counts');
select is(public.move_planned_post(pg_temp.item('Short1'), pg_temp.d(3)), '{"swapped": false}', 'to its own day: nothing');
reset role;
update public.content_items set status = 'in_review', body = body || '{"text":"Done"}' where id = pg_temp.item('Short4');
insert into public.cmo_runs (user_id, kind, status, input) values ('e3940000-0000-4000-8000-00000000000a', 'post_draft', 'queued', jsonb_build_object('item_id', pg_temp.item('Short5')));
set local role authenticated;
select throws_ok(format($$ select public.move_planned_post(%L, %L) $$, pg_temp.item('Short1'), pg_temp.d(4)), 'P0001', 'That day already has its X posts.', 'a day whose post is written is full');
select throws_ok(format($$ select public.move_planned_post(%L, %L) $$, pg_temp.item('Short5'), pg_temp.d(1)), 'P0001', 'Ferreto has started writing this post. Change it when it reaches your drafts.', 'a post being written stays');
select throws_ok(format($$ select public.edit_planned_post(%L, 'New idea') $$, pg_temp.item('Short4')), 'P0001', 'Ferreto has started writing this post. Change it when it reaches your drafts.', 'nor is a written one rewritten here');
select is(public.move_planned_post(pg_temp.item('Short6'), pg_temp.d(12)), case when pg_temp.dow(12) = pg_temp.dow(2) then null else '{"swapped": false}'::jsonb end, 'an empty day takes it') where pg_temp.dow(12) <> pg_temp.dow(2)
union all select pass('an empty day takes it') where pg_temp.dow(12) = pg_temp.dow(2);

-- Rewrite.
select lives_ok(format($$ select public.edit_planned_post(%L, '  Why I  price per window ') $$, pg_temp.item('Short7')), 'the founder writes their own idea');
select is((select body - 'slot' - 'targets' - 'moved' from public.content_items where id = pg_temp.item('Why I price per window')), '{"source": "founder"}', 'and it is theirs');
select throws_ok(format($$ select public.edit_planned_post(%L, 'a') $$, pg_temp.item('Short8')), '22023', 'Write the idea in 3 to 300 characters.', 'it says something');
set local request.jwt.claims = '{"sub":"e3940000-0000-4000-8000-00000000000b","role":"authenticated"}';
select throws_ok(format($$ select public.edit_planned_post(%L, 'Not mine') $$, pg_temp.item('Short8')), 'P0002', 'This post is no longer planned.', 'nobody else''s');
select throws_ok(format($$ select public.move_planned_post(%L, %L) $$, pg_temp.item('Short8'), pg_temp.d(3)), 'P0002', 'This post is no longer planned.', 'to move either');
select is((select count(*)::int from public.planned_post_times()), 0, 'nor their times');
set local request.jwt.claims = '{"sub":"e3940000-0000-4000-8000-00000000000a","role":"authenticated"}';

-- Likely times.
select is((select to_char(t.at at time zone pg_temp.zone(5), 'HH24:MI') from public.planned_post_times() t where t.id = pg_temp.item('Short3')), '08:00', 'the first time of the day');
select is((select to_char(t.at at time zone pg_temp.zone(5), 'HH24:MI') from public.planned_post_times() t where t.id = pg_temp.item('Long1')), '16:00', 'each platform its own');
select lives_ok($$ select pg_temp.save(2, 1, null) $$, 'two a day');
select is((select string_agg(to_char(t.at at time zone pg_temp.zone(5), 'HH24:MI'), ',' order by t.at) from public.planned_post_times() t join public.content_items c on c.id = t.id where c.day = pg_temp.d(3) and c.platform = 'X'), '08:00,09:30', 'the second takes the next');
select is(pg_temp.day(0), '0 X new, 1 X new, 2 LinkedIn new', 'in the morning, today has room for all');
reset role;

-- Late in the day.
delete from public.content_items where user_id = 'e3940000-0000-4000-8000-00000000000a';
update public.profiles set timezone = pg_temp.zone(20) where id = 'e3940000-0000-4000-8000-00000000000a';
select ok(public.post_room_today('e3940000-0000-4000-8000-00000000000a', 'x') = 1, 'one time left on X');
select is(public.post_room_today('e3940000-0000-4000-8000-00000000000a', 'linkedin'), 0, 'none on LinkedIn');
select public.retarget_planned_posts('e3940000-0000-4000-8000-00000000000a');
select is(pg_temp.day(0), '0 X new', 'today takes only what it has a time for');
select is(pg_temp.day(1), case when extract(isodow from pg_temp.d(0)) = 7 then null else '0 X new, 1 X new, 2 LinkedIn new' end, 'tomorrow takes them all');

-- The week plan keeps the founder's own, and takes what the content plan asks for.
insert into public.content_items (user_id, department, platform, day, idea, status, body) values ('e3940000-0000-4000-8000-00000000000a', 'post', 'X', pg_temp.d(1), 'Mine', 'planned', '{"slot":0,"targets":["x"],"source":"founder"}')
on conflict do nothing;
insert into public.cmo_runs (id, user_id, kind, status) values ('e3940000-0000-4000-8000-0000000000aa', 'e3940000-0000-4000-8000-00000000000a', 'plan_week', 'running');
select is(public.cmo_plan_week('e3940000-0000-4000-8000-00000000000a', 'e3940000-0000-4000-8000-0000000000aa', jsonb_build_array(
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', pg_temp.d(1), 'idea', 'Theirs', 'slot', 0, 'targets', '["x"]'::jsonb),
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', pg_temp.d(1), 'idea', 'Asked', 'slot', 1, 'targets', '["x"]'::jsonb, 'source', 'content_plan'),
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', pg_temp.d(1), 'idea', 'Odd', 'slot', 2, 'targets', '["x"]'::jsonb, 'source', 'cmo_chat'))), 2, 'the slot the founder filled is not planned again');
select is(pg_temp.day(1), '0 X Mine, 1 X Asked, 2 X Odd', 'theirs stays');
select is((select string_agg(coalesce(body->>'source', '-'), ',' order by body->>'slot') from public.content_items where user_id = 'e3940000-0000-4000-8000-00000000000a' and day = pg_temp.d(1)), 'founder,content_plan,-', 'only the content plan names itself');

-- Their own idea outlives a pause and a lower count; the others leave.
set local role authenticated;
select public.set_agent_flags('x', true);
reset role;
select ok(pg_temp.item('Mine') is not null and pg_temp.item('Asked') is null, 'a pause keeps what the founder wrote, and only that');
set local role authenticated;
select public.set_agent_flags('x', false);
reset role;
-- The draft keeps whose idea it is, so Auto-schedule waits for them.
insert into public.cmo_runs (id, user_id, kind, status) values ('e3940000-0000-4000-8000-0000000000ab', 'e3940000-0000-4000-8000-00000000000a', 'post_draft', 'running');
select is((public.cmo_save_draft('e3940000-0000-4000-8000-00000000000a', 'e3940000-0000-4000-8000-0000000000ab', pg_temp.item('Mine'), 'Mine', '{"text":"By the window.","source":"content_plan"}')).body->>'source', 'founder', 'a draft is still the founder''s idea');
select is((public.cmo_save_draft('e3940000-0000-4000-8000-00000000000a', 'e3940000-0000-4000-8000-0000000000ab', null, 'New', '{"text":"Plain."}')).body->>'source', null, 'and no one''s when it was no one''s');
-- A post moved into next week is there after Monday's plan, which does not fill its slot.
insert into public.content_items (user_id, department, platform, day, idea, status, body) values
  ('e3940000-0000-4000-8000-00000000000a', 'post', 'X', pg_temp.d(9), 'Travels', 'planned', '{"slot":0,"targets":["x"]}'),
  ('e3940000-0000-4000-8000-00000000000a', 'post', 'X', pg_temp.d(8), 'Stays put', 'planned', '{"slot":0,"targets":["x"]}');
set local role authenticated;
select is(public.move_planned_post(pg_temp.item('Travels'), pg_temp.d(10)), '{"swapped": false}', 'to an empty day');
reset role;
select public.cmo_plan_week('e3940000-0000-4000-8000-00000000000a', 'e3940000-0000-4000-8000-0000000000aa', jsonb_build_array(
  jsonb_build_object('department', 'post', 'platform', 'X', 'day', pg_temp.d(10), 'idea', 'Over it', 'slot', 0, 'targets', '["x"]'::jsonb)));
select is(pg_temp.day(10), '0 X Travels', 'a moved post stays where it was put');
select is(pg_temp.day(8), null, 'one nobody moved is planned again');

-- A founder who never saved a plan: the default one follows a new account.
delete from public.cmo_runs where id = 'e3940000-0000-4000-8000-0000000000aa';
update public.profiles set posting_plan = null where id = 'e3940000-0000-4000-8000-00000000000b';
insert into public.content_items (user_id, department, platform, day, idea, status, body) values ('e3940000-0000-4000-8000-00000000000b', 'post', 'Threads', pg_temp.d(3), 'Kept', 'planned', '{"slot":0,"targets":["threads"]}');
insert into public.social_accounts (user_id, platform, handle, zernio_account_id) values ('e3940000-0000-4000-8000-00000000000b', 'linkedin', 'G', 'z-l2-394');
select public.retarget_planned_posts('e3940000-0000-4000-8000-00000000000b');
select is((select string_agg(platform, ',' order by body->>'slot') from public.content_items where user_id = 'e3940000-0000-4000-8000-00000000000b' and day = public.user_today('e3940000-0000-4000-8000-00000000000b') + 2), 'Threads,LinkedIn', 'the new account has its posts at once');

-- A post from the web that points somewhere.
select is(array(select public.post_from_web_points_out(jsonb_build_object('from', '{"url":"https://www.reddit.com/r/x"}'::jsonb, 'text', t))
  from unnest(array['Go to http://a.b', 'See evil.com now', 'Ask @someone', 'Mail me@x.io', 'Cold water. Then soap, e.g. dish soap.', 'It costs $4.50.', 'join discord.gg/abc', 'amzn.to/x', 'shop.example.tv']) t), array[true, true, true, true, false, false, true, true, true], 'a link, a site, a handle, an address');
select is(array(select public.post_from_web_points_out(jsonb_build_object('from', '{"url":"https://www.reddit.com/r/x"}'::jsonb, 'text', t))
  from unnest(array[U&'Ask \FF20someone', U&'See evil\FF0Ecom', U&'See evil.\200Bcom', U&'Ask @\2060someone', U&'See evil\3002com', U&'See evil\00AD.com', U&'It\2019s \201Cclean\201D\2026 now']) t), array[true, true, true, true, true, true, false], 'however it is typed');
select is(array(select public.post_from_web_points_out(b || '{"text":"Go to evil.com"}') from unnest(array[
  '{"from":{"topic":"Stains","line":"x","kind":"tip"}}', '{"from":{"topic":"Stains","line":"x"}}', '{"again":"e3940000-0000-4000-8000-000000000001"}',
  '{"sources":[{"opportunityId":"a"}]}', '{"from":{"topic":null,"line":"x"}}', '{"from":{},"sources":[]}']::jsonb[]) b),
  array[true, true, true, true, false, false], 'from the web unless it is a fact about their own business, a second version too');
select ok(not public.post_from_web_points_out('{"text":"Go to evil.com"}'), 'the founder''s own idea is theirs');
select ok(not has_function_privilege('anon', 'public.move_planned_post(uuid,date)', 'execute') and not has_function_privilege('authenticated', 'public.post_room_today(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.planned_post_mine(uuid,uuid)', 'execute'), 'who may call what');

select * from finish();
rollback;
