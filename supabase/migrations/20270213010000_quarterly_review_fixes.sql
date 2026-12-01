-- Fixes from the review of the 3-month plan (#313):
-- 1. A switch from Monthly to a prepaid plan granted the new plan's credits on top of the month already paid: the
--    prorated payment now only tops the month up (`process_creem_event`).
-- 2. Listing a plan again could leave two prepaid rows on sale: listing one prepaid plan now retires every other
--    (`billing_catalog_put_quarterly`, `billing_catalog_put_annual`), and a re-listed row gets its slug back.
-- 3. The price is a required argument: prices live in `billing_catalog`, never in code.

create or replace function public.process_creem_event(p_event_id text, p_event_type text, p_event_at timestamp with time zone, p_object jsonb)
returns jsonb
language plpgsql security definer
set search_path to 'public'
as $_$
declare
 -- A customer is an object on checkouts and subscriptions, a bare id inside a transaction.
 v_customer text := coalesce(
   nullif(p_object#>>'{customer,id}',''),
   case when jsonb_typeof(p_object->'customer')='string' then nullif(p_object->>'customer','') end,
   nullif(p_object#>>'{transaction,customer}','')
 );
 v_email text := nullif(p_object#>>'{customer,email}','');
 -- Set by our checkout route. It decides the account: the email is what the buyer typed on Creem's page.
 v_external text := coalesce(
   nullif(p_object#>>'{metadata,user_id}',''),
   nullif(p_object#>>'{customer,metadata,user_id}',''),
   nullif(p_object#>>'{checkout,metadata,user_id}','')
 );
 v_external_user uuid; v_user uuid; v_link text; v_result jsonb; v_rows integer;
 v_product text := nullif(p_object#>>'{product,id}',''); v_stored_product text;
 v_catalog public.billing_catalog%rowtype;
 v_tran public.creem_transactions%rowtype;
 v_tran_id text; v_order_id text; v_amount bigint; v_currency text;
 v_sub_id text; v_status text; v_priority integer; v_plan text; v_interval text;
 v_granted integer := 0; v_clawed integer := 0; v_grant integer; v_prev_granted integer;
 v_refund bigint; v_target integer; v_balance integer; v_key text;
begin
 if coalesce(p_event_id,'')='' or p_event_at is null or jsonb_typeof(p_object) is distinct from 'object' then
  raise exception 'Invalid billing event.' using errcode='22023';
 end if;
 if p_event_type not in ('checkout.completed','subscription.paid','subscription.active','subscription.trialing',
   'subscription.update','subscription.past_due','subscription.unpaid','subscription.paused',
   'subscription.scheduled_cancel','subscription.canceled','subscription.expired','refund.created','dispute.created') then
  return jsonb_build_object('ok',true,'ignored',p_event_type);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('creem:event:'||p_event_id,0));
 select result into v_result from public.creem_webhook_receipts where event_id=p_event_id;
 if found then return v_result || jsonb_build_object('duplicate',true,'credits',0); end if;

 if p_event_type in ('refund.created','dispute.created') then
  v_tran_id := nullif(p_object#>>'{transaction,id}','');
  if v_tran_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
  select user_id,customer_id into v_user,v_customer from public.creem_transactions where transaction_id=v_tran_id;
  -- Raising answers 5xx, so Creem delivers it again: the payment's own event may simply not have arrived yet.
  if not found then raise exception 'Unknown billing transaction.' using errcode='22023'; end if;
  if v_user is null then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
  perform pg_advisory_xact_lock(hashtextextended('creem:customer:'||v_customer,0));
  select credit_balance into v_balance from public.profiles where id=v_user for update;
  if not found then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
  select * into v_tran from public.creem_transactions where transaction_id=v_tran_id for update;
  if p_event_type='refund.created' then
   v_refund := (p_object->>'refund_amount')::bigint;
   if v_refund is null or v_refund<0 then raise exception 'Invalid refund amount.' using errcode='22023'; end if;
   v_refund := least(v_tran.amount, v_tran.refunded_amount+v_refund);
   v_key := 'creem:refund:'||coalesce(nullif(p_object->>'id',''),p_event_id);
  else
   v_refund := v_tran.amount;
   v_key := 'creem:dispute:'||v_tran_id;
   raise warning 'creem: dispute on transaction % for user %', v_tran_id, v_user;
  end if;
  v_target := case when v_tran.amount>0 then (v_tran.granted_credits::numeric*v_refund/v_tran.amount)::integer else v_tran.granted_credits end;
  -- The balance never goes negative: spent credits stay spent, and Creem has already taken the money back.
  v_clawed := least(greatest(v_target-v_tran.clawed_credits,0), greatest(coalesce(v_balance,0),0));
  if v_clawed>0 then
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   values(v_user,-v_clawed,case when p_event_type='refund.created' then 'Refund' else 'Payment dispute' end,v_key)
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=0 then v_clawed:=0; end if;
  end if;
  update public.creem_transactions set refunded_amount=v_refund,clawed_credits=clawed_credits+v_clawed where transaction_id=v_tran_id;
  v_result := jsonb_build_object('ok',true,'credits',-v_clawed);
  insert into public.creem_webhook_receipts(event_id,event_type,occurred_at,user_id,result) values(p_event_id,p_event_type,p_event_at,v_user,v_result);
  return v_result;
 end if;

 if v_customer is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('creem:customer:'||v_customer,0));
 select user_id into v_user from public.creem_customers where customer_id=v_customer;
 if found then
  if v_user is null then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
  perform 1 from public.profiles where id=v_user for update;
  if not found then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
 else
  -- The regex guards the cast: a stray value would throw 22P02, which is a 5xx and a retry that can never succeed.
  if v_external ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
   select id,creem_customer_id into v_external_user,v_link from public.profiles where id=v_external::uuid for update;
   if found then v_user := v_external_user; end if;
  end if;
  if v_user is null then
   if v_email is null then return jsonb_build_object('ok',true,'skipped','no email on event'); end if;
   if (select count(*) from public.profiles where lower(email)=lower(v_email))<>1 then
    return jsonb_build_object('ok',true,'skipped','no matching account');
   end if;
   select id,creem_customer_id into v_user,v_link from public.profiles where lower(email)=lower(v_email) for update;
  end if;
  if v_link is not null and v_link<>v_customer then
   -- Matched by email, a second customer proves nothing. Matched by the id our checkout set, the payment is the
   -- account's: credit it, keep the first link, and map this customer so its later events find the account.
   if v_external_user is null then return jsonb_build_object('ok',true,'skipped','account already linked'); end if;
   raise warning 'creem: user % pays from customer %, account is linked to %', v_user, v_customer, v_link;
  else
   update public.profiles set creem_customer_id=v_customer where id=v_user;
  end if;
  insert into public.creem_customers(customer_id,user_id) values(v_customer,v_user) on conflict (customer_id) do nothing;
 end if;

 if v_product is not null then
  select * into v_catalog from public.billing_catalog where creem_product_id=v_product;
 end if;
 -- Money came in for a product we cannot map: 5xx, so Creem retries once the row exists.
 if v_catalog.creem_product_id is null and p_event_type in ('checkout.completed','subscription.paid') then
  raise exception 'Unknown billing product.' using errcode='22023';
 end if;

 if p_event_type='checkout.completed' then
  -- A subscription's first checkout only links the customer: `subscription.paid` grants, so credits come once.
  if v_catalog.kind='pack' then
   v_order_id := nullif(p_object#>>'{order,id}','');
   v_tran_id := nullif(p_object#>>'{order,transaction}','');
   if v_order_id is null or v_tran_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
   if exists(select 1 from public.creem_transactions where transaction_id=v_tran_id and user_id is distinct from v_user) then
    raise exception 'Purchase belongs to another account.' using errcode='22023';
   end if;
   v_amount := coalesce((p_object#>>'{order,amount_paid}')::bigint,(p_object#>>'{order,amount}')::bigint,0);
   insert into public.creem_transactions(transaction_id,order_id,customer_id,user_id,product_id,amount,currency,paid_at)
   values(v_tran_id,v_order_id,v_customer,v_user,v_product,v_amount,p_object#>>'{order,currency}',p_event_at)
   on conflict(transaction_id) do nothing;
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   values(v_user,v_catalog.credits,'Credit pack purchase','creem:order:'||v_order_id)
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=1 then
    v_granted := v_catalog.credits;
    update public.creem_transactions set granted_credits=granted_credits+v_granted where transaction_id=v_tran_id;
   end if;
  end if;
 else
  v_sub_id := nullif(p_object->>'id','');
  v_status := coalesce(nullif(p_object->>'status',''),substr(p_event_type,length('subscription.')+1));
  if v_sub_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
  if v_status not in ('active','trialing','paused','past_due','unpaid','scheduled_cancel','canceled','expired') then
   v_result := jsonb_build_object('ok',true,'skipped','unknown subscription status');
   insert into public.creem_webhook_receipts(event_id,event_type,occurred_at,user_id,result) values(p_event_id,p_event_type,p_event_at,v_user,v_result);
   return v_result;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('creem:subscription:'||v_sub_id,0));
  if exists(select 1 from public.creem_subscriptions where subscription_id=v_sub_id and (customer_id<>v_customer or user_id is distinct from v_user)) then
   raise exception 'Subscription belongs to another account.' using errcode='22023';
  end if;
  -- `into` clears its targets when no row is found, so the stored product goes through its own variable.
  select plan,interval,product_id into v_plan,v_interval,v_stored_product from public.creem_subscriptions where subscription_id=v_sub_id;
  v_product := coalesce(v_product,v_stored_product);
  if v_catalog.kind='plan' then v_plan:=v_catalog.plan_id; v_interval:=v_catalog.interval; end if;
  -- A retired or foreign product with no stored subscription has no entitlement to change.
  if v_plan is null or v_product is null then return jsonb_build_object('ok',true,'skipped','unmapped subscription product'); end if;
  v_priority := case v_status when 'active' then 0 when 'trialing' then 0 when 'scheduled_cancel' then 1 when 'past_due' then 1
    when 'unpaid' then 2 when 'paused' then 2 else 3 end;
  insert into public.creem_subscriptions(subscription_id,customer_id,user_id,product_id,plan,interval,status,current_period_end,provider_event_at,status_priority,event_id)
  values(v_sub_id,v_customer,v_user,v_product,v_plan,v_interval,v_status,(p_object->>'current_period_end_date')::timestamptz,p_event_at,v_priority,p_event_id)
  on conflict(subscription_id) do update set product_id=excluded.product_id,plan=excluded.plan,interval=excluded.interval,status=excluded.status,
   current_period_end=coalesce(excluded.current_period_end,creem_subscriptions.current_period_end),
   provider_event_at=excluded.provider_event_at,status_priority=excluded.status_priority,event_id=excluded.event_id
  where (excluded.provider_event_at,excluded.status_priority)>(creem_subscriptions.provider_event_at,creem_subscriptions.status_priority);

  if p_event_type='subscription.paid' then
   if v_catalog.kind is distinct from 'plan' then raise exception 'Invalid paid product.' using errcode='22023'; end if;
   v_tran_id := coalesce(nullif(p_object->>'last_transaction_id',''),nullif(p_object#>>'{last_transaction,id}',''));
   if v_tran_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
   if exists(select 1 from public.creem_transactions where transaction_id=v_tran_id and user_id is distinct from v_user) then
    raise exception 'Purchase belongs to another account.' using errcode='22023';
   end if;
   v_amount := coalesce((p_object#>>'{last_transaction,amount_paid}')::bigint,(p_object#>>'{last_transaction,amount}')::bigint,0);
   v_currency := p_object#>>'{last_transaction,currency}';
   v_order_id := nullif(p_object#>>'{last_transaction,order}','');
   insert into public.creem_transactions(transaction_id,order_id,customer_id,user_id,product_id,subscription_id,amount,currency,paid_at)
   values(v_tran_id,v_order_id,v_customer,v_user,v_product,v_sub_id,v_amount,v_currency,p_event_at)
   on conflict(transaction_id) do nothing;
   -- A free trial's start may arrive as a $0 payment (20270211010000): it grants the trial credits (the subscription
   -- trigger), never the plan's. The first real payment grants them.
   -- A switch from Monthly to a prepaid plan (review of #313): the month the monthly payment covered already has its
   -- credits, so the prorated charge only tops it up to the new plan's, never grants a second month. Read from the
   -- payment the subscription last granted, not from the stored product: `subscription.update` may land first.
   v_grant := v_catalog.credits;
   if exists(select 1 from public.creem_subscriptions where subscription_id=v_sub_id and current_transaction_id=v_tran_id) then
    -- This payment already granted (or topped up) its month: a second event for it changes nothing.
    v_grant := 0;
   elsif v_catalog."interval" <> 'month' then
    select greatest(t.granted_credits - t.clawed_credits, 0) into v_prev_granted
    from public.creem_subscriptions s
    join public.creem_transactions t on t.transaction_id = s.current_transaction_id
    join public.billing_catalog c on c.creem_product_id = t.product_id
    where s.subscription_id = v_sub_id and t.transaction_id <> v_tran_id and t.product_id <> v_product
      and c."interval" = 'month' and t.paid_at > p_event_at - interval '1 month';
    v_grant := greatest(v_catalog.credits - coalesce(v_prev_granted, 0), 0);
   end if;
   v_rows := 0;
   if v_status <> 'trialing' or v_amount > 0 then
    if v_grant > 0 then
     insert into public.credit_ledger(user_id,delta,reason,external_id)
     values(v_user,v_grant,'Plan payment','creem:tran:'||v_tran_id)
     on conflict(external_id) where external_id is not null do nothing;
     get diagnostics v_rows=row_count;
    elsif not exists(select 1 from public.creem_subscriptions where subscription_id=v_sub_id and current_transaction_id=v_tran_id) then
     -- Nothing to top up: the payment still starts the prepaid months.
     v_rows := 1;
    end if;
   end if;
   if v_rows=1 then
    v_granted := v_grant;
    update public.creem_transactions set granted_credits=granted_credits+v_granted where transaction_id=v_tran_id;
    update public.creem_subscriptions set current_transaction_id=v_tran_id,grant_anchor=p_event_at,grants_in_period=1 where subscription_id=v_sub_id;
   end if;
  end if;
  perform public.recompute_plan(v_user);
 end if;

 v_result := jsonb_build_object('ok',true,'credits',v_granted);
 insert into public.creem_webhook_receipts(event_id,event_type,occurred_at,user_id,result) values(p_event_id,p_event_type,p_event_at,v_user,v_result);
 return v_result;
end;
$_$;


drop function if exists public.billing_catalog_put_quarterly(text, integer);
create function public.billing_catalog_put_quarterly(p_product_id text, p_price_cents integer)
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
  else
    select c.credits into v_credits from public.billing_catalog c
    where c.kind = 'plan' and c."interval" = 'month' and c.on_sale
    order by c.sort limit 1;
    if v_credits is null then
      raise exception 'List the monthly plan first: the 3-month plan grants the same credits each month.' using errcode = '55000';
    end if;
  end if;

  -- One prepaid plan on sale: every other 3-month row and every year row stop being sold.
  update public.billing_catalog
  set on_sale = false, slug = case when slug = 'quarterly' then left('quarterly-' || creem_product_id, 100) else slug end
  where kind = 'plan' and "interval" = 'quarter' and creem_product_id <> p_product_id and (on_sale or slug = 'quarterly');
  update public.billing_catalog set on_sale = false where kind = 'plan' and "interval" = 'year' and on_sale;

  if v_row.creem_product_id is not null then
    update public.billing_catalog set on_sale = true, slug = 'quarterly' where creem_product_id = p_product_id returning * into v_row;
  else
    insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, "interval", on_sale, sort)
    values (p_product_id, 'quarterly', 'plan', 'creator', v_credits, p_price_cents, 'quarter', true, 5)
    returning * into v_row;
  end if;
  return v_row;
end;
$_$;
revoke all on function public.billing_catalog_put_quarterly(text, integer) from public, anon, authenticated;

drop function if exists public.billing_catalog_put_annual(text, integer);
create function public.billing_catalog_put_annual(p_product_id text, p_price_cents integer)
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
    if v_row.kind <> 'plan' or v_row."interval" <> 'year' or v_row.price_cents <> p_price_cents then
      raise exception 'That product is already listed as something else. A price change needs a new Creem product.'
        using errcode = '22023';
    end if;
  else
    select c.credits into v_credits from public.billing_catalog c
    where c.kind = 'plan' and c."interval" = 'month' and c.on_sale
    order by c.sort limit 1;
    if v_credits is null then
      raise exception 'List the monthly plan first: the annual plan grants the same credits each month.' using errcode = '55000';
    end if;
  end if;

  -- One prepaid plan on sale: every other year row and every 3-month row stop being sold.
  update public.billing_catalog
  set on_sale = false, slug = case when slug = 'annual' then left('annual-' || creem_product_id, 100) else slug end
  where kind = 'plan' and "interval" = 'year' and creem_product_id <> p_product_id and (on_sale or slug = 'annual');
  update public.billing_catalog set on_sale = false where kind = 'plan' and "interval" = 'quarter' and on_sale;

  if v_row.creem_product_id is not null then
    update public.billing_catalog set on_sale = true, slug = 'annual' where creem_product_id = p_product_id returning * into v_row;
  else
    insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, "interval", on_sale, sort)
    values (p_product_id, 'annual', 'plan', 'creator', v_credits, p_price_cents, 'year', true, 20)
    returning * into v_row;
  end if;
  return v_row;
end;
$_$;
revoke all on function public.billing_catalog_put_annual(text, integer) from public, anon, authenticated;
