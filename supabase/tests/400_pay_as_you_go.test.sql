-- 20270226010000: pay as you go. 1 credit is $1 and 1000 units; a top-up opens the account for good; three days of each
-- connected account are kept aside; accounts are charged by the day; a link on X is charged when its post goes out.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select no_plan();

create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e4000000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true); end $$;
create function pg_temp.balance(n int) returns int language sql as $$ select credit_balance from public.profiles where id = pg_temp.u(n) $$;
create function pg_temp.plan(n int) returns text language sql as $$ select plan from public.profiles where id = pg_temp.u(n) $$;
grant execute on all functions in schema pg_temp to authenticated;
insert into auth.users (id, email, created_at) select pg_temp.u(n), 'payg-' || n || '@test.local',
  case when n = 5 then now() - interval '30 days' else now() end from generate_series(1, 7) n;

-- Conversion ----------------------------------------------------------------------------------------------------------
select is(public.credits_to_units(), false, 'amounts are converted once: a second run changes nothing');
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(6), 580, 'Plan payment');
insert into public.cmo_runs (user_id, kind, status, credits) values (pg_temp.u(6), 'post_draft', 'done', 1);
insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, "interval", sort)
  values ('prod_400old', 'test-400-old', 'plan', 'starter', 580, 6900, 'month', 940);
create temp table kept as select * from public.work_prices;
delete from public.work_prices;
select is(public.credits_to_units(), true, 'an old database is converted');
select is(pg_temp.balance(6), 72500, 'an old credit is 125 units');
select is((select sum(delta)::int from public.credit_ledger where user_id = pg_temp.u(6)), 72500, 'and the ledger still adds up to the balance');
select is((select credits from public.cmo_runs where user_id = pg_temp.u(6)), 125, 'what a run cost is converted, so a refund gives back the same');
select is((select row(credits, on_sale)::text from public.billing_catalog where creem_product_id = 'prod_400old'), '(72500,f)', 'the old plan is no longer sold');
select results_eq('select kind, price from public.work_prices order by kind', 'select kind, price from kept order by kind', 'the price list is filled');
select throws_ok($$ update public.credit_ledger set delta = 1 where user_id = pg_temp.u(6) $$, '55000', null, 'the ledger is closed again');

-- Prices --------------------------------------------------------------------------------------------------------------
select is(array[public.cmo_job_price('post_draft'), public.cmo_job_price('plan_week'), public.cmo_job_price('competitor_research')],
  array[209, 197, 113], 'the measured prices');
select is(public.agent_credits(83600), 209, 'a price is the cost at a 60% margin: $0.0836 sells at 0.209');
select is(public.agent_credits(1), 1, 'rounded up to a thousandth');
select throws_ok($$ select public.cmo_job_price('nobody_priced_this') $$, '22023', null, 'work nobody priced does not run for free');
select is_empty($$ select k from unnest(array['onboard', 'plan_week', 'post_draft', 'sales_scan', 'competitor_research', 'pull_metrics',
  'summarize_memory', 'review_week', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research',
  'distill_ratings', 'repurpose_post', 'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft', 'reddit_scan',
  'refresh_ingredients', 'outreach_zones', 'outreach_draft', 'outreach_reply']) k where k not in (select kind from public.work_prices) $$, 'every kind of run has a price');
set local role anon;
select is_empty($$ select 1 from public.work_prices where label is null $$, 'the public list shows only work with a name');
select isnt_empty($$ select 1 from public.work_prices where kind = 'post_draft' $$, 'and shows a post');
reset role;

-- A top-up -------------------------------------------------------------------------------------------------------------
select throws_ok($$ select public.billing_catalog_put_topup('nope', 10) $$, '22023', null, 'a top-up needs a Creem product');
select public.billing_catalog_put_topup('prod_400aaaa', 10);
select public.billing_catalog_put_topup('prod_400bbbb', 10);
select is((select row(credits, price_cents, on_sale)::text from public.billing_catalog where slug = 'topup-10'), '(10000,1000,t)', '$10 is 10 credits');
select is((select on_sale from public.billing_catalog where creem_product_id = 'prod_400aaaa'), false, 'a new product replaces the old one');
select throws_ok($$ select public.billing_catalog_put_topup('prod_400bbbb', 20) $$, '22023', null, 'and never changes price');

create function pg_temp.pay(p_n int, p_id text) returns jsonb language sql as $$
  select public.process_creem_event('evt_400_' || p_id, 'checkout.completed', now(), jsonb_build_object(
    'customer', jsonb_build_object('id', 'cus_400_' || p_n), 'product', jsonb_build_object('id', 'prod_400bbbb'),
    'metadata', jsonb_build_object('user_id', pg_temp.u(p_n)),
    'order', jsonb_build_object('id', 'ord_' || p_id, 'transaction', 'tran_' || p_id, 'amount_paid', 1000, 'currency', 'USD'))) $$;
create function pg_temp.refund(p_id text, p_cents int) returns jsonb language sql as $$
  select public.process_creem_event('evt_400_r' || p_id || p_cents, 'refund.created', now(), jsonb_build_object(
    'id', 'ref_' || p_id || p_cents, 'refund_amount', p_cents, 'transaction', jsonb_build_object('id', 'tran_' || p_id))) $$;
select is(public.cmo_paid(pg_temp.u(1)), false, 'a new account is a demo');
select pg_temp.pay(1, 'a1');
select pg_temp.pay(1, 'a1');
select is(row(pg_temp.balance(1), pg_temp.plan(1))::text, '(10000,starter)', '$10 adds 10 credits, once, and opens the account');
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(1), -10000, 'spent');
select is(public.cmo_paid(pg_temp.u(1)), true, 'out of credits is not back to the demo');
select pg_temp.refund('a1', 400);
select is(pg_temp.plan(1), 'starter', 'nor is part of a refund');
select pg_temp.refund('a1', 600);
select is(pg_temp.plan(1), 'free', 'the whole of it is');
select pg_temp.pay(1, 'a2');

set local role authenticated;
select pg_temp.be(1);
select lives_ok($$ select public.topup_check() $$, 'two top-ups in a day');
reset role;
select pg_temp.pay(1, 'a3');
set local role authenticated;
select throws_ok($$ select public.topup_check() $$, 'P0001', null, 'a new account stops at three');
reset role;
select pg_temp.pay(5, 'e1'), pg_temp.pay(5, 'e2'), pg_temp.pay(5, 'e3');
set local role authenticated;
select pg_temp.be(5);
select lives_ok($$ select public.topup_check() $$, 'an older one does not');
reset role;

-- Connected accounts --------------------------------------------------------------------------------------------------
select pg_temp.pay(2, 'b1');
select public.zernio_profile_save(pg_temp.u(2), 'prof-400b');
select public.social_account_save(pg_temp.u(2), 'x', '@b', null, 'acc-400-x');
select is(pg_temp.balance(2), 9750, 'the day an account connects is charged');
select public.account_fees_run();
select public.social_account_save(pg_temp.u(2), 'x', '@b', null, 'acc-400-x');
select is(pg_temp.balance(2), 9750, 'once a day, whatever runs again');
select public.outreach_mailbox_save(pg_temp.u(2), 'acc-400-gm', 'b@gmail.com');
select is(row(pg_temp.balance(2), public.credit_reserve(pg_temp.u(2)), public.credit_spendable(pg_temp.u(2)))::text, '(9500,1500,8000)',
  'three days of both accounts are kept aside');
set local role authenticated;
select pg_temp.be(2);
select is((public.my_credits()) - 'prices', '{"open": true, "balance": 9500, "spendable": 8000, "reserve": 1500, "accounts": 2, "released": 0, "radar_per_day": null, "out": false}'::jsonb,
  'the screens read one answer');
select lives_ok($$ select public.account_connect_check() $$, 'a third account can connect');
reset role;

insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(2), -7900, 'spent');
set local role authenticated;
select throws_ok($$ select public.enqueue_cmo_run('post_draft', '{"brief":"x"}') $$, 'P0402',
  'Not enough credits: 0.21 needed, 0.10 left. Add credits to keep going.', 'new work stops at the reserve');
select throws_ok($$ select public.account_connect_check() $$, 'P0402', null, 'and so does a new account');
reset role;
select is(array[(select count(*)::int from public.lapsed_social_accounts(500) where user_id = pg_temp.u(2)),
  (select count(*)::int from public.lapsed_outreach_mailboxes(500) where user_id = pg_temp.u(2))], array[0, 0], 'the accounts stay connected on it');

-- The reserve runs out the next day.
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(2), -1500, 'spent');
select is((select count(*)::int from public.lapsed_social_accounts(500) where user_id = pg_temp.u(2)), 0, 'today is paid');
create temp table slot (id uuid);
insert into public.work_orders (id, user_id, week, kind, title, brief, department, status) values
  ('e4001000-0000-4000-8000-000000000001', pg_temp.u(2), date_trunc('week', current_date)::date, 'post_draft', 'Posts', '{}', 'writer', 'done');
insert into public.content_items (id, user_id, department, platform, day, idea, status, body) values
  ('e4002000-0000-4000-8000-000000000001', pg_temp.u(2), 'post', 'X', current_date + 2, 'Later', 'approved', '{"text":"See https://ferreto.io today.","targets":["x"]}');
insert into public.deliverables (id, user_id, order_id, kind, ref_kind, ref_id, status) values
  ('e4003000-0000-4000-8000-000000000001', pg_temp.u(2), 'e4001000-0000-4000-8000-000000000001', 'post', 'content_item', 'e4002000-0000-4000-8000-000000000001', 'decided');
insert into slot select id from public.schedule_slots where deliverable_id = 'e4003000-0000-4000-8000-000000000001' and status = 'proposed';
select is((select count(*)::int from slot), 1, 'a post has a time');

-- A link on X ----------------------------------------------------------------------------------------------------------
select throws_ok($$ update public.schedule_slots set status = 'waiting' where id = (select id from slot) $$, 'P0402',
  'Not enough credits: 0.30 needed, 0.00 left. Add credits to keep going.', 'a link on X costs 0.3 credits when it is approved');
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(2), 2000, 'more');
update public.schedule_slots set status = 'waiting' where id = (select id from slot);
select is(public.credit_held('x_link', (select id from slot)), 300, 'held while the post waits');
update public.schedule_slots set status = 'failed', error = '{"message":"x"}' where id = (select id from slot);
select is(public.credit_held('x_link', (select id from slot)), 0, 'given back when it did not go out');
update public.schedule_slots set status = 'waiting', error = null where id = (select id from slot);
select is(array[public.text_has_link('Try ferreto.io now'), public.text_has_link('www.a.b'), public.text_has_link('No link. At all.'), public.text_has_link('v2.0 is 3.5x faster')],
  array[true, true, false, false], 'what X turns into a link');

-- Out of the reserve: released, not dropped.
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(2), -pg_temp.balance(2), 'spent');
create temp table was_paid as select external_id from public.credit_ledger where external_id like 'fee:account_day:%' and user_id = pg_temp.u(2);
select is(public.account_fee_owed(pg_temp.u(2), (select id from public.social_accounts where user_id = pg_temp.u(2)), 'account_day'), false, 'a day already paid is not owed');
select is(public.account_fee_owed(pg_temp.u(2), gen_random_uuid(), 'account_day'), true, 'an unpaid one with nothing left is');
select public.social_account_release(pg_temp.u(2), (select id from public.social_accounts where user_id = pg_temp.u(2)));
select is(public.social_account_mark('acc-400-x', 'disconnected'), 0, 'Zernio''s own notice of it asks for nothing');
select is((select status from public.schedule_slots where id = (select id from slot)), 'waiting', 'the post keeps its time');
select is((select count(*)::int from public.lapsed_social_accounts(500) where user_id = pg_temp.u(2)), 0, 'and it is released once');
update public.schedule_slots set publish_at = now() - interval '5 minutes', jitter_seconds = 0, window_ends_at = now() + interval '1 hour' where id = (select id from slot);
select public.schedule_claim_due();
select is((select status from public.schedule_slots where id = (select id from slot)), 'waiting', 'its time comes and it waits for the account');
select pg_temp.pay(2, 'b2');
select public.social_account_save(pg_temp.u(2), 'x', '@b', null, 'acc-400-x2');
select is((select released_at from public.social_accounts where user_id = pg_temp.u(2)), null, 'connected again');
update public.schedule_slots set window_ends_at = now() where id = (select id from slot);
update public.social_accounts set released_at = now() where user_id = pg_temp.u(2);
select public.schedule_claim_due();
select is((select row(status, error->>'message')::text from public.schedule_slots where id = (select id from slot)),
  '(missed,"Your credits ran out, so this account was disconnected.")', 'too late, it says why');
select is(public.credit_held('x_link', (select id from slot)), 0, 'and its link is not charged');
select lives_ok($$ delete from auth.users where id = pg_temp.u(2) $$, 'an account with holds can still be deleted');

-- The radar finds what the balance covers.
select pg_temp.pay(3, 'c1');
insert into public.credit_ledger (user_id, delta, reason) values (pg_temp.u(3), -9200, 'spent');
select public.outreach_zones_from_ferreto(pg_temp.u(3), '[{"who":"Caterers","source":"maps","query":"catering company"}]'::jsonb, null);
select isnt(public.outreach_radar_start(pg_temp.u(3), true), null, 'a short balance still searches');
select is((select payload->>'need' from public.tasks where user_id = pg_temp.u(3) and kind = 'outreach_radar'), '10', 'for the people it covers');
select is(pg_temp.balance(3), 50, 'and holds their price');

-- History: one line per piece of work, refunded work gone.
select pg_temp.pay(4, 'd1');
select public.credit_hold(pg_temp.u(4), 'agent_turn', '40000000-0000-4000-8000-0000000000a1', 300, 'Assistant hold');
select public.credit_settle(pg_temp.u(4), 'agent_turn', '40000000-0000-4000-8000-0000000000a1', 40, 'Assistant refund');
select public.credit_hold(pg_temp.u(4), 'agent_turn', '40000000-0000-4000-8000-0000000000a2', 300, 'Assistant hold');
select public.credit_refund(pg_temp.u(4), 'agent_turn', '40000000-0000-4000-8000-0000000000a2', 'Assistant refund');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(4))::text, true);
select is((select jsonb_agg(l->'units' order by (l->>'units')::int) from jsonb_array_elements(public.my_credit_history()->'lines') l), '[-40, 10000]'::jsonb,
  'one line per piece of work, with what it cost in the end');
select is(public.my_credit_history()->'usage', '[{"work": "Chat", "units": 40}]'::jsonb, 'and the month by kind of work');
reset role;

-- A demo account's one look at who buys from it: a website that could not be read is not that look.
insert into public.cmo_runs (user_id, kind, status, output) values (pg_temp.u(7), 'outreach_zones', 'done', '{"zones":0,"why":"site_unreadable"}');
select lives_ok($$ select public.cmo_enqueue(pg_temp.u(7), 'outreach_zones', '{}') $$, 'the website can be read again');
update public.cmo_runs set status = 'done', output = '{"zones":3}' where user_id = pg_temp.u(7) and status = 'queued';
select throws_ok($$ select public.cmo_enqueue(pg_temp.u(7), 'outreach_zones', '{}') $$, 'P0402', null, 'and once it was, the look is used');

select * from finish();
rollback;
