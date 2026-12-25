-- Cold outreach spec 07: the Numbers tab counts a founder's own first emails per zone, and the radar's turns per zone
-- follow the replies and the Not a fit picks. Another founder sees nothing; no zone ever gets zero turns.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;

select plan(17);

insert into auth.users (id, email) values
  ('e3940000-0000-4000-8000-00000000000a', 'numbers-a@test.local'),
  ('e3940000-0000-4000-8000-00000000000b', 'numbers-b@test.local');
insert into public.profiles (id, email, timezone, plan) values
  ('e3940000-0000-4000-8000-00000000000a', 'numbers-a@test.local', 'UTC', 'creator'),
  ('e3940000-0000-4000-8000-00000000000b', 'numbers-b@test.local', 'UTC', 'creator')
on conflict (id) do update set plan = excluded.plan;
insert into public.outreach_zones (id, user_id, position, who, why, source, query) values
  ('e3941000-0000-4000-8000-000000000001', 'e3940000-0000-4000-8000-00000000000a', 0, 'Wedding planners', 'w', 'maps', 'wedding planner'),
  ('e3941000-0000-4000-8000-000000000002', 'e3940000-0000-4000-8000-00000000000a', 1, 'Caterers', 'w', 'maps', 'caterer'),
  ('e3941000-0000-4000-8000-000000000003', 'e3940000-0000-4000-8000-00000000000a', 2, 'Churches', 'w', 'maps', 'church'),
  ('e3941000-0000-4000-8000-000000000004', 'e3940000-0000-4000-8000-00000000000a', 3, 'Schools', 'w', 'maps', 'school');

-- Wedding planners: 20 sent, 6 replied (one then said no), 1 bounced (unclear). Caterers: 30 sent, nobody wrote back.
-- Churches: 12 Not a fit, 2 sent. Schools: 4 sent, 1 replied. One more first email 40 days ago, from a zone since removed.
insert into public.outreach_people (id, user_id, zone_id, source, site, name, email, email_label, checked_at, state,
  replied_at, not_fit_reason)
select gen_random_uuid(), 'e3940000-0000-4000-8000-00000000000a', z, 'maps', s, s, 'hi@' || s, label, now(), st, rep, why
from (values
  ('e3941000-0000-4000-8000-000000000001'::uuid, 'wp', 20, 'sure'),
  ('e3941000-0000-4000-8000-000000000002'::uuid, 'ca', 30, 'sure'),
  ('e3941000-0000-4000-8000-000000000003'::uuid, 'ch', 2, 'sure'),
  ('e3941000-0000-4000-8000-000000000004'::uuid, 'sc', 4, 'sure'),
  (null::uuid, 'gone', 1, 'sure')
) as g(z, prefix, n, label0)
cross join lateral generate_series(1, g.n) as i
cross join lateral (select g.prefix || i || '.test' as s,
  case when g.prefix = 'wp' and i = 20 then 'unclear' else g.label0 end as label,
  case when g.prefix = 'wp' and i <= 5 then 'replied' when g.prefix = 'wp' and i = 6 then 'declined'
    when g.prefix = 'wp' and i = 20 then 'bounced' when g.prefix = 'sc' and i = 1 then 'replied' else 'sent' end as st,
  case when (g.prefix = 'wp' and i <= 6) or (g.prefix = 'sc' and i = 1) then now() else null end as rep,
  null::text as why) x;
insert into public.outreach_messages (user_id, person_id, zernio_account_id, to_email, subject, body, status, sent_at,
  provider_message_id, thread_id)
select p.user_id, p.id, 'acc', p.email, 'Hello', 'Body', 'sent',
  case when p.site = 'gone1.test' then now() - interval '40 days' else now() - interval '2 days' end, 'zm-' || p.site, 'th-' || p.site
from public.outreach_people p where p.user_id = 'e3940000-0000-4000-8000-00000000000a';
insert into public.outreach_people (user_id, zone_id, source, site, name, email, email_label, checked_at, state, not_fit_reason)
select 'e3940000-0000-4000-8000-00000000000a', 'e3941000-0000-4000-8000-000000000003', 'maps', 'nf' || i || '.test', 'x',
  'hi@nf' || i || '.test', 'sure', now(), 'not_fit', case when i <= 8 then 'wrong_kind' when i <= 10 then 'too_big' else null end
from generate_series(1, 12) i;
update public.outreach_people set created_at = now() - interval '41 days' where site = 'gone1.test';
-- Two people found and still waiting in Schools.
insert into public.outreach_people (user_id, zone_id, source, site, name, email, email_label, checked_at, state) values
  ('e3940000-0000-4000-8000-00000000000a', 'e3941000-0000-4000-8000-000000000004', 'maps', 'wait1.test', 'w', 'a@wait1.test', 'sure', now(), 'waiting'),
  ('e3940000-0000-4000-8000-00000000000a', 'e3941000-0000-4000-8000-000000000004', 'maps', 'wait2.test', 'w', null, null, null, 'dropped');

-- The radar's turns -----------------------------------------------------------------------------------------------------
select is((select weight from public.outreach_zone_weights('e3940000-0000-4000-8000-00000000000a')
  where zone_id = 'e3941000-0000-4000-8000-000000000001'), 3, 'replies well above the founder''s rate: more turns');
select is((select weight from public.outreach_zone_weights('e3940000-0000-4000-8000-00000000000a')
  where zone_id = 'e3941000-0000-4000-8000-000000000002'), 1, 'thirty emails and no reply: fewer turns');
select is((select weight from public.outreach_zone_weights('e3940000-0000-4000-8000-00000000000a')
  where zone_id = 'e3941000-0000-4000-8000-000000000003'), 1, 'mostly Not a fit: fewer turns');
select is((select weight from public.outreach_zone_weights('e3940000-0000-4000-8000-00000000000a')
  where zone_id = 'e3941000-0000-4000-8000-000000000004'), 2, 'too few emails to tell: the default');
select is((select min(weight) from public.outreach_zone_weights('e3940000-0000-4000-8000-00000000000a')), 1, 'never zero');
select ok(not has_function_privilege('authenticated', 'public.outreach_zone_weights(uuid)', 'execute'), 'the radar''s, not the founder''s');

-- The Numbers tab -------------------------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3940000-0000-4000-8000-00000000000a"}';
select throws_ok($$ select public.outreach_numbers(7) $$, '22023', 'Numbers cover the last 30 days or all time.', 'two windows only');
select is((public.outreach_numbers(30))->'total'->>'sent', '56', 'sent in 30 days');
select is((public.outreach_numbers(0))->'total'->>'sent', '57', 'all time takes the older one too');
select is(((public.outreach_numbers(30))->'zones'->0) - 'id',
  '{"who": "Wedding planners", "found": 20, "sent": 20, "replied": 6, "saidNo": 1, "bounced": 1, "notFit": 0, "weight": 3, "enabled": true}'::jsonb,
  'one zone''s row');
select is((public.outreach_numbers(30))->'zones'->3->>'found', '5', 'found counts people with an address, not the dropped');
select is((public.outreach_numbers(30))->'total'->'reasons',
  '{"wrong_kind": 8, "too_big": 2, "wrong_place": 0, "other": 2}'::jsonb, 'Not a fit reasons');
select is((public.outreach_numbers(30))->'total'->'unclear', '{"sent": 1, "bounced": 1}'::jsonb, 'unclear addresses on their own');
select is(jsonb_array_length((public.outreach_numbers(30))->'zones'), 4, 'the removed zone sent nothing in 30 days');
select is((public.outreach_numbers(0))->'zones'->4->>'who', null, 'all time shows it as a zone removed');

set local request.jwt.claims = '{"sub":"e3940000-0000-4000-8000-00000000000b"}';
select is((public.outreach_numbers(0))->'total'->>'sent', '0', 'another founder sees none of it');
select is((public.outreach_numbers(0))->'zones', '[]'::jsonb, 'nor the zones');
reset role;

select * from finish();
rollback;
