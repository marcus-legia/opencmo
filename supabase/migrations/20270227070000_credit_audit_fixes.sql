-- Credit fixes from the audit of 2026-12-26: each of these was seen on a real database before it was fixed.
--
--   1. The radar reads websites in parallel, so it can find a few people more than it was asked for. They were charged past
--      what was held, and with little left the run could not be closed at all. The hold is now the most a run costs.
--   2. A person kept "unchecked" is checked again the next day, and was charged again. A person is charged once.
--   3. A run that ended after its credits were given back took them again.
--   4. An account disconnected and connected again on the same day was charged for that day twice.
--   5. Credits already held were asked for again above the reserve: a confirmed job could stop half way, and a video could
--      not be cancelled.
--   6. A top-up paid with a 100% discount code fell back to the demo when its credits ran out.

-- 1, 2, 3. The radar -----------------------------------------------------------------------------------------------------

alter table public.outreach_people add column billed_task uuid;
comment on column public.outreach_people.billed_task is 'The radar run this person was counted in for credits. Set once: a later run that checks them again charges nothing.';
update public.outreach_people set billed_task = task_id where task_id is not null and email is not null;

create or replace function public.outreach_radar_finish(p_task uuid, p_status text, p_detail jsonb) returns void
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare
  v_task public.tasks;
  v_found int;
  v_billed int;
begin
  if p_status not in ('enough', 'short') then
    raise exception 'A radar run ends enough or short.' using errcode = '22023';
  end if;
  select * into v_task from public.tasks where id = p_task and kind = 'outreach_radar';
  if not found then
    raise exception 'That radar run is no longer running.' using errcode = 'P0002';
  end if;
  select count(*) into v_found from public.outreach_people where task_id = p_task and email is not null
    and state in ('waiting', 'unchecked');
  -- Everyone this run found first, wherever the founder has moved them since. The free look counts too, so its people are
  -- never charged for later.
  update public.outreach_people set billed_task = p_task
  where task_id = p_task and email is not null and state <> 'dropped' and billed_task is null;
  select count(*) into v_billed from public.outreach_people where billed_task = p_task;
  -- The free look before the paywall held nothing.
  if coalesce(v_task.payload->>'preview', '') <> 'true' then
    perform public.lock_credit_owner(v_task.user_id);
    -- Never past what is held: the founder agreed to that much, and after a refund nothing is.
    perform public.credit_settle(v_task.user_id, 'outreach_radar', p_task,
      least(v_billed * public.outreach_radar_price(), greatest(public.credit_held('outreach_radar', p_task), 0)), 'Outreach radar');
  end if;
  update public.outreach_settings
  set status = p_status, updated_at = now(),
    preview_at = case when v_task.payload->>'preview' = 'true' then now() else preview_at end,
    status_detail = coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('found', v_found)
  where user_id = v_task.user_id and status <> 'off';
  perform public.outreach_drafts_start(v_task.user_id, '{}'::jsonb);
end;
$$;

-- 4. A day of an account is charged once ------------------------------------------------------------------------------------

/** Whether today's day is paid: by this row, or by the one it replaced when the founder connected the platform again. */
create function public.account_fee_paid(p_user uuid, p_ref uuid, p_kind text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists (
    select 1 from public.credit_ledger l
    where l.user_id = p_user and l.ref_kind = 'account_fee'
      and l.external_id like 'fee:' || p_kind || ':%:' || (now() at time zone 'utc')::date
      and (l.ref_id = p_ref or l.reason like (
        select public.schedule_platform_label(a.platform) from public.social_accounts a where a.id = p_ref and a.user_id = p_user
      ) || ' connected, %'));
$$;
revoke all on function public.account_fee_paid(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.account_fee_paid(uuid, uuid, text) to service_role;

create or replace function public.account_fee_take(p_user uuid, p_ref uuid, p_kind text, p_label text) returns boolean
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare
  v_price integer := public.work_price(p_kind);
begin
  if v_price = 0 then
    return true;
  end if;
  perform public.lock_credit_owner(p_user);
  if public.account_fee_paid(p_user, p_ref, p_kind) then
    return true;
  end if;
  -- The reserve is there for this: the fee reads the whole balance.
  if public.credit_balance(p_user) < v_price then
    return false;
  end if;
  insert into public.credit_ledger (user_id, delta, reason, ref_kind, ref_id, external_id)
  values (p_user, -v_price, p_label || ' connected, ' || to_char(now() at time zone 'utc', 'Mon FMDD'), 'account_fee', p_ref,
    -- Zernio's day is UTC.
    'fee:' || p_kind || ':' || p_ref || ':' || (now() at time zone 'utc')::date);
  return true;
end;
$$;

create or replace function public.account_fee_owed(p_user uuid, p_ref uuid, p_kind text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select public.credit_balance(p_user) < public.work_price(p_kind) and not public.account_fee_paid(p_user, p_ref, p_kind);
$$;

-- 5, 6. One line each --------------------------------------------------------------------------------------------------------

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

-- Both move credits that were already held, so they read the whole balance. `credit_hold` asks what is above the reserve.
select pg_temp.patch('credit_order_draw',
  'perform public.credit_hold(v_order.user_id, p_ref_kind, p_ref_id, p_amount, p_reason, p_job_id);',
  'perform public.credit_settle(v_order.user_id, p_ref_kind, p_ref_id, public.credit_held(p_ref_kind, p_ref_id) + p_amount, p_reason, p_job_id);');
select pg_temp.patch('cancel_job',
  $p$perform public.credit_hold(v_user, 'job_fee', p_job_id, 125, 'Cancelled while running', p_job_id);$p$,
  $p$perform public.credit_settle(v_user, 'job_fee', p_job_id, public.credit_held('job_fee', p_job_id) + 125, 'Cancelled while running', p_job_id);$p$);
-- When a run fails its credits come back, so its people were not paid for.
select pg_temp.patch('tasks_outreach_radar_end',
  $p$'Outreach radar did not finish');$p$,
  $p$'Outreach radar did not finish');
    update public.outreach_people set billed_task = null where billed_task = new.id;$p$);
-- A $0 payment that added credits is a top-up like any other: a discount code, or Creem's own test purchase.
select pg_temp.patch('recompute_plan', 't.amount > 0 and t.refunded_amount < t.amount',
  '(t.refunded_amount < t.amount or (t.amount = 0 and t.granted_credits > t.clawed_credits))');

drop function pg_temp.patch(text, text, text);

select public.recompute_plan(p.id) from public.profiles p
where p.plan = 'free' and exists (select 1 from public.creem_transactions t where t.user_id = p.id and t.amount = 0 and t.granted_credits > 0);
