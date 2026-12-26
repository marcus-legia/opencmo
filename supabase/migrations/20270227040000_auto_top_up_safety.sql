-- Automatic top-ups: whose card, and when never to charge it (review of 20270227030000, before the feature is shown).
--
--   1. A refund or a dispute turns them off. The credits taken back would drop the balance under the line, and the hourly
--      run would charge the person who just got their money back.
--   2. An account being deleted is never charged.
--   3. Only the founder's own card: the payment must come from a Creem customer with the account's email. Someone else
--      may pay a top-up for them, and never agreed to a second one.
--   4. A stop Creem tells us about lasts until the next payment by card.
--   5. The answer to "may we charge" is read again right before each request (`auto_topup_begin`): the run may hold a list
--      that is minutes old.
--   6. A request that may have gone through keeps counting: turning top-ups off and on again cannot make a second charge
--      the same day. The day starts at Creem's answer, and nothing new is charged while the credits of the last charge
--      have not arrived.
--   7. The month's limit counts a charge in the month Creem took it, not the one we asked in.

alter table public.creem_transactions add column own_customer boolean not null default false;
comment on column public.creem_transactions.own_customer is 'The Creem customer had the account''s own email when it paid.';
alter table public.creem_customers add column card_stopped_at timestamptz;
alter table public.auto_topup_charges add column sent_at timestamptz;
alter table public.auto_topup_charges drop constraint auto_topup_charges_state_check;
alter table public.auto_topup_charges add constraint auto_topup_charges_state_check
  check (state in ('pending', 'charged', 'failed', 'cancelled'));

-- `or replace`: one `supabase` run applies many migrations in one session, and an earlier one leaves its helper there.
create or replace function pg_temp.patch(p_name text, p_from text, p_to text) returns void
language plpgsql as $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(oid) into strict v_def from pg_proc
  where pronamespace = 'public'::regnamespace and proname = p_name;
  v_new := replace(v_def, p_from, p_to);
  if v_new = v_def then
    raise exception 'patch: % has no %', p_name, p_from;
  end if;
  execute v_new;
end;
$$;

select pg_temp.patch('process_creem_event',
  $p$(transaction_id,order_id,customer_id,user_id,product_id,amount,currency,paid_at)$p$,
  $p$(transaction_id,order_id,customer_id,user_id,product_id,amount,currency,own_customer,paid_at)$p$);
select pg_temp.patch('process_creem_event',
  $p$v_product,v_amount,p_object#>>'{order,currency}',p_event_at)$p$,
  $p$v_product,v_amount,p_object#>>'{order,currency}',
    exists(select 1 from public.profiles p where p.id=v_user and lower(p.email)=lower(v_email)),p_event_at)$p$);

/** The Creem customer whose card may be charged: the founder's own, from the last top-up that was not refunded, unless Creem stopped it since. */
create or replace function public.saved_card_customer(p_user uuid) returns text
    language sql stable security definer
    set search_path to ''
    as $$
  select t.customer_id
  from public.creem_transactions t
  join public.billing_catalog b on b.creem_product_id = t.product_id
  left join public.creem_customers c on c.customer_id = t.customer_id
  where t.user_id = p_user and t.own_customer and t.amount > 0 and t.refunded_amount < t.amount
    and b.kind = 'pack' and t.paid_at >= b.saves_card_since
    and (c.card_stopped_at is null or t.paid_at > c.card_stopped_at)
  order by t.paid_at desc limit 1;
$$;

/** What automatic top-ups took, or may be taking, this calendar month (UTC), in cents before tax. */
create or replace function public.auto_topup_month(p_user uuid) returns integer
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(sum(c.cents), 0)::integer from public.auto_topup_charges c
  where c.user_id = p_user
    and (c.state = 'pending' or ((c.state = 'charged' or (c.state = 'cancelled' and c.sent_at is not null))
      and greatest(c.created_at, c.settled_at) >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'));
$$;

/** Turns them off, and drops a charge Creem has not confirmed. One that was already sent keeps its row, and still counts. */
create function public.auto_topup_stop(p_user uuid, p_reason text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  update public.auto_topups t set enabled = false, stopped = p_reason, updated_at = now() where t.user_id = p_user and t.enabled;
  update public.auto_topup_charges c set state = 'cancelled', settled_at = now()
  where c.user_id = p_user and c.state = 'pending' and c.charge_id is null;
end;
$$;

create function public.auto_topup_stop_on_refund() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  perform public.auto_topup_stop(new.user_id, 'refunded');
  return null;
end;
$$;
create trigger auto_topup_stop_on_refund after update of refunded_amount on public.creem_transactions
  for each row when (new.user_id is not null and new.refunded_amount > old.refunded_amount)
  execute function public.auto_topup_stop_on_refund();

create function public.auto_topup_stop_on_deletion() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  perform public.auto_topup_stop(new.user_id, null);
  return null;
end;
$$;
create trigger auto_topup_stop_on_deletion after insert or update on public.account_deletions
  for each row when (new.done_at is null)
  execute function public.auto_topup_stop_on_deletion();

select pg_temp.patch('set_auto_topup', $p$    update public.auto_topups set enabled = false, stopped = null, updated_at = now() where user_id = v_user;
    -- A charge Creem has not taken yet must not be sent after the founder said stop. If it did go through and only the
    -- answer was lost, the credits still arrive with its payment.
    delete from public.auto_topup_charges where user_id = v_user and state = 'pending' and charge_id is null;
$p$, $p$    perform public.auto_topup_stop(v_user, null);
    update public.auto_topups set stopped = null where user_id = v_user and stopped is not null;
$p$);
select pg_temp.patch('set_auto_topup', 'Add credits once by card first. That payment saves the card.',
  'Add credits once by card first, with the email of this account. That payment saves the card.');

/** True when nothing was charged for a day, and the last charge's credits are here: the balance says the truth again. */
create function public.auto_topup_ready(p_user uuid, p_except uuid default null) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select not exists (
      select 1 from public.auto_topup_charges c
      where c.user_id = p_user and c.id is distinct from p_except
        and (c.state = 'pending' or ((c.state <> 'cancelled' or c.sent_at is not null)
          and greatest(c.created_at, c.settled_at) > now() - interval '1 day')))
    and not exists (
      select 1 from (
        select * from public.auto_topup_charges c where c.user_id = p_user and c.state = 'charged'
        order by c.created_at desc limit 1) last
      where not exists (select 1 from public.creem_transactions t where t.user_id = p_user
        and (t.order_id = last.order_id or t.paid_at >= last.created_at)))
    and not exists (select 1 from public.account_deletions d where d.user_id = p_user and d.done_at is null);
$$;

create or replace function public.auto_topups_claim(p_limit integer default 50)
    returns table (id uuid, user_id uuid, customer_id text, product_id text, cents integer, charge_id text)
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  a record;
  v_customer text;
  v_product text;
begin
  -- Undecided for most of a day: Creem may not remember our key much longer, and the same request would then be a new
  -- charge. If it did go through, its payment brings the credits.
  update public.auto_topup_charges c set state = 'cancelled', settled_at = now()
  where c.state = 'pending' and c.charge_id is null and c.created_at < now() - interval '20 hours';
  for a in
    select t.* from public.auto_topups t
    where t.enabled and public.auto_topup_ready(t.user_id)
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
      perform public.auto_topup_stop(a.user_id, 'unavailable');
      continue;
    end if;
    insert into public.auto_topup_charges as c (user_id, customer_id, product_id, cents)
    values (a.user_id, v_customer, v_product, a.dollars * 100)
    on conflict do nothing;
  end loop;
  -- New ones first: a charge Creem never settles must not keep the others waiting.
  return query select c.id, c.user_id, c.customer_id, c.product_id, c.cents, c.charge_id
    from public.auto_topup_charges c where c.state = 'pending' order by (c.charge_id is not null), c.created_at
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

/**
 * Asked right before a charge is sent: true, and marked as sent, only if every condition still holds. Otherwise the charge
 * is dropped. One already sent may be asked about again with the same key even when its credits lifted the balance.
 */
create function public.auto_topup_begin(p_id uuid) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.auto_topup_charges%rowtype;
  a public.auto_topups%rowtype;
begin
  -- The settings first, as everywhere else, so a stop and a charge wait for each other.
  select t.* into a from public.auto_topups t
    where t.user_id = (select x.user_id from public.auto_topup_charges x where x.id = p_id) for update;
  select * into c from public.auto_topup_charges x where x.id = p_id for update;
  if c.id is null or c.state <> 'pending' or c.charge_id is not null then
    return false;
  end if;
  if a.enabled and c.cents = a.dollars * 100
    and public.auto_topup_ready(c.user_id, c.id)
    and public.saved_card_customer(c.user_id) is not distinct from c.customer_id
    and public.auto_topup_month(c.user_id) <= a.monthly_cap * 100
    and (c.sent_at is not null or public.credit_spendable(c.user_id) < a.below * 1000)
  then
    update public.auto_topup_charges x set sent_at = coalesce(x.sent_at, now()) where x.id = p_id;
    return true;
  end if;
  update public.auto_topup_charges x set state = 'cancelled', settled_at = now() where x.id = p_id;
  return false;
end;
$$;

-- An answer that comes after a stop: a charge that went through is written down, anything else changes nothing.
select pg_temp.patch('auto_topup_settle', $p$c.id = p_id and c.state = 'pending'$p$,
  $p$c.id = p_id and (c.state = 'pending' or (c.state = 'cancelled' and p_state = 'charged'))$p$);
select pg_temp.patch('auto_topup_news_claim', $p$c.state <> 'pending'$p$, $p$c.state in ('charged', 'failed')$p$);

/** Creem's `saved_card_consent.revoked`: the card may not be charged until the customer pays with one again. */
drop function public.auto_topup_revoked(text);
create function public.auto_topup_revoked(p_customer text, p_at timestamptz default now()) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  v_users uuid[];
begin
  select array_agg(t.user_id) into v_users from public.auto_topups t
  where t.enabled and public.saved_card_customer(t.user_id) = p_customer;
  update public.creem_customers c set card_stopped_at = greatest(c.card_stopped_at, p_at) where c.customer_id = p_customer;
  -- A payment made after the stop saved a card again: that one stays on.
  perform public.auto_topup_stop(u, 'consent_revoked') from unnest(v_users) u
  where public.saved_card_customer(u) is distinct from p_customer;
end;
$$;

revoke all on function public.auto_topup_stop(uuid, text), public.auto_topup_stop_on_refund(), public.auto_topup_stop_on_deletion(),
  public.auto_topup_ready(uuid, uuid), public.auto_topup_begin(uuid), public.auto_topup_revoked(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.auto_topup_begin(uuid), public.auto_topup_revoked(text, timestamptz) to service_role;

drop function pg_temp.patch(text, text, text);
