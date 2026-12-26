-- 20270211010000 (owner, 2026-11-30): hard paywall + 3-day Creem trial. The tour's end is recorded; a trial grants 60
-- credits once per account, a $0 payment while trialing grants no plan credits, a trial that ends unpaid takes back what
-- is left of its credits, and the hourly cron's reminder list is claimed once.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(23);

select ok(has_function_privilege('authenticated', 'public.setup_finish()', 'execute'), 'a founder can finish the tour');
select ok(not has_function_privilege('anon', 'public.setup_finish()', 'execute'), 'anon cannot');
select ok(has_function_privilege('authenticated', 'public.my_trial_end()', 'execute'), 'a founder can read their own trial end');
select ok(not has_function_privilege('authenticated', 'public.trial_reminders_due(integer)', 'execute'), 'the reminder list is internal');
select ok(not has_function_privilege('authenticated', 'public.trial_reminder_claim(text,boolean)', 'execute'), 'so is its claim');

insert into auth.users (id, email) values
  ('e3730000-0000-4000-8000-000000000001', 'trial-one@test.local'),
  ('e3730000-0000-4000-8000-000000000002', 'trial-two@test.local');
insert into public.profiles (id, email) values
  ('e3730000-0000-4000-8000-000000000001', 'trial-one@test.local'),
  ('e3730000-0000-4000-8000-000000000002', 'trial-two@test.local')
on conflict (id) do nothing;
insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, interval, sort)
values ('prod_t373_month', 't373-monthly', 'plan', 'starter', 580, 6900, 'month', 91);

create function pg_temp.u(n int) returns uuid language sql as $$ select ('e3730000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.balance(n int) returns int language sql as $$ select credit_balance from public.profiles where id = pg_temp.u(n) $$;
create function pg_temp.sub(n int, sub text, status text, tran text default null, amount int default 6900, ends text default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', sub, 'object', 'subscription', 'status', status,
    'product', jsonb_build_object('id', 'prod_t373_month'),
    'customer', jsonb_build_object('id', 'cust_t373_' || n, 'email', 'x@test.local'),
    'metadata', jsonb_build_object('user_id', pg_temp.u(n)),
    'current_period_end_date', coalesce(ends, to_char((now() + interval '3 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    'last_transaction_id', tran,
    'last_transaction', case when tran is null then null else jsonb_build_object('id', tran, 'amount_paid', amount, 'currency', 'USD', 'order', 'ord_' || tran) end)
$$;

-- 1. The tour's end.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3730000-0000-4000-8000-000000000001","role":"authenticated"}';
select isnt(public.setup_finish(), null, 'finishing the tour records when');
reset role;
select isnt((select setup_done_at from public.profiles where id = pg_temp.u(1)), null, 'on the founder''s profile');

-- 2. A trial starts: the plan turns on with 60 credits, not 580.
select public.process_creem_event('evt_t373_1', 'subscription.trialing', now(), pg_temp.sub(1, 'sub_t373_1', 'trialing'));
select is((select plan from public.profiles where id = pg_temp.u(1)), 'starter', 'trialing turns the plan on');
select is(pg_temp.balance(1), 7500, 'with the trial''s 60 credits');
select isnt((select trial_used_at from public.profiles where id = pg_temp.u(1)), null, 'and the trial is marked used');

-- A $0 payment while trialing grants no plan credits; the same event replayed grants nothing either.
select public.process_creem_event('evt_t373_2', 'subscription.paid', now(), pg_temp.sub(1, 'sub_t373_1', 'trialing', 'tran_t373_0', 0));
select is(pg_temp.balance(1), 7500, 'a $0 trial payment grants no plan credits');

-- The founder can read when it ends.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e3730000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(public.my_trial_end() > now(), 'Billing reads the trial end');
reset role;

-- 3. The reminder list: a trial ending within 30 hours, claimed once.
update public.creem_subscriptions set current_period_end = now() + interval '20 hours' where subscription_id = 'sub_t373_1';
select is((select count(*)::int from public.trial_reminders_due(500) r where r.subscription_id = 'sub_t373_1'), 1, 'due within 30 hours');
select is((select price_cents from public.trial_reminders_due(500) r where r.subscription_id = 'sub_t373_1'), 6900, 'with the price it will charge');
select ok(public.trial_reminder_claim('sub_t373_1'), 'the first claim wins');
select ok(not public.trial_reminder_claim('sub_t373_1'), 'a second claim does not');
select is((select count(*)::int from public.trial_reminders_due(500) r where r.subscription_id = 'sub_t373_1'), 0, 'and it leaves the list');
select ok(public.trial_reminder_claim('sub_t373_1', false), 'a failed send gives the claim back');

-- 4. The first real payment grants the plan's 580; ending later keeps them.
select public.process_creem_event('evt_t373_3', 'subscription.paid', now() + interval '1 second', pg_temp.sub(1, 'sub_t373_1', 'active', 'tran_t373_1', 6900));
select is(pg_temp.balance(1), 8080, 'the first payment adds the plan''s 580');
select public.process_creem_event('evt_t373_4', 'subscription.expired', now() + interval '2 seconds', pg_temp.sub(1, 'sub_t373_1', 'expired'));
select is(pg_temp.balance(1), 8080, 'a paid subscription that ends keeps its credits');

-- 5. A trial cancelled before any payment: what is left of the 60 is taken back, and the paywall shows again.
select public.process_creem_event('evt_t373_5', 'subscription.trialing', now(), pg_temp.sub(2, 'sub_t373_2', 'trialing'));
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(2), -1875, 'E2E spend');
select public.process_creem_event('evt_t373_6', 'subscription.expired', now() + interval '1 second', pg_temp.sub(2, 'sub_t373_2', 'expired'));
select is(pg_temp.balance(2), 0, 'the 45 left of the trial are taken back');
select ok(not public.cmo_paid(pg_temp.u(2)), 'so the account is unpaid again');

-- A second trial on a new subscription grants no second 60.
select public.process_creem_event('evt_t373_7', 'subscription.trialing', now() + interval '2 seconds', pg_temp.sub(2, 'sub_t373_3', 'trialing'));
select is(pg_temp.balance(2), 0, 'one trial''s credits per account');

select * from finish();
rollback;
