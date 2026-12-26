-- 20270227040000: automatic top-ups never charge after a refund, a stop or a deletion, someone else's card, twice, or past the month.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4040000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true); end $$;
insert into auth.users (id, email) select pg_temp.u(n), 'safe-' || n || '@test.local' from generate_series(1, 12) n;
update public.billing_catalog set on_sale = false where kind = 'pack';
select public.billing_catalog_put_topup('prod_404twenty', 20);
update public.billing_catalog set saves_card_since = now() - interval '90 days' where slug = 'topup-20';

create function pg_temp.pay(p_n int, p_id text, p_email text default null, p_customer text default null) returns jsonb language sql as $$
  select public.process_creem_event('evt_404_' || p_id, 'checkout.completed', now(), jsonb_build_object(
    'customer', jsonb_build_object('id', coalesce(p_customer, 'cus_404_' || p_n), 'email', coalesce(p_email, 'Safe-' || p_n || '@test.local')),
    'product', jsonb_build_object('id', 'prod_404twenty'), 'metadata', jsonb_build_object('user_id', pg_temp.u(p_n)),
    'order', jsonb_build_object('id', 'ord_404_' || p_id, 'transaction', 'tran_404_' || p_id, 'amount_paid', 2000, 'currency', 'USD'))) $$;
create function pg_temp.spend(p_n int, p_units int) returns void language sql as $$
  insert into public.credit_ledger (user_id, delta, reason, ref_kind, ref_id) values (pg_temp.u(p_n), -p_units, 'Post', 'cmo_run', gen_random_uuid()) $$;
create function pg_temp.turn_on(p_n int, p_cap int default 100) returns void language plpgsql as $$
begin perform pg_temp.be(p_n); perform public.set_auto_topup(true, 20, 5, p_cap); end $$;
create function pg_temp.claim(p_n int) returns uuid language sql as $$ select id from public.auto_topups_claim(200) where user_id = pg_temp.u(p_n) $$;
create function pg_temp.auto(p_n int) returns text language sql as $$ select row(enabled, stopped)::text from public.auto_topups where user_id = pg_temp.u(p_n) $$;
/** On, and under the line: the next run would charge. */
create function pg_temp.due(p_n int, p_cap int default 100) returns void language plpgsql as $$
begin perform pg_temp.pay(p_n, 'first' || p_n); perform pg_temp.turn_on(p_n, p_cap); perform pg_temp.spend(p_n, 16000); end $$;

-- 1. A refund, a dispute -----------------------------------------------------------------------------------------------
select pg_temp.due(1);
create temp table held as select pg_temp.claim(1) as id;
select isnt((select id from held), null, 'under the line: a charge is due');
select public.process_creem_event('evt_404_r1', 'refund.created', now(),
  '{"id": "re_1", "refund_amount": 500, "transaction": {"id": "tran_404_first1"}}');
select is(pg_temp.auto(1), '(f,refunded)', 'a partial refund turns them off');
select is(public.auto_topup_begin((select id from held)), false, 'and the charge in the run''s hands is not sent');
select is(pg_temp.claim(1), null, 'nor is another one made');
select pg_temp.due(2);
select public.process_creem_event('evt_404_d2', 'dispute.created', now(), '{"id": "di_1", "transaction": {"id": "tran_404_first2"}}');
select is(pg_temp.auto(2), '(f,refunded)', 'a dispute turns them off');
select is(pg_temp.claim(2), null, 'and nothing is charged');
select is(public.saved_card_customer(pg_temp.u(2)), null, 'a payment taken back saves no card');
select throws_ok($$ select pg_temp.turn_on(2) $$, null, null, 'so they cannot be turned on again without a new payment');

-- 2. An account being deleted --------------------------------------------------------------------------------------------
select pg_temp.due(3);
create temp table held3 as select pg_temp.claim(3) as id;
select pg_temp.be(3);
select public.account_delete('safe-3@test.local');
select is(pg_temp.auto(3), '(f,)', 'deleting the account turns them off');
select is(public.auto_topup_begin((select id from held3)), false, 'the open charge is not sent');
update public.auto_topups set enabled = true where user_id = pg_temp.u(3);
select is(pg_temp.claim(3), null, 'and an open deletion alone is enough');

-- 3. Someone else's card --------------------------------------------------------------------------------------------------
select pg_temp.pay(4, 'other4', 'friend@test.local', 'cus_404_friend');
select is((select credit_balance from public.profiles where id = pg_temp.u(4)), 20000, 'someone else may pay: the credits arrive');
select is(public.saved_card_customer(pg_temp.u(4)), null, 'their card is never charged');
select throws_ok($$ select pg_temp.turn_on(4) $$, 'P0001', null, 'so it asks for a payment of the founder''s own');
select pg_temp.pay(4, 'own4');
select pg_temp.pay(4, 'again4', 'friend@test.local', 'cus_404_friend');
select is(public.saved_card_customer(pg_temp.u(4)), 'cus_404_4', 'after one, only the founder''s own card counts');

-- 4. Creem says stop ------------------------------------------------------------------------------------------------------
select pg_temp.due(5);
select public.auto_topup_revoked('cus_404_5', now() - interval '1 day');
select is(pg_temp.auto(5), '(t,)', 'a stop older than the last payment changes nothing');
select public.auto_topup_revoked('cus_404_5', now() + interval '1 second');
select is(pg_temp.auto(5), '(f,consent_revoked)', 'a newer one turns them off');
select throws_ok($$ select pg_temp.turn_on(5) $$, 'P0001', null, 'and they stay off until a new payment by card');

-- 5 and 6. Never twice ------------------------------------------------------------------------------------------------------
select pg_temp.due(6);
create temp table held6 as select pg_temp.claim(6) as id;
select is(public.auto_topup_begin((select id from held6)), true, 'still under the line: it may be sent');
select is(public.auto_topup_begin((select id from held6)), true, 'and asked about again with the same key');
select pg_temp.be(6);
select public.set_auto_topup(false, null, null, null);
select is(public.auto_topup_begin((select id from held6)), false, 'not after the founder turned them off');
select pg_temp.turn_on(6);
select is(pg_temp.claim(6), null, 'off and on again makes no second charge the same day: the first may have gone through');
select is(public.auto_topup_month(pg_temp.u(6)), 2000, 'and it counts in the month');
select public.auto_topup_settle((select id from held6), 'charged', 'ch_6', 'ord_404_auto6');
select is((select state from public.auto_topup_charges where id = (select id from held6)), 'charged', 'a late answer is written down');
update public.auto_topup_charges set created_at = now() - interval '3 days', settled_at = now() - interval '2 days' where user_id = pg_temp.u(6);
update public.creem_transactions set paid_at = now() - interval '10 days' where user_id = pg_temp.u(6);
select is(pg_temp.claim(6), null, 'nothing new while the credits of the last charge have not arrived');
select pg_temp.pay(6, 'auto6');
select pg_temp.spend(6, 20000);
select isnt(pg_temp.claim(6), null, 'once they have, the next one may be made');

select pg_temp.due(7);
create temp table held7 as select pg_temp.claim(7) as id;
select pg_temp.pay(7, 'byhand7');
select is(public.auto_topup_begin((select id from held7)), false, 'topped up by hand in between: not sent');
select pg_temp.spend(7, 20000);
select isnt(pg_temp.claim(7), null, 'one that was never sent does not use up the day');

select pg_temp.due(8);
create temp table held8 as select pg_temp.claim(8) as id;
select public.auto_topup_begin((select id from held8));
update public.auto_topup_charges set created_at = now() - interval '21 hours', sent_at = now() - interval '21 hours' where id = (select id from held8);
select is(pg_temp.claim(8), null, 'undecided for most of a day: dropped, and not replaced yet');
select is((select state from public.auto_topup_charges where id = (select id from held8)), 'cancelled', 'its key is never used again');
select is(pg_temp.auto(8), '(t,)', 'and they stay on');

select pg_temp.due(9);
create temp table held9 as select pg_temp.claim(9) as id;
select public.auto_topup_settle((select id from held9), 'pending', 'ch_9');
update public.auto_topup_charges set created_at = now() - interval '3 days' where id = (select id from held9);
select public.auto_topup_settle((select id from held9), 'charged', 'ch_9', 'ord_404_auto9');
select is(pg_temp.claim(9), null, 'a slow charge: the day starts when Creem took it');

-- 7. The month -------------------------------------------------------------------------------------------------------------
select is(public.auto_topup_month(pg_temp.u(9)), 2000, 'the month is the one Creem took it in');
select pg_temp.due(10, 100);
create temp table held10 as select pg_temp.claim(10) as id;
insert into public.auto_topup_charges (user_id, customer_id, product_id, cents, state, created_at, settled_at)
  select pg_temp.u(10), 'cus_404_10', 'prod_404twenty', 9000, 'charged', now() - interval '40 days', date_trunc('month', now() at time zone 'utc') at time zone 'utc';
select is(public.auto_topup_begin((select id from held10)), false, 'past the month''s limit: not sent, however it was made');

-- Who may call them ----------------------------------------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$ select public.auto_topup_begin(gen_random_uuid()) $$, '42501', null, 'a user cannot start a charge');
select throws_ok($$ select public.auto_topup_stop(gen_random_uuid(), 'x') $$, '42501', null, 'nor stop somebody else''s');
reset role;

select * from finish();
rollback;
