-- 20270227030000: automatic top-ups from the card Creem keeps, the payments on Billing, and a word before credits run out.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4020000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true); end $$;
grant execute on all functions in schema pg_temp to authenticated;
insert into auth.users (id, email) select pg_temp.u(n), 'auto-' || n || '@test.local' from generate_series(1, 5) n;
-- The other amounts on sale here would make "available" depend on the machine.
update public.billing_catalog set on_sale = false where kind = 'pack';
select public.billing_catalog_put_topup('prod_402twenty', 20);

create function pg_temp.pay(p_n int, p_id text) returns jsonb language sql as $$
  select public.process_creem_event('evt_402_' || p_id, 'checkout.completed', now(), jsonb_build_object(
    'customer', jsonb_build_object('id', 'cus_402_' || p_n, 'email', 'auto-' || p_n || '@test.local'), 'product', jsonb_build_object('id', 'prod_402twenty'),
    'metadata', jsonb_build_object('user_id', pg_temp.u(p_n)),
    'order', jsonb_build_object('id', 'ord_402_' || p_id, 'transaction', 'tran_402_' || p_id, 'amount_paid', 2000, 'currency', 'USD'))) $$;
create function pg_temp.spend(p_n int, p_units int) returns void language sql as $$
  insert into public.credit_ledger (user_id, delta, reason, ref_kind, ref_id) values (pg_temp.u(p_n), -p_units, 'Post', 'cmo_run', gen_random_uuid()) $$;

-- Off until Creem allows it -------------------------------------------------------------------------------------------
select pg_temp.pay(1, 'a');
select pg_temp.be(1);
set local role authenticated;
select is(public.my_payments()#>>'{auto,available}', 'false', 'not offered while no product saves a card');
select throws_ok($$ select public.set_auto_topup(true, 20, 5, 60) $$, '22023', null, 'and cannot be turned on');
select is(jsonb_array_length(public.my_payments()->'payments'), 1, 'the payment is on Billing');
select is(public.my_payments()#>>'{payments,0,cents}', '2000', 'with what was paid');
reset role;

update public.billing_catalog set saves_card_since = now() + interval '1 hour' where slug = 'topup-20';
select is(public.saved_card_customer(pg_temp.u(1)), null, 'a payment from before did not save a card');
set local role authenticated;
select throws_ok($$ select public.set_auto_topup(true, 20, 5, 60) $$, 'P0001', 'Add credits once by card first, with the email of this account. That payment saves the card.', 'so it asks for one payment');
reset role;
update public.billing_catalog set saves_card_since = now() - interval '1 hour' where slug = 'topup-20';
select is(public.saved_card_customer(pg_temp.u(1)), 'cus_402_1', 'a payment since then did');

-- What the founder may choose -----------------------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$ select public.set_auto_topup(true, 50, 5, 60) $$, '22023', null, 'an amount not on sale is refused');
select throws_ok($$ select public.set_auto_topup(true, 20, 0, 60) $$, '22023', null, 'the line is at least $1');
select throws_ok($$ select public.set_auto_topup(true, 20, 5, 10) $$, '22023', null, 'the month covers one top-up');
select lives_ok($$ select public.set_auto_topup(true, 20, 5, 40) $$, 'on, with a yes to three numbers');
select is(public.my_payments()#>>'{auto,enabled}', 'true', 'Billing shows it');
select throws_ok($$ select * from public.auto_topups $$, '42501', null, 'the table is not readable');
select throws_ok($$ select public.auto_topups_claim() $$, '42501', null, 'nor can a user claim a charge');
reset role;
select pg_temp.be(2);
set local role authenticated;
select throws_ok($$ select public.set_auto_topup(true, 20, 5, 40) $$, 'P0402', null, 'an account that never paid cannot');
select is(jsonb_array_length(public.my_payments()->'payments'), 0, 'and sees nobody else''s payments');
reset role;

-- Charging ------------------------------------------------------------------------------------------------------------
select is_empty($$ select 1 from public.auto_topups_claim() where user_id = pg_temp.u(1) $$, 'above the line, nothing is charged');
select pg_temp.spend(1, 16000);
create temp table first_claim as select * from public.auto_topups_claim() where user_id = pg_temp.u(1);
select is((select row(customer_id, product_id, cents)::text from first_claim), '(cus_402_1,prod_402twenty,2000)', 'below it, one charge');
select is((select id from public.auto_topups_claim() where user_id = pg_temp.u(1)), (select id from first_claim), 'a second run gets the same charge, not a new one');
select public.auto_topup_settle((select id from first_claim), 'pending', 'ch_1');
select is((select charge_id from public.auto_topups_claim() where user_id = pg_temp.u(1)), 'ch_1', 'one Creem is still deciding is asked about again');
select public.auto_topup_settle((select id from first_claim), 'charged', 'ch_1', 'ord_402_b');
select is((select credit_balance from public.profiles where id = pg_temp.u(1)), 4000, 'the answer alone adds no credits');
select pg_temp.pay(1, 'b');
select is((select credit_balance from public.profiles where id = pg_temp.u(1)), 24000, 'the payment''s own event does');
select pg_temp.be(1);
select ok(public.my_payments()->'payments' @> '[{"id": "tran_402_b", "auto": true}, {"id": "tran_402_a", "auto": false}]', 'Billing says which one was automatic');
select pg_temp.spend(1, 21000);
select is_empty($$ select 1 from public.auto_topups_claim() where user_id = pg_temp.u(1) $$, 'one a day at most');
update public.auto_topup_charges set created_at = now() - interval '2 days', settled_at = now() - interval '2 days' where user_id = pg_temp.u(1);
update public.auto_topups set monthly_cap = 20 where user_id = pg_temp.u(1);
insert into public.auto_topup_charges (user_id, customer_id, product_id, cents, state, created_at)
  values (pg_temp.u(1), 'cus_402_1', 'prod_402twenty', 2000, 'charged', date_trunc('month', now() at time zone 'utc') at time zone 'utc');
update public.auto_topup_charges set created_at = now() - interval '40 days', settled_at = now() - interval '40 days' where charge_id = 'ch_1';
select is(public.auto_topup_month(pg_temp.u(1)), 2000, 'the month counts what it charged');
select is((select count(*)::int from public.auto_topups_claim() where user_id = pg_temp.u(1)), 0, 'never past the month''s cap');

-- A refused card --------------------------------------------------------------------------------------------------------
update public.auto_topup_charges set created_at = now() - interval '40 days', settled_at = now() - interval '40 days' where user_id = pg_temp.u(1);
create temp table second_claim as select * from public.auto_topups_claim() where user_id = pg_temp.u(1);
select public.auto_topup_settle((select id from second_claim), 'failed', 'ch_2', null, 'card_declined');
select is((select row(enabled, stopped)::text from public.auto_topups where user_id = pg_temp.u(1)), '(f,card_declined)', 'a refused card turns it off');
select public.auto_topup_settle((select id from second_claim), 'charged', 'ch_2');
select is((select state from public.auto_topup_charges where id = (select id from second_claim)), 'failed', 'a settled charge stays settled');
select is((select count(*)::int from public.auto_topup_news_claim(200) where user_id = pg_temp.u(1) and state = 'failed'), 1, 'the founder is told');
select is((select count(*)::int from public.auto_topup_news_claim(200) where user_id = pg_temp.u(1)), 0, 'once');
set local role authenticated;
select lives_ok($$ select public.set_auto_topup(true, 20, 5, 40) $$, 'and may turn it on again');
reset role;
insert into public.auto_topup_charges (user_id, customer_id, product_id, cents, charge_id) values
  (pg_temp.u(1), 'cus_402_1', 'prod_402twenty', 2000, null);
set local role authenticated;
select public.set_auto_topup(false, null, null, null);
reset role;
select is_empty($$ select 1 from public.auto_topups_claim() where user_id = pg_temp.u(1) $$, 'a charge not sent yet is dropped when the founder turns it off');
set local role authenticated;
select public.set_auto_topup(true, 20, 5, 40);
reset role;
select public.auto_topup_revoked('cus_402_other');
select is((select enabled from public.auto_topups where user_id = pg_temp.u(1)), true, 'another customer''s stop changes nothing');
select public.auto_topup_revoked('cus_402_1');
select is((select row(enabled, stopped)::text from public.auto_topups where user_id = pg_temp.u(1)), '(f,consent_revoked)', 'asking Creem to stop turns it off');

-- Low and out -----------------------------------------------------------------------------------------------------------
select pg_temp.pay(3, 'c');
select is_empty($$ select 1 from public.credit_notices_claim(200) where user_id = pg_temp.u(3) $$, 'plenty left: no email');
select pg_temp.spend(3, 15000);
select is((select kind || ' ' || spendable from public.credit_notices_claim(200) where user_id = pg_temp.u(3)), 'low 5000', 'under three days: told');
select is_empty($$ select 1 from public.credit_notices_claim(200) where user_id = pg_temp.u(3) $$, 'once');
select public.credit_notice_release(pg_temp.u(3), 'low');
select is((select kind from public.credit_notices_claim(200) where user_id = pg_temp.u(3)), 'low', 'a failed email is due again');
select pg_temp.spend(3, 4900);
select is((select kind from public.credit_notices_claim(200) where user_id = pg_temp.u(3)), 'out', 'out: told once more');
select is_empty($$ select 1 from public.credit_notices_claim(200) where user_id = pg_temp.u(3) $$, 'and then quiet');
update public.credit_notices set low_at = now() - interval '2 hours', out_at = now() - interval '2 hours' where user_id = pg_temp.u(3);
select pg_temp.pay(3, 'd');
select pg_temp.spend(3, 18000);
select is((select kind from public.credit_notices_claim(200) where user_id = pg_temp.u(3)), 'low', 'a new top-up starts again');
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(4), 100, 'Gift');
select pg_temp.spend(4, 90);
select is_empty($$ select 1 from public.credit_notices_claim(200) where user_id = pg_temp.u(4) $$, 'an account that never bought credits is not written to');

select * from finish();
rollback;
