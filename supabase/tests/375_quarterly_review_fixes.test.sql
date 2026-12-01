-- 20270213010000 (review of #313): a switch from Monthly to a prepaid plan tops the month up instead of granting it
-- twice; listing a prepaid plan leaves exactly one on sale, a re-listed row gets its slug back; the listing functions
-- take the price as a required argument.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(19);

-- 1. Listing.
select is((select array_agg(pronargdefaults order by proname) from pg_proc
  where proname in ('billing_catalog_put_quarterly', 'billing_catalog_put_annual') and pronamespace = 'public'::regnamespace),
  array[0, 0]::smallint[], 'the price has no default');
select ok(not has_function_privilege('authenticated', 'public.billing_catalog_put_quarterly(text,integer)', 'execute'),
  'founders cannot list a 3-month product');
select ok(not has_function_privilege('authenticated', 'public.billing_catalog_put_annual(text,integer)', 'execute'),
  'nor an annual one');

update public.billing_catalog set on_sale = false where on_sale;
insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, interval, sort)
values ('prod_t375month', 't375-monthly', 'plan', 'starter', 580, 6900, 'month', 10);

select public.billing_catalog_put_quarterly('prod_t375qa', 14700);
select public.billing_catalog_put_quarterly('prod_t375qb', 14700);
select is((select row(slug, on_sale)::text from public.billing_catalog where creem_product_id = 'prod_t375qa'),
  row('quarterly-prod_t375qa', false)::text, 'a new 3-month product retires the old one');
select is((public.billing_catalog_put_quarterly('prod_t375qa', 14700)).slug, 'quarterly', 'the old one listed again gets its slug back');
select is((select row(slug, on_sale)::text from public.billing_catalog where creem_product_id = 'prod_t375qb'),
  row('quarterly-prod_t375qb', false)::text, 'and the other one stops being sold');
select is((select count(*)::int from public.billing_catalog where kind = 'plan' and interval <> 'month' and on_sale), 1,
  'one prepaid plan on sale');

select is((public.billing_catalog_put_annual('prod_t375year', 69000)).slug, 'annual', 'the year listed');
select is((select count(*)::int from public.billing_catalog where kind = 'plan' and interval = 'quarter' and on_sale), 0,
  'listing the year retires the 3 months');
select is((select count(*)::int from public.billing_catalog where kind = 'plan' and interval <> 'month' and on_sale), 1,
  'still one prepaid plan on sale');
select is((public.billing_catalog_put_quarterly('prod_t375qa', 14700)).on_sale, true, 'the 3 months back on sale');
select is((select on_sale from public.billing_catalog where creem_product_id = 'prod_t375year'), false, 'the year off again');

-- 2. The switch.
insert into auth.users (id, email) values
  ('e3750000-0000-4000-8000-000000000001', 'sw-one@test.local'),
  ('e3750000-0000-4000-8000-000000000002', 'sw-two@test.local'),
  ('e3750000-0000-4000-8000-000000000003', 'sw-three@test.local');
insert into public.profiles (id, email) values
  ('e3750000-0000-4000-8000-000000000001', 'sw-one@test.local'),
  ('e3750000-0000-4000-8000-000000000002', 'sw-two@test.local'),
  ('e3750000-0000-4000-8000-000000000003', 'sw-three@test.local')
on conflict (id) do nothing;

create function pg_temp.u(n int) returns uuid language sql as $$ select ('e3750000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.paid(n int, product text, tran text, amount int) returns jsonb language sql as $$
  select jsonb_build_object('id', 'sub_t375_' || n, 'object', 'subscription', 'status', 'active',
    'product', jsonb_build_object('id', product),
    'customer', jsonb_build_object('id', 'cust_t375_' || n, 'email', 'x@test.local'),
    'metadata', jsonb_build_object('user_id', pg_temp.u(n)),
    'last_transaction_id', tran,
    'last_transaction', jsonb_build_object('id', tran, 'amount_paid', amount, 'currency', 'USD', 'order', 'ord_' || tran))
$$;
create function pg_temp.credits(r jsonb) returns int language sql as $$ select (r->>'credits')::int $$;

-- One: paid Monthly ten days ago, switches now.
select is(pg_temp.credits(public.process_creem_event('evt_t375_1a', 'subscription.paid', now() - interval '10 days',
  pg_temp.paid(1, 'prod_t375month', 'tran_t375_1a', 6900))), 580, 'the monthly payment grants the month');
select is(pg_temp.credits(public.process_creem_event('evt_t375_1b', 'subscription.paid', now(),
  pg_temp.paid(1, 'prod_t375qa', 'tran_t375_1b', 3900))), 0, 'the prorated switch grants nothing more this month');
select is((select row(interval, current_transaction_id, grants_in_period)::text from public.creem_subscriptions where subscription_id = 'sub_t375_1'),
  row('quarter', 'tran_t375_1b', 1)::text, 'the switch still starts the 3 months');
select is(pg_temp.credits(public.process_creem_event('evt_t375_1c', 'subscription.paid', now() + interval '1 second',
  pg_temp.paid(1, 'prod_t375qa', 'tran_t375_1b', 3900))), 0, 'the same payment again changes nothing');
select is((select coalesce(sum(delta), 0)::int from public.credit_ledger where user_id = pg_temp.u(1) and reason = 'Plan payment'), 580,
  'one month of credits in all');

-- Two: a 3-month plan bought outright.
select is(pg_temp.credits(public.process_creem_event('evt_t375_2', 'subscription.paid', now(),
  pg_temp.paid(2, 'prod_t375qa', 'tran_t375_2', 14700))), 580, 'a 3-month checkout grants the month');

-- Three: the monthly payment is more than a month old, so the switch pays for a new month.
select public.process_creem_event('evt_t375_3a', 'subscription.paid', now() - interval '40 days',
  pg_temp.paid(3, 'prod_t375month', 'tran_t375_3a', 6900));
select is(pg_temp.credits(public.process_creem_event('evt_t375_3b', 'subscription.paid', now(),
  pg_temp.paid(3, 'prod_t375qa', 'tran_t375_3b', 14700))), 580, 'a switch after the month ran out grants the month');

select * from finish();
rollback;
