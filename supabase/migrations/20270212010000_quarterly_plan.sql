-- The 3-month plan (owner, 2026-12-01): $49 a month, billed $147 every three months, the default offer. It takes the
-- annual plan's place (`creator`): at $49 a month it is cheaper than the year, so the year stops being sold, and the
-- founders already on it keep it. Like the year, it is paid up front and grants the monthly credits once a month, so
-- the monthly grants and the usage window learn the new interval.

alter table public.billing_catalog drop constraint billing_catalog_interval_check;
alter table public.billing_catalog add constraint billing_catalog_interval_check
  check ("interval" = any (array['month'::text, 'quarter'::text, 'year'::text]));
alter table public.creem_subscriptions drop constraint creem_subscriptions_interval_check;
alter table public.creem_subscriptions add constraint creem_subscriptions_interval_check
  check ("interval" = any (array['month'::text, 'quarter'::text, 'year'::text]));

drop index if exists public.creem_subscriptions_annual_due_idx;
create index if not exists creem_subscriptions_prepaid_due_idx on public.creem_subscriptions (grant_anchor)
  where "interval" in ('quarter', 'year');

-- The monthly grants of a plan paid for several months: three for a quarter, twelve for a year.
create or replace function public.grant_annual_credits(p_now timestamp with time zone default now(), p_limit integer default 1000)
returns integer
language plpgsql security definer
set search_path to 'public'
as $$
declare
 r record; v_tran public.creem_transactions%rowtype; v_monthly integer; v_credits integer; v_rows integer;
 v_due timestamptz; v_total integer := 0;
begin
 for r in
  select s.subscription_id,s.customer_id,s.user_id,s.product_id,s.interval from public.creem_subscriptions s
  where s.interval in ('quarter','year') and s.user_id is not null and s.grant_anchor is not null
    and s.status in ('active','trialing','scheduled_cancel')
    and s.grants_in_period<(case s.interval when 'quarter' then 3 else 12 end)
    and s.grant_anchor + s.grants_in_period * interval '1 month' <= p_now
  order by s.grant_anchor limit p_limit
 loop
  -- The same lock order as `process_creem_event`, so a webhook and this job cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('creem:customer:'||r.customer_id,0));
  perform 1 from public.profiles where id=r.user_id for update;
  perform pg_advisory_xact_lock(hashtextextended('creem:subscription:'||r.subscription_id,0));
  select credits into v_monthly from public.billing_catalog where creem_product_id=r.product_id;
  if v_monthly is null then continue; end if;
  loop
   v_due := null;
   select s.grant_anchor + s.grants_in_period * interval '1 month' into v_due from public.creem_subscriptions s
    where s.subscription_id=r.subscription_id and s.status in ('active','trialing','scheduled_cancel')
      and s.grants_in_period<(case s.interval when 'quarter' then 3 else 12 end)
      and s.grant_anchor + s.grants_in_period * interval '1 month' <= p_now
      and (s.current_period_end is null or s.grant_anchor + s.grants_in_period * interval '1 month' < s.current_period_end);
   exit when v_due is null;
   select t.* into v_tran from public.creem_transactions t join public.creem_subscriptions s on s.current_transaction_id=t.transaction_id
    where s.subscription_id=r.subscription_id for update of t;
   exit when v_tran.transaction_id is null;
   -- Fully refunded or disputed: nothing more is owed. Partly refunded: the rest of the period shrinks with the money.
   exit when v_tran.amount>0 and v_tran.refunded_amount>=v_tran.amount;
   v_credits := case when v_tran.amount>0 then (v_monthly::numeric*(v_tran.amount-v_tran.refunded_amount)/v_tran.amount)::integer else v_monthly end;
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   select r.user_id,v_credits,
     case r.interval when 'quarter' then '3-month plan monthly credits' else 'Annual plan monthly credits' end,
     'creem:'||r.subscription_id||':'||to_char(v_due,'YYYY-MM')
   where v_credits>0
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=1 then
    update public.creem_transactions set granted_credits=granted_credits+v_credits where transaction_id=v_tran.transaction_id;
    v_total := v_total+v_credits;
   end if;
   update public.creem_subscriptions set grants_in_period=grants_in_period+1 where subscription_id=r.subscription_id;
  end loop;
 end loop;
 return v_total;
end;
$$;
revoke all on function public.grant_annual_credits(timestamp with time zone, integer) from public, anon, authenticated;

-- The usage window of a quarter is a month counted from its payment, as for a year.
do $do$
declare
  v_def text := pg_get_functiondef('public.plan_usage_for(uuid)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 'v_sub."interval" = ''year''', 'v_sub."interval" in (''quarter'', ''year'')');
  if (length(v_def) - length(replace(v_def, 'v_sub."interval" = ''year''', ''))) / length('v_sub."interval" = ''year''') <> 2 then
    raise exception 'plan_usage_for changed: expected two yearly branches';
  end if;
  execute v_new;
end;
$do$;

-- The switch from a monthly plan goes to the longer plan on sale: the quarter now, the year before.
create or replace function public.billing_switch_target(p_slug text)
returns table(subscription_id text, product_id text)
language plpgsql stable security definer
set search_path to ''
as $$
declare
  v_user uuid := public.require_user();
  v_target public.billing_catalog;
  v_sub public.creem_subscriptions;
begin
  select * into v_target from public.billing_catalog c
  where c.slug = p_slug and c.kind = 'plan' and c."interval" in ('quarter', 'year') and c.on_sale;
  if not found then
    raise exception 'That plan is not on sale right now.' using errcode = '22023';
  end if;
  select s.* into v_sub from public.creem_subscriptions s
  where s.user_id = v_user and s.status in ('active', 'trialing', 'scheduled_cancel', 'past_due')
  order by s.status_priority, s.provider_event_at desc
  limit 1;
  if not found then
    raise exception 'You have no plan to switch. Pick a plan first.' using errcode = 'P0002';
  end if;
  if v_sub."interval" <> 'month' or v_sub.product_id = v_target.creem_product_id then
    raise exception 'You are already on a prepaid plan.' using errcode = '22023';
  end if;
  if v_sub.status <> 'active' then
    -- A trial, a card that failed or a cancellation already scheduled: Creem would charge or revive it mid-state.
    raise exception 'Your plan cannot be switched right now. Open Manage billing to sort it out first.' using errcode = 'P0001';
  end if;
  return query select v_sub.subscription_id, v_target.creem_product_id;
end;
$$;
revoke all on function public.billing_switch_target(text) from public, anon;
grant execute on function public.billing_switch_target(text) to authenticated;

-- Lists the 3-month product (run once per environment with its Creem id): the monthly plan's credits each month, sorted
-- first so every offer opens on it, and the annual plan taken off sale. A rerun with the same product is a no-op.
create or replace function public.billing_catalog_put_quarterly(p_product_id text, p_price_cents integer default 14700)
returns public.billing_catalog
language plpgsql security definer
set search_path to ''
as $_$
declare
  v_row public.billing_catalog;
  v_credits integer;
begin
  if p_product_id is null or p_product_id !~ '^prod_[A-Za-z0-9]{4,64}$' then
    raise exception 'Give the Creem product id (prod_…).' using errcode = '22023';
  end if;
  if p_price_cents is null or p_price_cents < 100 or p_price_cents > 1000000 then
    raise exception 'The price is in cents, between 100 and 1,000,000.' using errcode = '22023';
  end if;
  select * into v_row from public.billing_catalog where creem_product_id = p_product_id;
  if found then
    if v_row.kind <> 'plan' or v_row."interval" <> 'quarter' or v_row.price_cents <> p_price_cents then
      raise exception 'That product is already listed as something else. A price change needs a new Creem product.'
        using errcode = '22023';
    end if;
    update public.billing_catalog set on_sale = true where creem_product_id = p_product_id returning * into v_row;
    update public.billing_catalog set on_sale = false where kind = 'plan' and "interval" = 'year' and on_sale;
    return v_row;
  end if;

  select c.credits into v_credits from public.billing_catalog c
  where c.kind = 'plan' and c."interval" = 'month' and c.on_sale
  order by c.sort limit 1;
  if v_credits is null then
    raise exception 'List the monthly plan first: the 3-month plan grants the same credits each month.' using errcode = '55000';
  end if;

  update public.billing_catalog
  set on_sale = false, slug = left('quarterly-' || creem_product_id, 100)
  where kind = 'plan' and "interval" = 'quarter' and slug = 'quarterly';
  update public.billing_catalog set on_sale = false where kind = 'plan' and "interval" = 'year' and on_sale;

  insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, "interval", on_sale, sort)
  values (p_product_id, 'quarterly', 'plan', 'creator', v_credits, p_price_cents, 'quarter', true, 5)
  returning * into v_row;
  return v_row;
end;
$_$;
revoke all on function public.billing_catalog_put_quarterly(text, integer) from public, anon, authenticated;
