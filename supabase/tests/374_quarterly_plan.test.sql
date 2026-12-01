-- 20270212010000 (owner, 2026-12-01): the 3-month plan. Listing it takes the year off sale; a paid quarter grants the
-- monthly credits three times, a month apart, never a fourth; its usage resets a month after the payment; the switch
-- from a monthly plan goes to it.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(14);

select ok(not has_function_privilege('authenticated', 'public.billing_catalog_put_quarterly(text,integer)', 'execute'),
  'founders cannot list products');

-- A clean catalogue: only this test's plans on sale.
update public.billing_catalog set on_sale = false where on_sale;
insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, interval, sort) values
  ('prod_t374_month', 't374-monthly', 'plan', 'starter', 580, 6900, 'month', 10),
  ('prod_t374_year', 't374-annual', 'plan', 'creator', 580, 69000, 'year', 20);

select throws_ok($$ select public.billing_catalog_put_quarterly('nope', 14700) $$, '22023', null, 'a Creem product id only');
select is((public.billing_catalog_put_quarterly('prod_t374quarter', 14700)).slug, 'quarterly', 'listed as quarterly');
select is((select row(plan_id, credits, price_cents, interval, on_sale)::text from public.billing_catalog where creem_product_id = 'prod_t374quarter'),
  row('creator', 580, 14700, 'quarter', true)::text, 'the monthly credits, $147, every quarter, on sale');
select is((select on_sale from public.billing_catalog where creem_product_id = 'prod_t374_year'), false, 'the year is no longer sold');
select is((select slug from public.billing_catalog where on_sale and kind = 'plan' order by sort limit 1), 'quarterly', 'first in every offer');
select is((public.billing_catalog_put_quarterly('prod_t374quarter', 14700)).slug, 'quarterly', 'a rerun is a no-op');
select throws_ok($$ select public.billing_catalog_put_quarterly('prod_t374quarter', 9900) $$, '22023', null, 'a new price needs a new product');

-- A paid quarter.
insert into auth.users (id, email) values
  ('e3740000-0000-4000-8000-000000000001', 'q-one@test.local'),
  ('e3740000-0000-4000-8000-000000000002', 'q-two@test.local');
insert into public.creem_subscriptions
  (subscription_id, customer_id, user_id, product_id, plan, interval, status, current_period_end, provider_event_at,
   status_priority, event_id, grant_anchor, grants_in_period) values
  ('sub_t374_q', 'cus_t374_q', 'e3740000-0000-4000-8000-000000000001', 'prod_t374quarter', 'creator', 'quarter', 'active',
   '2027-04-01 10:00Z', now(), 0, 'evt_t374_q', '2027-01-01 10:00Z', 1);
insert into public.creem_transactions (transaction_id, customer_id, user_id, product_id, subscription_id, amount, paid_at, granted_credits)
values ('tran_t374_q', 'cus_t374_q', 'e3740000-0000-4000-8000-000000000001', 'prod_t374quarter', 'sub_t374_q', 14700, '2027-01-01 10:00Z', 580);
update public.creem_subscriptions set current_transaction_id = 'tran_t374_q' where subscription_id = 'sub_t374_q';

select is(public.grant_annual_credits('2027-01-20 10:00Z'), 0, 'nothing due inside the first month');
select is(public.grant_annual_credits('2027-02-02 10:00Z'), 580, 'month two');
select is(public.grant_annual_credits('2027-02-02 10:00Z'), 0, 'a rerun is a no-op');
select is(public.grant_annual_credits('2030-01-01 10:00Z'), 580, 'a quarter holds three grants at most');
select is((select reason from public.credit_ledger where external_id = 'creem:sub_t374_q:2027-02'), '3-month plan monthly credits',
  'named for the plan');

-- The switch from a monthly plan.
insert into public.creem_subscriptions
  (subscription_id, customer_id, user_id, product_id, plan, interval, status, current_period_end, provider_event_at,
   status_priority, event_id) values
  ('sub_t374_m', 'cus_t374_m', 'e3740000-0000-4000-8000-000000000002', 'prod_t374_month', 'starter', 'month', 'active',
   now() + interval '10 days', now(), 0, 'evt_t374_m');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3740000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select product_id from public.billing_switch_target('quarterly')), 'prod_t374quarter', 'a monthly founder can switch to the quarter');
reset role;

select * from finish();
rollback;
