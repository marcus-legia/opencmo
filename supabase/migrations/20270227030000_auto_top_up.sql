-- Payments, the rest of them (owner, 2026-12-26): the payments themselves on Billing, a word before the credits run
-- out, and automatic top-ups from the card Creem keeps.
--
-- Creem saves the card and charges it (docs.creem.io, "Card-on-file charges"); we never see a card number. Creem has to
-- turn this on for the store, and each top-up product needs "Auto top-ups" on. Until then
-- `billing_catalog.saves_card_since` is null everywhere and the app does not offer it. To offer it, on the day both are on:
--   update public.billing_catalog set saves_card_since = now() where kind = 'pack' and on_sale;
--
-- A charge is one row in `auto_topup_charges`, and its id is Creem's Idempotency-Key, so a retry never charges twice.
-- Credits are never granted here: they come from Creem's `checkout.completed`, like any other top-up.

alter table public.billing_catalog add column saves_card_since timestamptz;

create table public.auto_topups (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default false,
  -- What is bought, when, and the most in a calendar month (UTC), all in dollars.
  dollars integer not null check (dollars between 1 and 1000),
  below integer not null check (below between 1 and 100),
  monthly_cap integer not null check (monthly_cap between 1 and 2000),
  -- When the founder said yes to these three numbers.
  agreed_at timestamptz not null default now(),
  -- Why we turned it off; null when the founder did, or while it is on.
  stopped text check (char_length(stopped) <= 60),
  updated_at timestamptz not null default now(),
  check (monthly_cap >= dollars)
);

create table public.auto_topup_charges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  customer_id text not null,
  product_id text not null references public.billing_catalog (creem_product_id),
  cents integer not null check (cents > 0),
  state text not null default 'pending' check (state in ('pending', 'charged', 'failed')),
  charge_id text check (char_length(charge_id) <= 100),
  order_id text check (char_length(order_id) <= 100),
  reason text check (char_length(reason) <= 60),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  told_at timestamptz
);
create unique index auto_topup_charges_one_open on public.auto_topup_charges (user_id) where state = 'pending';
create index auto_topup_charges_user on public.auto_topup_charges (user_id, created_at desc);

-- When the founder was last told; a later top-up makes the next one due.
create table public.credit_notices (
  user_id uuid primary key references auth.users (id) on delete cascade,
  low_at timestamptz,
  out_at timestamptz
);

alter table public.auto_topups enable row level security;
alter table public.auto_topup_charges enable row level security;
alter table public.credit_notices enable row level security;
grant select, insert, update, delete on public.auto_topups, public.auto_topup_charges, public.credit_notices to service_role;

/** The Creem customer whose card can be charged: the last top-up bought since its product began to save cards. */
create function public.saved_card_customer(p_user uuid) returns text
    language sql stable security definer
    set search_path to ''
    as $$
  select t.customer_id
  from public.creem_transactions t
  join public.billing_catalog b on b.creem_product_id = t.product_id
  where t.user_id = p_user and t.amount > 0 and b.kind = 'pack' and t.paid_at >= b.saves_card_since
  order by t.paid_at desc limit 1;
$$;

/** What automatic top-ups took, or are taking, this calendar month (UTC), in cents before tax. */
create function public.auto_topup_month(p_user uuid) returns integer
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(sum(c.cents), 0)::integer from public.auto_topup_charges c
  where c.user_id = p_user and c.state in ('pending', 'charged')
    and c.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
$$;

/** Billing's own numbers: the payments, and the automatic top-up as it stands. */
create function public.my_payments() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_user uuid := public.require_user();
begin
  return jsonb_build_object(
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.transaction_id, 'at', p.paid_at, 'cents', p.amount,
        'currency', coalesce(p.currency, 'USD'), 'refunded', p.refunded_amount, 'auto', p.auto) order by p.paid_at desc), '[]')
      from (
        select t.transaction_id, t.paid_at, t.amount, t.currency, t.refunded_amount,
          exists (select 1 from public.auto_topup_charges c where c.user_id = v_user and c.order_id = t.order_id) as auto
        from public.creem_transactions t where t.user_id = v_user and t.amount > 0
        order by t.paid_at desc limit 100
      ) p),
    'auto', (
      select jsonb_build_object(
        'available', exists (select 1 from public.billing_catalog b where b.kind = 'pack' and b.on_sale and b.saves_card_since is not null),
        'card', public.saved_card_customer(v_user) is not null,
        'enabled', coalesce(a.enabled, false),
        'dollars', a.dollars, 'below', a.below, 'cap', a.monthly_cap, 'stopped', a.stopped,
        'month', public.auto_topup_month(v_user),
        'amounts', (select coalesce(jsonb_agg(b.price_cents / 100 order by b.price_cents), '[]') from public.billing_catalog b
          where b.kind = 'pack' and b.on_sale and b.saves_card_since is not null))
      from (select 1) one left join public.auto_topups a on a.user_id = v_user));
end;
$$;

create function public.set_auto_topup(p_enabled boolean, p_dollars integer, p_below integer, p_monthly_cap integer) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  v_user uuid := public.require_user();
begin
  if p_enabled is null then
    raise exception 'Say whether it is on.' using errcode = '22023';
  end if;
  -- Turning it off always works.
  if not p_enabled then
    update public.auto_topups set enabled = false, stopped = null, updated_at = now() where user_id = v_user;
    -- A charge Creem has not taken yet must not be sent after the founder said stop. If it did go through and only the
    -- answer was lost, the credits still arrive with its payment.
    delete from public.auto_topup_charges where user_id = v_user and state = 'pending' and charge_id is null;
    return;
  end if;
  perform public.cmo_require_paid(v_user);
  if not exists (select 1 from public.billing_catalog b
    where b.kind = 'pack' and b.on_sale and b.saves_card_since is not null and b.price_cents = p_dollars * 100) then
    raise exception 'Automatic top-ups are not available for this amount.' using errcode = '22023';
  end if;
  if p_below is null or p_below not between 1 and 100 then
    raise exception 'Choose a balance between $1 and $100.' using errcode = '22023';
  end if;
  if p_monthly_cap is null or p_monthly_cap not between p_dollars and 2000 then
    raise exception 'The most in a month is between one top-up and $2,000.' using errcode = '22023';
  end if;
  if public.saved_card_customer(v_user) is null then
    raise exception 'Add credits once by card first. That payment saves the card.' using errcode = 'P0001';
  end if;
  insert into public.auto_topups (user_id, enabled, dollars, below, monthly_cap)
  values (v_user, true, p_dollars, p_below, p_monthly_cap)
  on conflict (user_id) do update set enabled = true, dollars = excluded.dollars, below = excluded.below,
    monthly_cap = excluded.monthly_cap, agreed_at = now(), stopped = null, updated_at = now();
end;
$$;

/**
 * The charges to make or to ask about now: a new one for each account under its line, and every one still open. One
 * new charge a day at most, and never past the month's cap.
 */
create function public.auto_topups_claim(p_limit integer default 50)
    returns table (id uuid, user_id uuid, customer_id text, product_id text, cents integer, charge_id text)
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  a record;
  v_customer text;
  v_product text;
begin
  for a in
    select t.* from public.auto_topups t
    where t.enabled
      and not exists (select 1 from public.auto_topup_charges c where c.user_id = t.user_id
        and (c.state = 'pending' or c.created_at > now() - interval '1 day'))
    order by t.updated_at
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    for update of t skip locked
  loop
    continue when public.credit_spendable(a.user_id) >= a.below * 1000
      or public.auto_topup_month(a.user_id) + a.dollars * 100 > a.monthly_cap * 100;
    v_customer := public.saved_card_customer(a.user_id);
    select b.creem_product_id into v_product from public.billing_catalog b
      where b.kind = 'pack' and b.on_sale and b.saves_card_since is not null and b.price_cents = a.dollars * 100;
    if v_customer is null or v_product is null then
      update public.auto_topups t set enabled = false, stopped = 'unavailable', updated_at = now() where t.user_id = a.user_id;
      continue;
    end if;
    insert into public.auto_topup_charges (user_id, customer_id, product_id, cents)
    values (a.user_id, v_customer, v_product, a.dollars * 100);
  end loop;
  return query select c.id, c.user_id, c.customer_id, c.product_id, c.cents, c.charge_id
    from public.auto_topup_charges c where c.state = 'pending' order by c.created_at
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

/** What Creem answered. A charge that failed turns the automatic top-up off: the card is not tried again. */
create function public.auto_topup_settle(p_id uuid, p_state text, p_charge_id text default null, p_order_id text default null, p_reason text default null)
    returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  v_user uuid;
begin
  if p_state is null or p_state not in ('pending', 'charged', 'failed') then
    raise exception 'Unknown charge state.' using errcode = '22023';
  end if;
  update public.auto_topup_charges c set state = p_state, charge_id = coalesce(p_charge_id, c.charge_id),
    order_id = coalesce(p_order_id, c.order_id), reason = left(p_reason, 60),
    settled_at = case when p_state = 'pending' then null else now() end
  where c.id = p_id and c.state = 'pending'
  returning c.user_id into v_user;
  if v_user is not null and p_state = 'failed' then
    update public.auto_topups t set enabled = false, stopped = left(coalesce(p_reason, 'failed'), 60), updated_at = now() where t.user_id = v_user;
  end if;
end;
$$;

/** Creem's `saved_card_consent.revoked`: the customer asked Creem to stop, so nothing more is charged. */
create function public.auto_topup_revoked(p_customer text) returns void
    language sql security definer
    set search_path to ''
    as $$
  update public.auto_topups t set enabled = false, stopped = 'consent_revoked', updated_at = now()
  where t.enabled and public.saved_card_customer(t.user_id) = p_customer;
  delete from public.auto_topup_charges where customer_id = p_customer and state = 'pending' and charge_id is null;
$$;

/** Settled charges the founder was not told about yet, each handed out once. */
create function public.auto_topup_news_claim(p_limit integer default 50)
    returns table (id uuid, user_id uuid, email text, state text, cents integer)
    language sql security definer
    set search_path to ''
    as $$
  with due as (
    select c.id from public.auto_topup_charges c
    where c.state <> 'pending' and c.told_at is null and c.settled_at > now() - interval '3 days'
    order by c.settled_at limit greatest(1, least(coalesce(p_limit, 50), 200))
    for update skip locked
  ), taken as (
    update public.auto_topup_charges c set told_at = now() from due where c.id = due.id returning c.*
  )
  select t.id, t.user_id, p.email, t.state, t.cents from taken t join public.profiles p on p.id = t.user_id;
$$;

create function public.auto_topup_news_release(p_id uuid) returns void
    language sql security definer
    set search_path to ''
    as $$ update public.auto_topup_charges set told_at = null where id = p_id $$;

/**
 * Who to tell that credits are low (under three days at the last week's pace) or gone. Once each until the next
 * top-up. An account with automatic top-ups on is told only when it is out anyway: its card or its cap is in the way.
 */
create function public.credit_notices_claim(p_limit integer default 50)
    returns table (user_id uuid, email text, kind text, spendable integer, days integer)
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r record;
  v_spendable integer;
  v_daily numeric;
  v_kind text;
  v_left integer := greatest(1, least(coalesce(p_limit, 50), 200));
begin
  for r in
    select p.id, p.email, topup.at as topped_up, n.low_at, n.out_at,
      coalesce((select a.enabled from public.auto_topups a where a.user_id = p.id), false) as auto
    from public.profiles p
    -- Only accounts that bought credits: an old plan has its own emails, and a demo never had any to lose.
    cross join lateral (select max(l.created_at) as at from public.credit_ledger l
      where l.user_id = p.id and l.external_id like 'creem:order:%') topup
    left join public.credit_notices n on n.user_id = p.id
    where topup.at is not null and p.email is not null
      and (n.out_at is null or n.out_at < topup.at)
      and exists (select 1 from public.credit_ledger l where l.user_id = p.id and l.delta < 0 and l.created_at > now() - interval '3 days')
  loop
    exit when v_left < 1;
    v_spendable := public.credit_spendable(r.id);
    select greatest(0, -sum(l.delta)) / greatest(1, least(7, extract(epoch from now() - min(l.created_at)) / 86400))
      into v_daily from public.credit_ledger l
      where l.user_id = r.id and l.ref_kind is not null and l.created_at > now() - interval '7 days';
    v_kind := case
      when v_spendable < public.work_price('post_draft') then 'out'
      when not r.auto and v_daily > 0 and v_spendable < v_daily * 3 and (r.low_at is null or r.low_at < r.topped_up) then 'low' end;
    continue when v_kind is null;
    insert into public.credit_notices as n (user_id, low_at, out_at)
    values (r.id, now(), case when v_kind = 'out' then now() end)
    on conflict on constraint credit_notices_pkey do update set low_at = now(), out_at = coalesce(excluded.out_at, n.out_at);
    v_left := v_left - 1;
    user_id := r.id; email := r.email; kind := v_kind; spendable := v_spendable;
    days := case when v_kind = 'low' then greatest(1, floor(v_spendable / v_daily))::integer end;
    return next;
  end loop;
end;
$$;

create function public.credit_notice_release(p_user uuid, p_kind text) returns void
    language sql security definer
    set search_path to ''
    as $$
  update public.credit_notices set low_at = case when p_kind = 'low' then null else low_at end,
    out_at = case when p_kind = 'out' then null else out_at end where user_id = p_user;
$$;

revoke all on function public.saved_card_customer(uuid), public.auto_topup_month(uuid), public.my_payments(),
  public.set_auto_topup(boolean, integer, integer, integer), public.auto_topups_claim(integer),
  public.auto_topup_settle(uuid, text, text, text, text), public.auto_topup_revoked(text),
  public.auto_topup_news_claim(integer), public.auto_topup_news_release(uuid),
  public.credit_notices_claim(integer), public.credit_notice_release(uuid, text) from public, anon, authenticated;
grant execute on function public.my_payments(), public.set_auto_topup(boolean, integer, integer, integer) to authenticated;
grant execute on function public.auto_topups_claim(integer), public.auto_topup_settle(uuid, text, text, text, text),
  public.auto_topup_revoked(text), public.auto_topup_news_claim(integer), public.auto_topup_news_release(uuid),
  public.credit_notices_claim(integer), public.credit_notice_release(uuid, text) to service_role;
