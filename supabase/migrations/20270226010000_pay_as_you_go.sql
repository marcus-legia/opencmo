-- Pay as you go (owner, 2026-12-23): no subscription. A founder adds credits ($10 to start) and each piece of work
-- takes its price from the balance. 1 credit is $1 on every screen; the database counts thousandths of a credit, so a
-- post at 0.209 credits is 209 here and every amount stays an integer.
--
--   units = ceil(micro_usd / 400): what the work costs Ferreto, sold at a 60% margin.
--
-- `profiles.plan` stays the one answer to "is this account open?": an account whose top-up was not refunded in full is
-- on `starter`, whatever its balance, so running out of credits never sends anyone back to the demo.

-- 1. The price list -----------------------------------------------------------------------------------------------------

create table public.work_prices (
  kind text primary key check (kind ~ '^[a-z_]{1,40}$'),
  price integer not null check (price between 0 and 1000000),
  label text check (char_length(label) between 1 and 80),
  unit text check (char_length(unit) between 1 and 40),
  -- Shown on the price list in this order; null = never listed (free, internal or retired work).
  sort integer,
  -- Not measured on enough real runs yet: the price may change, and Billing says nothing about it.
  provisional boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table public.work_prices is
  'What each piece of work costs the founder, in thousandths of a credit. The only place a price is written down. Costs are never stored here: this repo is public.';
alter table public.work_prices enable row level security;
create policy work_prices_read on public.work_prices for select to anon, authenticated using (sort is not null);
grant select on public.work_prices to anon, authenticated;
grant select, insert, update, delete on public.work_prices to service_role;

-- 2. Conversion ---------------------------------------------------------------------------------------------------------
-- One old credit was sold at $0.119 to $0.125 and is worth 125 units. The price list is filled in the same call, so a
-- filled list means the amounts were converted: a second call does nothing.

create function public.credits_to_units() returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare
  v_table text;
  v_tables text[] := array['credit_ledger', 'profiles', 'cmo_runs', 'agent_turns', 'approvals', 'billing_catalog',
    'caption_translations', 'credit_orders', 'creem_transactions', 'generations', 'studio_steps', 'work_orders', 'tasks'];
begin
  if exists (select 1 from public.work_prices) then
    return false;
  end if;
  foreach v_table in array v_tables loop
    execute format('alter table public.%I disable trigger user', v_table);
  end loop;
  update public.credit_ledger set delta = delta * 125 where delta <> 0;
  update public.profiles set credit_balance = credit_balance * 125, weekly_credit_budget = weekly_credit_budget * 125;
  update public.cmo_runs set credits = credits * 125 where credits <> 0;
  update public.agent_turns set credits = credits * 125, hold_credits = hold_credits * 125;
  update public.approvals set price_credits = price_credits * 125 where price_credits <> 0;
  update public.billing_catalog set credits = credits * 125, on_sale = false;
  update public.caption_translations set credits = credits * 125;
  update public.credit_orders set estimate_credits = estimate_credits * 125;
  update public.creem_transactions set granted_credits = granted_credits * 125, clawed_credits = clawed_credits * 125;
  update public.generations set credits_reserved = credits_reserved * 125, credits_final = credits_final * 125;
  update public.studio_steps set price_credits = price_credits * 125 where price_credits <> 0;
  update public.work_orders set budget_credits = budget_credits * 125, spent_credits = spent_credits * 125
    where budget_credits <> 0 or spent_credits <> 0;
  -- Work in flight gives back what its payload says.
  update public.tasks set payload = jsonb_set(payload, '{credits}', to_jsonb((payload->>'credits')::integer * 125))
    where status in ('queued', 'running') and jsonb_typeof(payload->'credits') = 'number';
  update public.ai_models set price = price
    || jsonb_build_object('credits', (price->>'credits')::integer * 125)
    || case when price ? 'voiceKchars' then jsonb_build_object('voiceKchars', (price->>'voiceKchars')::integer * 125)
       else '{}'::jsonb end;
  foreach v_table in array v_tables loop
    execute format('alter table public.%I enable trigger user', v_table);
  end loop;

  insert into public.work_prices (kind, price, label, unit, sort, provisional) values
    -- Measured on real runs (spec 05, §2).
    ('post_draft', 209, 'Write a post', 'post', 10, false),
    ('plan_week', 197, 'Plan a week', 'week', 20, false),
    ('competitor_research', 113, 'Read what competitors do', 'time', 90, false),
    -- Waiting for real runs.
    ('reddit_draft', 209, 'Write a Reddit post', 'post', 30, true),
    ('reddit_scan', 125, 'Read a community', 'community', 40, true),
    ('compose_check', 125, 'Check a post you wrote', 'post', 50, true),
    ('repurpose_post', 125, 'Rewrite a post for another platform', 'post', 60, true),
    ('write_caption', 125, 'Write a caption', 'caption', 70, true),
    ('photo_caption', 125, null, null, null, true),
    ('account_day', 250, 'Connected account', 'day', 100, false),
    ('mailbox_day', 250, 'Connected Gmail', 'day', 110, true),
    ('x_link', 300, 'Post a link on X', 'post', 80, false),
    -- Shown as the day's total, never as a price per person: Creem does not allow selling lists of people.
    ('outreach_radar', 75, null, null, null, true),
    -- Retired work whose price is still read by the planner.
    ('sales_scan', 625, null, null, null, true),
    ('niche_video_research', 250, null, null, null, true),
    ('write_video_brief', 125, null, null, null, true),
    -- Ours to pay.
    ('onboard', 0, null, null, null, false),
    ('pull_metrics', 0, null, null, null, false),
    ('summarize_memory', 0, null, null, null, false),
    ('review_week', 0, null, null, null, false),
    ('refresh_ingredients', 0, null, null, null, false),
    ('publish_post', 0, null, null, null, false),
    ('distill_ratings', 0, null, null, null, false),
    ('sales_reply_drafts', 0, null, null, null, false),
    ('write_slides', 0, null, null, null, false),
    ('outreach_zones', 0, null, null, null, false),
    ('outreach_draft', 0, null, null, null, false);
  return true;
end;
$$;
revoke all on function public.credits_to_units() from public, anon, authenticated;

alter table public.profiles drop constraint profiles_weekly_credit_budget_check;
alter table public.credit_orders drop constraint credit_orders_estimate_credits_check;
select public.credits_to_units();
alter table public.profiles alter column weekly_credit_budget set default 10000;
alter table public.profiles add constraint profiles_weekly_credit_budget_check check (weekly_credit_budget between 0 and 1250000);
alter table public.credit_orders add constraint credit_orders_estimate_credits_check
  check (estimate_credits > 0 and estimate_credits <= 625000);
alter table public.credit_ledger drop constraint credit_ledger_ref_kind_check;
alter table public.credit_ledger add constraint credit_ledger_ref_kind_check check (ref_kind in ('job', 'job_fee',
  'generation', 'captions', 'caption_translation', 'agent_turn', 'cmo_run', 'work_order', 'credit_order', 'outreach_radar',
  'account_fee', 'x_link'));

-- 3. Prices the code reads ----------------------------------------------------------------------------------------------

create function public.work_price(p_kind text) returns integer
language plpgsql stable security definer set search_path to '' as $$
declare
  v_price integer;
begin
  select w.price into v_price from public.work_prices w where w.kind = p_kind;
  if v_price is null then
    -- Work nobody priced must not run for free.
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  return v_price;
end;
$$;
revoke all on function public.work_price(text) from public, anon, authenticated;
grant execute on function public.work_price(text) to service_role;

create or replace function public.cmo_job_price(p_kind text) returns integer
language sql stable security definer set search_path to '' as $$ select public.work_price(p_kind) $$;
create or replace function public.outreach_radar_price() returns integer
language sql stable security definer set search_path to '' as $$ select public.work_price('outreach_radar') $$;

create or replace function public.agent_credits(p_micro_usd bigint) returns integer
language sql immutable set search_path to 'public' as $$
  select case when coalesce(p_micro_usd, 0) <= 0 then 0 else ceil(p_micro_usd / 400.0)::int end;
$$;
create or replace function public.agent_hold_credits() returns integer language sql immutable set search_path to 'public' as $$ select 300 $$;
create or replace function public.agent_extend_credits() returns integer language sql immutable set search_path to '' as $$ select 500 $$;
create or replace function public.agent_auto_hold_cap() returns integer language sql immutable set search_path to 'public' as $$ select 7500 $$;
create or replace function public.agent_3d_hold_credits() returns integer language sql immutable set search_path to 'public' as $$ select 2500 $$;
create or replace function public.studio_plan_hold() returns integer language sql immutable set search_path to 'public' as $$ select 625 $$;
create or replace function public.studio_video_budget() returns integer language sql immutable set search_path to '' as $$ select 7500 $$;
create or replace function public.captions_credits(p_seconds numeric) returns integer
language sql immutable set search_path to '' as $$ select 125 * greatest(1, ceil(p_seconds / 60.0)::int) $$;
create or replace function public.job_hold_credits() returns integer language sql immutable set search_path to 'public' as $$ select 1250 $$;
create or replace function public.trial_credits() returns integer language sql immutable set search_path to '' as $$ select 7500 $$;

-- 4. What a founder can spend -------------------------------------------------------------------------------------------
-- Zernio bills every connected account by the day, so three days of each are kept aside: work stops before the accounts
-- do, and a scheduled post still has an account to go out from while the founder decides.

create function public.credits_text(p_units integer) returns text
language sql immutable set search_path to '' as $$ select to_char(p_units / 1000.0, 'FM999,999,990.00') $$;

create function public.credit_reserve(p_user uuid) returns integer
language sql stable security definer set search_path to '' as $$
  select 3 * (
    (select count(*) from public.social_accounts a where a.user_id = p_user and a.status = 'connected')::integer
      * public.work_price('account_day')
    + (select count(*) from public.outreach_mailboxes m where m.user_id = p_user and m.disconnected_at is null)::integer
      * public.work_price('mailbox_day'));
$$;
create function public.credit_spendable(p_user uuid) returns integer
language sql stable security definer set search_path to '' as $$
  select greatest(0, public.credit_balance(p_user) - public.credit_reserve(p_user));
$$;
create function public.credits_short(p_need integer, p_left integer) returns void
language plpgsql immutable set search_path to '' as $$
begin
  -- Rounded against the founder's hopes, so "0.21 needed, 0.21 left" is never what a refusal says.
  raise exception 'Not enough credits: % needed, % left. Add credits to keep going.',
    public.credits_text((ceil(p_need / 10.0) * 10)::integer), public.credits_text((floor(greatest(p_left, 0) / 10.0) * 10)::integer)
    using errcode = 'P0402';
end;
$$;
revoke all on function public.credit_reserve(uuid), public.credit_spendable(uuid), public.credits_text(integer),
  public.credits_short(integer, integer) from public, anon, authenticated;
grant execute on function public.credit_reserve(uuid), public.credit_spendable(uuid), public.credits_text(integer),
  public.credits_short(integer, integer) to service_role;

-- 5. Functions that change in one or two lines --------------------------------------------------------------------------

create function pg_temp.patch(p_name text, p_from text, p_to text, p_flags text default 'g') returns void
language plpgsql as $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(oid) into strict v_def from pg_proc
  where pronamespace = 'public'::regnamespace and proname = p_name;
  v_new := regexp_replace(v_def, p_from, p_to, p_flags);
  if v_new = v_def then
    raise exception 'patch: % has no %', p_name, p_from;
  end if;
  execute v_new;
end;
$$;

do $$
declare
  v_name text;
begin
  -- One refusal for every kind of work: 402, which every screen answers with the Add credits sheet.
  foreach v_name in array array['agent_begin_turn', 'agent_extend_hold', 'request_media_captions', 'charge_caption_translation',
    'credit_hold', 'credit_settle', 'create_upload_edit', 'create_generation', 'cmo_enqueue', 'retry_job'] loop
    perform pg_temp.patch(v_name,
      $r$raise exception 'Not enough credits: % needed, % left\. Top up on the Credits page\.',\s*(.+?) using errcode = 'P0001';$r$,
      'perform public.credits_short(\1);');
  end loop;
  -- New work spends what is left above the reserve. Settling work already done reads the whole balance.
  foreach v_name in array array['agent_begin_turn', 'agent_extend_hold', 'agent_auto_extend', 'agent_raise_hold_3d',
    'request_media_captions', 'charge_caption_translation', 'credit_hold', 'create_upload_edit', 'create_generation',
    'cmo_enqueue', 'retry_job', 'settle_job_credits'] loop
    perform pg_temp.patch(v_name, 'public\.credit_balance\(', 'public.credit_spendable(');
  end loop;
  perform pg_temp.patch('settle_job_credits', 'greatest\(1, ceil\(', '125 * greatest(1, ceil(');
  perform pg_temp.patch('cancel_job', $r$'job_fee', p_job_id, 1,$r$, $r$'job_fee', p_job_id, 125,$r$);
  -- Whatever was held came back, however small: one minute is still charged for work that ran.
  perform pg_temp.patch('cancel_job', 'v_refunded >= 1 ', 'v_refunded >= 125 ');
  perform pg_temp.patch('credit_order_open', 'p_estimate > 5000', 'p_estimate > 625000');
  perform pg_temp.patch('save_cmo_settings', '> 10000 then', '> 1250000 then');
  perform pg_temp.patch('save_cmo_settings', '0 and 10,000 credits', '0 and 1,250 credits');
  perform pg_temp.patch('save_cmo_settings_patch', '> 10000 then', '> 1250000 then');
  perform pg_temp.patch('save_cmo_settings_patch', '0 and 10,000 credits', '0 and 1,250 credits');
  perform pg_temp.patch('cmo_runs_budget_gate', 'v_root\.budget_credits using', 'public.credits_text(v_root.budget_credits) using');
  perform pg_temp.patch('cmo_runs_budget_gate', 'greatest\(10, ', 'greatest(1250, ');
  perform pg_temp.patch('cmo_runs_budget_gate', $r$\(v_hour \+ new\.credits\) \|\| ' credits$r$, $r$public.credits_text(v_hour + new.credits) || ' credits$r$);
  perform pg_temp.patch('cmo_runs_budget_gate', $r$\|\| v_ceiling$r$, $r$|| public.credits_text(v_ceiling)$r$);
  perform pg_temp.patch('work_order_create', $r$left to hand out\.', greatest\(v_free, 0\)$r$, $r$left to hand out.', public.credits_text(greatest(v_free, 0)::integer)$r$);
  -- The monthly allowance is gone, and with it the pause at 100%.
  perform pg_temp.patch('cmo_enqueue', $r$  -- The fair-use pause.+?end if;\n\n$r$, '');
  perform pg_temp.patch('work_order_spend', $r$v_row\.spent_credits \|\| ' of ' \|\| v_row\.budget_credits \|\|$r$,
    $r$public.credits_text(v_row.spent_credits) || ' of ' || public.credits_text(v_row.budget_credits) ||$r$);
  -- With credits for ten people and a list of thirty, the radar finds ten.
  perform pg_temp.patch('outreach_radar_start', $r$(  v_task := gen_random_uuid\(\);\n)$r$,
    E'  if public.outreach_radar_price() > 0 then\n'
    '    v_need := least(v_need, greatest(1, public.credit_spendable(p_user) / public.outreach_radar_price()));\n'
    '  end if;\n\\1');
  perform pg_temp.patch('outreach_radar_start', $r$when sqlstate 'P0001'$r$, $r$when sqlstate 'P0402'$r$);
end;
$$;
drop function public.cmo_usage_paused_check(uuid, text);
drop function public.my_usage_state();
drop function public.plan_usage();
drop function public.plan_usage_for(uuid);

create or replace function public.cmo_plan_required() returns void
language plpgsql set search_path to '' as $$
begin
  raise exception 'Add credits to use this. Everything Ferreto found for you stays here.' using errcode = 'P0402';
end;
$$;
do $$
begin
  perform pg_temp.patch('outreach_send_begin', $r$raise exception 'Pick a plan to send emails\.' using errcode = 'P0001';$r$, 'perform public.cmo_plan_required();');
  perform pg_temp.patch('outreach_draft_redo', $r$raise exception 'Pick a plan to have emails written\.' using errcode = 'P0001';$r$, 'perform public.cmo_plan_required();');
  perform pg_temp.patch('create_api_key', $r$'API keys are part of the paid plans\.'$r$, $r$'Add credits to create an API key.'$r$);
  perform pg_temp.patch('outreach_reply_begin', $r$raise exception 'Pick a plan to send emails\.' using errcode = 'P0001';$r$, 'perform public.cmo_plan_required();');
end;
$$;

-- 6. A top-up opens the account -----------------------------------------------------------------------------------------

create or replace function public.recompute_plan(p_user uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_plan text;
begin
  select s.plan into v_plan from public.creem_subscriptions s
   where s.user_id = p_user and s.status in ('active', 'trialing', 'scheduled_cancel', 'past_due')
   order by case s.plan when 'creator' then 2 else 1 end desc limit 1;
  -- Topped up and not refunded in full: open for good, at any balance.
  if v_plan is null and exists (
    select 1 from public.creem_transactions t join public.billing_catalog c on c.creem_product_id = t.product_id and c.kind = 'pack'
    where t.user_id = p_user and t.amount > 0 and t.refunded_amount < t.amount) then
    v_plan := 'starter';
  end if;
  update public.profiles set plan = coalesce(v_plan, 'free') where id = p_user;
  return coalesce(v_plan, 'free');
end;
$$;
do $$
begin
  perform pg_temp.patch('process_creem_event', $r$(clawed_credits=clawed_credits\+v_clawed where transaction_id=v_tran_id;)$r$,
    E'\\1\n  perform public.recompute_plan(v_user);');
  perform pg_temp.patch('process_creem_event', $r$(   if v_rows=1 then\n    v_granted := v_catalog\.credits;\n.+?\n   end if;)$r$,
    E'\\1\n   perform public.recompute_plan(v_user);');
  perform pg_temp.patch('process_creem_event', 'Credit pack purchase', 'Credits added');
end;
$$;

-- Lists the four top-ups after the owner creates their one-time products on Creem. 1 credit is $1, at every size.
create function public.billing_catalog_put_topup(p_product_id text, p_dollars integer) returns public.billing_catalog
language plpgsql security definer set search_path to '' as $$
declare
  v_row public.billing_catalog;
  v_slug text := 'topup-' || p_dollars;
begin
  if p_product_id is null or p_product_id !~ '^prod_[A-Za-z0-9]{4,64}$' then
    raise exception 'Give the Creem product id (prod_…).' using errcode = '22023';
  end if;
  if p_dollars is null or p_dollars not between 1 and 1000 then
    raise exception 'A top-up is between $1 and $1,000.' using errcode = '22023';
  end if;
  select * into v_row from public.billing_catalog where creem_product_id = p_product_id;
  if found and (v_row.kind <> 'pack' or v_row.price_cents <> p_dollars * 100 or v_row.credits <> p_dollars * 1000) then
    raise exception 'That product is already listed as something else. A price change needs a new Creem product.' using errcode = '22023';
  end if;
  -- One product per amount: the one it replaces stays listed for its refunds, under another slug.
  update public.billing_catalog set on_sale = false, slug = left(v_slug || '-' || creem_product_id, 100)
  where slug = v_slug and creem_product_id <> p_product_id;
  insert into public.billing_catalog (creem_product_id, slug, kind, credits, price_cents, on_sale, sort)
  values (p_product_id, v_slug, 'pack', p_dollars * 1000, p_dollars * 100, true, p_dollars)
  on conflict (creem_product_id) do update set on_sale = true, slug = excluded.slug, sort = excluded.sort
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.billing_catalog_put_topup(text, integer) from public, anon, authenticated;
grant execute on function public.billing_catalog_put_topup(text, integer) to service_role;

-- Three top-ups a day in an account's first week: a stolen card is tried on new accounts. Asked before each checkout.
create function public.topup_check() returns void
language plpgsql stable security definer set search_path to '' as $$
declare
  v_user uuid := public.require_user();
begin
  if (select u.created_at from auth.users u where u.id = v_user) > now() - interval '7 days'
    and (select count(*) from public.creem_transactions t where t.user_id = v_user and t.paid_at > now() - interval '1 day') >= 3 then
    raise exception 'New accounts can add credits three times a day. Try again tomorrow, or write to support.' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public.topup_check() from public, anon;
grant execute on function public.topup_check() to authenticated, service_role;

-- 7. Connected accounts, by the day -------------------------------------------------------------------------------------

-- Released: Ferreto disconnected it at Zernio when the credits ran out. The row stays, so reconnecting picks up the
-- same posts at the same times.
alter table public.social_accounts add column released_at timestamptz;

create function public.account_fee_take(p_user uuid, p_ref uuid, p_kind text, p_label text) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare
  v_price integer := public.work_price(p_kind);
  -- Zernio's day is UTC.
  v_key text := 'fee:' || p_kind || ':' || p_ref || ':' || (now() at time zone 'utc')::date;
begin
  if v_price = 0 then
    return true;
  end if;
  perform public.lock_credit_owner(p_user);
  if exists (select 1 from public.credit_ledger where external_id = v_key) then
    return true;
  end if;
  -- The reserve is there for this: the fee reads the whole balance.
  if public.credit_balance(p_user) < v_price then
    return false;
  end if;
  insert into public.credit_ledger (user_id, delta, reason, ref_kind, ref_id, external_id)
  values (p_user, -v_price, p_label || ' connected, ' || to_char(now() at time zone 'utc', 'Mon FMDD'), 'account_fee', p_ref, v_key);
  return true;
end;
$$;

-- The daily run: charges every connected account for today. Idempotent, so an extra run charges nothing.
create function public.account_fees_run() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare
  v_row record;
  v_n integer := 0;
begin
  for v_row in
    select a.user_id, a.id as ref, 'account_day' as kind, public.schedule_platform_label(a.platform) as label
    from public.social_accounts a where a.status = 'connected' and public.cmo_paid(a.user_id)
    union all
    select m.user_id, m.user_id, 'mailbox_day', 'Gmail'
    from public.outreach_mailboxes m where m.disconnected_at is null and public.cmo_paid(m.user_id)
    order by 1, 2
  loop
    if public.account_fee_take(v_row.user_id, v_row.ref, v_row.kind, v_row.label) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- Whether today's day of this account is still unpaid with nothing left to pay it from.
create function public.account_fee_owed(p_user uuid, p_ref uuid, p_kind text) returns boolean
language sql stable security definer set search_path to '' as $$
  select public.credit_balance(p_user) < public.work_price(p_kind) and not exists (
    select 1 from public.credit_ledger l
    where l.external_id = 'fee:' || p_kind || ':' || p_ref || ':' || (now() at time zone 'utc')::date);
$$;

create or replace function public.lapsed_social_accounts(p_limit integer default 100)
returns table (id uuid, user_id uuid, zernio_account_id text)
language sql stable security definer set search_path to '' as $$
  select a.id, a.user_id, a.zernio_account_id
  from public.social_accounts a
  where a.released_at is null
    and (not public.cmo_paid(a.user_id)
      or (a.status = 'connected' and public.account_fee_owed(a.user_id, a.id, 'account_day')))
  order by a.connected_at nulls first, a.id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;
create or replace function public.lapsed_outreach_mailboxes(p_limit integer default 100)
returns table (user_id uuid, zernio_account_id text)
language sql stable security definer set search_path to '' as $$
  select m.user_id, m.zernio_account_id from public.outreach_mailboxes m
  where not public.cmo_paid(m.user_id)
    or (m.disconnected_at is null and public.account_fee_owed(m.user_id, m.user_id, 'mailbox_day'))
  order by m.connected_at, m.user_id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

-- Disconnected for credits: the account's posts keep their times and go out if it is connected again before them.
create function public.social_account_release(p_user uuid, p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update public.social_accounts set status = 'disconnected', released_at = now(), updated_at = now()
  where id = p_id and user_id = p_user;
  if not found then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;
end;
$$;

-- Asked before Connect opens: today and the three days kept aside, or the Add credits sheet.
create function public.account_connect_check() returns void
language plpgsql stable security definer set search_path to '' as $$
declare
  v_user uuid := public.require_user();
  v_need integer := 4 * public.work_price('account_day');
begin
  perform public.cmo_require_paid(v_user);
  if public.credit_spendable(v_user) < v_need then
    perform public.credits_short(v_need, public.credit_spendable(v_user));
  end if;
end;
$$;
revoke all on function public.account_fee_take(uuid, uuid, text, text), public.account_fees_run(),
  public.account_fee_owed(uuid, uuid, text), public.social_account_release(uuid, uuid),
  public.account_connect_check() from public, anon, authenticated;
grant execute on function public.account_fee_take(uuid, uuid, text, text), public.account_fees_run(),
  public.account_fee_owed(uuid, uuid, text), public.social_account_release(uuid, uuid) to service_role;
grant execute on function public.account_connect_check() to authenticated, service_role;

do $$
begin
  perform pg_temp.patch('social_account_save', $r$(set handle = excluded\.handle,)$r$, '\1 released_at = null,');
  perform pg_temp.patch('social_account_save', $r$(  returning \* into v_row;\n)$r$,
    E'\\1  if v_row.status = ''connected'' then\n    -- Today, from the first minute: Zernio bills the day an account connects.\n    perform public.account_fee_take(p_user, v_row.id, ''account_day'', public.schedule_platform_label(p_platform));\n  end if;\n');
  perform pg_temp.patch('outreach_mailbox_save', $r$(  return case when v_old)$r$,
    E'  perform public.account_fee_take(p_user, p_user, ''mailbox_day'', ''Gmail'');\n\\1');
  -- Zernio tells us about the disconnect we just asked for: the posts wait, no card asks for them again.
  perform pg_temp.patch('social_account_mark', 'where zernio_account_id = p_zernio_account_id returning',
    'where zernio_account_id = p_zernio_account_id and released_at is null returning');
  perform pg_temp.patch('schedule_claim_due', $r$(now\(\) < s\.window_ends_at and not public\.cmo_paused\(s\.user_id\)\n)$r$,
    E'\\1      -- The account was disconnected when the credits ran out: the post waits for it until its window closes.\n      and not exists (select 1 from public.social_accounts a where a.id = s.account_id and a.released_at is not null)\n');
  perform pg_temp.patch('schedule_claim_due', $r$else 'It could not go out within its time window\.' end$r$,
    $r$when exists (select 1 from public.social_accounts a where a.id = v_slot.account_id and a.released_at is not null)
        then 'Your credits ran out, so this account was disconnected.'
      else 'It could not go out within its time window.' end$r$);
end;
$$;

-- 8. A link on X --------------------------------------------------------------------------------------------------------
-- X charges Zernio, and Zernio us, many times more for a post with a link in it. Held when the post is approved and given
-- back if it never goes out.

create function public.text_has_link(p_text text) returns boolean
language sql immutable set search_path to '' as $$
  select coalesce(p_text, '') ~* '(https?://|\mwww\.)\S'
    or coalesce(p_text, '') ~* '(^|[\s(])[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.(com|net|org|io|ai|co|app|dev|so|gg|me|xyz|us|uk|shop|agency|studio|site|tech)(/|\M)';
$$;
create function public.schedule_x_link_charge() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_slot public.schedule_slots := case when tg_op = 'DELETE' then old else new end;
  v_content jsonb;
begin
  if v_slot.platform <> 'x' then
    return null;
  end if;
  if tg_op <> 'DELETE' and v_slot.status = 'waiting' and v_slot.mode = 'publish' then
    v_content := public.schedule_content(v_slot.deliverable_id, 'x');
    if public.text_has_link(coalesce(v_content->>'text', '') || ' ' || coalesce(v_content->>'thread', ''))
      and public.credit_held('x_link', v_slot.id) = 0 then
      perform public.credit_hold(v_slot.user_id, 'x_link', v_slot.id, public.work_price('x_link'), 'X post with a link');
    end if;
  elsif (tg_op = 'DELETE' and v_slot.status in ('proposed', 'waiting', 'due'))
    or (tg_op <> 'DELETE' and v_slot.status in ('proposed', 'missed', 'failed', 'cancelled')) then
    if public.credit_held('x_link', v_slot.id) > 0 and exists (select 1 from auth.users where id = v_slot.user_id) then
      perform public.credit_refund(v_slot.user_id, 'x_link', v_slot.id, 'Refund: the X post did not go out');
    end if;
  end if;
  return null;
end;
$$;
revoke all on function public.schedule_x_link_charge(), public.text_has_link(text) from public, anon, authenticated;
grant execute on function public.text_has_link(text) to authenticated, service_role;
create trigger schedule_slots_x_link after insert or update of status or delete on public.schedule_slots
  for each row execute function public.schedule_x_link_charge();

-- 9. What the screens show ----------------------------------------------------------------------------------------------

create function public.my_credits() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_user uuid := public.require_user();
  v_open boolean := public.cmo_paid(v_user);
  v_spendable integer := public.credit_spendable(v_user);
begin
  return jsonb_build_object(
    'open', v_open,
    'balance', public.credit_balance(v_user),
    'spendable', v_spendable,
    'reserve', public.credit_reserve(v_user),
    'accounts', (select count(*) from public.social_accounts a where a.user_id = v_user and a.status = 'connected')
      + (select count(*) from public.outreach_mailboxes m where m.user_id = v_user and m.disconnected_at is null),
    'released', (select count(*) from public.social_accounts a where a.user_id = v_user and a.released_at is not null)
      + (select count(*) from public.outreach_mailboxes m where m.user_id = v_user and m.disconnected_at is not null
         and public.account_fee_owed(v_user, v_user, 'mailbox_day')),
    -- People a day the Email agent looks for: null while it is off.
    'radar_per_day', (select s.per_day from public.outreach_settings s where s.user_id = v_user and s.enabled
      and exists (select 1 from public.outreach_zones z where z.user_id = v_user and z.enabled)),
    'prices', (select jsonb_object_agg(w.kind, w.price) from public.work_prices w
      where w.kind in ('post_draft', 'plan_week', 'reddit_draft', 'account_day', 'mailbox_day', 'x_link', 'outreach_radar')),
    'out', v_open and v_spendable < public.work_price('post_draft'));
end;
$$;
revoke all on function public.my_credits() from public, anon;
grant execute on function public.my_credits() to authenticated, service_role;
-- Billing's history: one line per piece of work with what it cost in the end (its hold, settle and refund together),
-- and the last 30 days by kind. Work that was refunded in full cost nothing and is not listed.
create function public.my_credit_history(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_user uuid := public.require_user();
  v_since timestamptz := now() - interval '30 days';
  v_lines jsonb;
  v_usage jsonb;
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'The limit is between 1 and 200.' using errcode = '22023';
  end if;
  with rows as (
    select coalesce(case when l.ref_kind = 'account_fee' then l.external_id end, l.ref_kind || ':' || l.ref_id, l.id::text) as key,
      min(l.ref_kind) as ref_kind, min(l.ref_id::text)::uuid as ref_id, sum(l.delta)::integer as units,
      min(l.created_at) as at, (array_agg(l.reason order by l.created_at))[1] as reason
    from public.credit_ledger l where l.user_id = v_user group by 1 having sum(l.delta) <> 0
  ), named as (
    select w.key, w.at, w.units,
      case w.ref_kind
        when 'cmo_run' then case r.kind
          when 'post_draft' then 'Post' || coalesce(' for ' || to_char(c.day, 'FMDay'), '')
          when 'plan_week' then 'Week plan'
          when 'reddit_draft' then 'Reddit post'
          else coalesce(p.label, 'Work by Ferreto') end
        when 'outreach_radar' then 'Email agent, ' || to_char(w.at at time zone 'utc', 'Mon FMDD')
        when 'agent_turn' then 'Chat'
        when 'x_link' then 'X post with a link'
        when 'account_fee' then w.reason
        else case when w.ref_kind is null then w.reason else 'Video editor' end end as label,
      case w.ref_kind
        when 'cmo_run' then case when r.kind in ('post_draft', 'repurpose_post', 'compose_check', 'write_caption', 'photo_caption') then 'Posts'
          when r.kind = 'plan_week' then 'Week plans' when r.kind like 'reddit%' then 'Reddit' else 'Research' end
        when 'outreach_radar' then 'Email agent'
        when 'agent_turn' then 'Chat'
        when 'x_link' then 'Links on X'
        when 'account_fee' then 'Connected accounts'
        else case when w.ref_kind is null then null else 'Video editor' end end as work
    from rows w
    left join public.cmo_runs r on w.ref_kind = 'cmo_run' and r.id = w.ref_id and r.user_id = v_user
    left join public.content_items c on r.kind = 'post_draft' and c.id::text = r.input->>'item_id' and c.user_id = v_user
    left join public.work_prices p on p.kind = r.kind
  )
  select (select coalesce(jsonb_agg(jsonb_build_object('id', n.key, 'at', n.at, 'label', n.label, 'units', n.units) order by n.at desc, n.key), '[]')
      from (select * from named order by at desc, key limit p_limit) n),
    (select coalesce(jsonb_agg(jsonb_build_object('work', u.work, 'units', u.units) order by u.units desc), '[]')
      from (select work, -sum(units)::integer as units from named where work is not null and at >= v_since group by work having sum(units) < 0) u)
  into v_lines, v_usage;
  return jsonb_build_object('lines', v_lines, 'usage', v_usage);
end;
$$;
revoke all on function public.my_credit_history(integer) from public, anon;
grant execute on function public.my_credit_history(integer) to authenticated, service_role;

-- 9. The Email agent's default day -----------------------------------------------------------------------------------------
-- Ten people a day, not thirty: thirty used a first $10 in about four days. A founder's own number is kept.
create function public.outreach_per_day_default() returns integer
language sql immutable set search_path to '' as $$ select 10 $$;
revoke all on function public.outreach_per_day_default() from public, anon, authenticated;
grant execute on function public.outreach_per_day_default() to service_role;
alter table public.outreach_settings alter column per_day set default 10;
do $$
begin
  perform pg_temp.patch('outreach_radar_need', ', 30\)', ', public.outreach_per_day_default())');
  perform pg_temp.patch('outreach_send_cap', ', 30\)', ', public.outreach_per_day_default())');
end;
$$;

-- The price list, on the landing page (read on the server) and Billing. The Email agent is one line, a day's total.
create function public.price_list() returns table (kind text, label text, unit text, price integer)
language sql stable security definer set search_path to '' as $$
  select x.kind, x.label, x.unit, x.price from (
    select 'email_agent_day' as kind, 'The Email agent, a full day' as label, 'day' as unit,
      p.price * public.outreach_per_day_default() as price, 0 as sort
    from public.work_prices p where p.kind = 'outreach_radar'
    union all
    select p.kind, p.label, p.unit, p.price, p.sort from public.work_prices p where p.sort is not null) x
  order by x.sort;
$$;
revoke all on function public.price_list() from public, anon;
grant execute on function public.price_list() to authenticated, service_role;

drop function pg_temp.patch(text, text, text, text);
