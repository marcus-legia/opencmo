-- 20270227070000: a radar run never costs more than it held and never charges a person twice; a day of an account is
-- charged once; held credits are not asked for again; a top-up paid with a full discount opens the account.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4070000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.balance(n int) returns int language sql as $$ select credit_balance from public.profiles where id = pg_temp.u(n) $$;
create function pg_temp.give(n int, p int) returns void language sql as $$
  insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(n), p, 'test') $$;
insert into auth.users (id, email) select pg_temp.u(n), 'audit-' || n || '@test.local' from generate_series(1, 6) n;

-- The radar -----------------------------------------------------------------------------------------------------------
create function pg_temp.radar(n int) returns uuid language plpgsql as $$
declare v uuid;
begin
  if not exists (select 1 from public.outreach_zones where user_id = pg_temp.u(n)) then
    perform public.outreach_zones_from_ferreto(pg_temp.u(n), '[{"who":"Caterers","source":"maps","query":"catering"}]'::jsonb, null);
  end if;
  update public.outreach_settings set last_run_on = null where user_id = pg_temp.u(n);
  v := public.outreach_radar_start(pg_temp.u(n), true);
  update public.tasks set status = 'running' where id = v;
  return v;
end $$;
create function pg_temp.find(p_task uuid, p_from int, p_to int, p_state text) returns void language sql as $$
  select public.outreach_person_save(p_task, jsonb_build_object('source', 'maps', 'site', 's' || i || '.com', 'name', 'S',
    'email', 'a@s' || i || '.com', 'email_label', case when p_state = 'waiting' then 'sure' else 'unclear' end, 'state', p_state))
  from generate_series(p_from, p_to) i $$;
create temp table run (n int primary key, id uuid);

select pg_temp.give(1, 800);
insert into run values (1, pg_temp.radar(1));
select is(pg_temp.balance(1), 50, 'ten people are held');
select pg_temp.find((select id from run where n = 1), 1, 12, 'waiting');
select lives_ok($$ select public.outreach_radar_finish((select id from run where n = 1), 'enough', '{}') $$, 'twelve found with little left: the run still ends');
select is(pg_temp.balance(1), 50, 'and costs what was held, never more');
select public.outreach_radar_finish((select id from run where n = 1), 'enough', '{}');
select is(pg_temp.balance(1), 50, 'ending it again changes nothing');
update public.tasks set status = 'failed' where id = (select id from run where n = 1);
select is(pg_temp.balance(1), 800, 'a failed run gives everything back');
select public.outreach_radar_finish((select id from run where n = 1), 'enough', '{}');
select is(pg_temp.balance(1), 800, 'and an answer that comes after it takes nothing');

select pg_temp.give(2, 10000);
insert into run values (2, pg_temp.radar(2));
select pg_temp.find((select id from run where n = 2), 1, 4, 'unchecked');
update public.outreach_people set state = 'sent' where user_id = pg_temp.u(2) and site = 's4.com';
select public.outreach_radar_finish((select id from run where n = 2), 'short', '{}');
select is(pg_temp.balance(2), 9700, 'four people found are paid for, one of them already written to');
update public.tasks set status = 'done' where id = (select id from run where n = 2);
insert into run values (3, pg_temp.radar(2));
select pg_temp.find((select id from run where n = 3), 1, 5, 'waiting');
select public.outreach_radar_finish((select id from run where n = 3), 'short', '{}');
select is(pg_temp.balance(2), 9625, 'checked again the next day, only the new person is');

-- Connected accounts ---------------------------------------------------------------------------------------------------
select pg_temp.give(3, 10000);
select public.zernio_profile_save(pg_temp.u(3), 'prof-407');
select public.social_account_save(pg_temp.u(3), 'x', '@a', null, 'acc-407-1');
select public.social_account_drop(pg_temp.u(3), (select id from public.social_accounts where user_id = pg_temp.u(3)));
select public.social_account_save(pg_temp.u(3), 'x', '@a', null, 'acc-407-2');
select public.account_fees_run();
select is(pg_temp.balance(3), 9750, 'disconnected and connected again: one day, one charge');
select public.social_account_save(pg_temp.u(3), 'threads', '@a', null, 'acc-407-3');
select is(pg_temp.balance(3), 9500, 'another platform is its own day');
select pg_temp.give(3, -9500);
update public.profiles set plan = 'starter' where id = pg_temp.u(3);
select is((select count(*)::int from public.lapsed_social_accounts(500) where user_id = pg_temp.u(3)), 0, 'a day paid before reconnecting is not owed');

-- Held credits ---------------------------------------------------------------------------------------------------------
create function pg_temp.accounts(n int) returns void language sql as $$
  insert into public.social_accounts (user_id, platform, handle, zernio_account_id)
  select pg_temp.u(n), p, '@a', 'acc-407-' || n || p from unnest(array['x', 'threads']) p $$;
select pg_temp.give(4, 3000);
insert into public.credit_orders (id, user_id, kind, estimate_credits, request_id)
  values ('e4071000-0000-4000-8000-000000000001', pg_temp.u(4), 'explainer', 2500, gen_random_uuid());
select public.credit_hold(pg_temp.u(4), 'credit_order', 'e4071000-0000-4000-8000-000000000001', 2500, 'Job hold');
select pg_temp.accounts(4);
select lives_ok($$ select public.credit_order_draw('e4071000-0000-4000-8000-000000000001', 'generation', 'e4072000-0000-4000-8000-000000000001', 2500, 'Generate hold') $$,
  'a confirmed job runs on what it held, whatever the reserve is by then');
select is(array[pg_temp.balance(4), public.credit_held('credit_order', 'e4071000-0000-4000-8000-000000000001'), public.credit_held('generation', 'e4072000-0000-4000-8000-000000000001')],
  array[500, 0, 2500], 'the credits only moved');

select pg_temp.give(5, 1250);
insert into public.jobs (id, user_id, source_url, status) values ('e4073000-0000-4000-8000-000000000001', pg_temp.u(5), 'storage://' || pg_temp.u(5) || '/a.mp4', 'running');
select public.credit_hold(pg_temp.u(5), 'job', 'e4073000-0000-4000-8000-000000000001', 1250, 'Hold', 'e4073000-0000-4000-8000-000000000001');
select pg_temp.accounts(5);
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(5), 'role', 'authenticated')::text, true);
set local role authenticated;
select lives_ok($$ select public.cancel_job('e4073000-0000-4000-8000-000000000001') $$, 'a video can be cancelled when the rest is kept aside');
reset role;
select is(pg_temp.balance(5), 1125, 'and its one started minute is charged');

-- A full discount ------------------------------------------------------------------------------------------------------
select public.billing_catalog_put_topup('prod_407aaaa', 10);
select public.process_creem_event('evt_407_1', 'checkout.completed', now(), jsonb_build_object(
  'customer', '{"id":"cus_407"}'::jsonb, 'product', '{"id":"prod_407aaaa"}'::jsonb, 'metadata', jsonb_build_object('user_id', pg_temp.u(6)),
  'order', '{"id":"ord_407","transaction":"tran_407","amount":1000,"amount_paid":0,"currency":"USD"}'::jsonb));
select pg_temp.give(6, -10000);
select is(public.cmo_paid(pg_temp.u(6)), true, 'a top-up paid with a discount code opens the account for good');

select * from finish();
rollback;
