-- 20270227070000: a radar run never costs more than it held and never charges a person twice; a day of an account is
-- charged once; held credits are not asked for again; a top-up paid with a full discount opens the account; a refund
-- also takes the credits that running work gives back later.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4070000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.balance(n int) returns int language sql as $$ select credit_balance from public.profiles where id = pg_temp.u(n) $$;
create function pg_temp.give(n int, p int) returns void language sql as $$
  insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(n), p, 'test') $$;
insert into auth.users (id, email) select pg_temp.u(n), 'audit-' || n || '@test.local' from generate_series(1, 9) n;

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

-- A refund while work is running ------------------------------------------------------------------------------------------
create function pg_temp.topup(n int, p_no int) returns void language sql as $$
  select public.process_creem_event('evt_407_t' || p_no, 'checkout.completed', now(), jsonb_build_object(
    'customer', jsonb_build_object('id', 'cus_407_' || n), 'product', '{"id":"prod_407aaaa"}'::jsonb, 'metadata', jsonb_build_object('user_id', pg_temp.u(n)),
    'order', jsonb_build_object('id', 'ord_407_' || p_no, 'transaction', 'tran_407_' || p_no, 'amount', 1000, 'amount_paid', 1000, 'currency', 'USD'))) $$;
create function pg_temp.refund(p_no int) returns void language sql as $$
  select public.process_creem_event('evt_407_r' || p_no, 'refund.created', now(), jsonb_build_object(
    'id', 'ref_407_' || p_no, 'refund_amount', 1000, 'transaction', jsonb_build_object('id', 'tran_407_' || p_no))) $$;
create function pg_temp.job(n int, p_job int, p_hold int) returns uuid language plpgsql as $$
declare v uuid := ('e4074000-0000-4000-8000-00000000000' || p_job)::uuid;
begin
  insert into public.jobs (id, user_id, source_url, status) values (v, pg_temp.u(n), 'storage://' || pg_temp.u(n) || '/a.mp4', 'running');
  perform public.credit_hold(pg_temp.u(n), 'job', v, p_hold, 'Hold', v);
  return v;
end $$;
-- The end of a transaction, where the refund looks at what came back.
create function pg_temp.commits() returns void language plpgsql as $$
begin set constraints all immediate; set constraints all deferred; end $$;

select pg_temp.topup(7, 1), pg_temp.job(7, 1, 4000), pg_temp.job(7, 2, 3000);
select pg_temp.refund(1);
select is(pg_temp.balance(7), 0, 'a full refund takes what is left');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(7), 'role', 'authenticated')::text, true);
set local role authenticated;
select lives_ok($$ select public.cancel_job('e4074000-0000-4000-8000-000000000001') $$, 'work still running can be cancelled after the refund');
reset role;
select pg_temp.commits();
select is(pg_temp.balance(7), 0, 'and what it held goes with the refund');
-- A job that moves its hold to its next step gives it back and takes it again: the refund must not stop it half way.
insert into public.credit_orders (id, user_id, kind, estimate_credits, request_id)
  values ('e4071000-0000-4000-8000-000000000002', pg_temp.u(7), 'explainer', 3000, gen_random_uuid());
insert into public.credit_ledger (user_id, delta, reason, ref_kind, ref_id) values
  (pg_temp.u(7), 3000, 'test', 'job', 'e4074000-0000-4000-8000-000000000002'),
  (pg_temp.u(7), -3000, 'test', 'credit_order', 'e4071000-0000-4000-8000-000000000002');
select lives_ok($$ select public.credit_order_draw('e4071000-0000-4000-8000-000000000002', 'generation', 'e4072000-0000-4000-8000-000000000002', 2000, 'Generate hold') $$,
  'a confirmed job goes on to its next step after the refund');
select pg_temp.commits();
select is(public.credit_held('generation', 'e4072000-0000-4000-8000-000000000002'), 2000, 'with its credits still held');
-- Credits added after the refund belong to the new payment.
select pg_temp.topup(7, 2);
select public.credit_refund(pg_temp.u(7), 'generation', 'e4072000-0000-4000-8000-000000000002', 'Generate refund');
select pg_temp.commits();
select is(pg_temp.balance(7), 10000, 'a new top-up is kept whole while the old hold is taken');
select public.credit_refund(pg_temp.u(7), 'job', pg_temp.job(7, 3, 5000), 'Refund: job failed');
select pg_temp.commits();
select is(pg_temp.balance(7), 10000, 'and so is what the new top-up paid for');
-- Its first job kept a started minute (125), and its confirmed job still holds 1000.
select is((select array[granted_credits, clawed_credits, short_credits] from public.creem_transactions where transaction_id = 'tran_407_1'),
  array[10000, 8875, 1125], 'the refunded payment is short only by what was used or is still held');

-- Two payments, one refunded: the other one's credits stay.
select pg_temp.topup(8, 3), pg_temp.topup(8, 4), pg_temp.job(8, 4, 8000);
select pg_temp.give(8, -7000);
select pg_temp.refund(3);
select public.credit_refund(pg_temp.u(8), 'job', 'e4074000-0000-4000-8000-000000000004', 'Refund: job failed');
select pg_temp.commits();
select is(pg_temp.balance(8), 3000, 'paid 20, used 7, refunded 10: 3 are left');

-- No refund, nothing taken.
select pg_temp.topup(9, 5);
select public.credit_refund(pg_temp.u(9), 'job', pg_temp.job(9, 5, 5000), 'Refund: job failed');
select pg_temp.commits();
select is(pg_temp.balance(9), 10000, 'work that fails without a refund gives everything back');

select * from finish();
rollback;
