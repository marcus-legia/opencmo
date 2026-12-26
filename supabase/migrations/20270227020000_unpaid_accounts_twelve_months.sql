-- An account that never paid is deleted 12 months after sign-up, not 30 days (owner, 2026-12-26).
--
-- The clock is still `retention_from` and a paid account is still never deleted (`account_is_paid`). Only the time
-- changes, so nobody is deleted sooner than before. The app shows the date in the last 30 days.

create or replace function public.purge_unpaid_accounts(p_limit integer DEFAULT 50) RETURNS SETOF uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  v_left integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'p_limit must be between 1 and 500.';
  end if;
  v_left := p_limit;

  for v_user in
    select d.user_id
    from public.account_deletions d
    where d.done_at is null and d.source = 'self'
      and exists (select 1 from auth.users u where u.id = d.user_id)
      -- Work still running (the worker holds a lease): leave it to the next cron run.
      and not exists (
        select 1 from public.tasks t
        where t.user_id = d.user_id and t.status in ('queued', 'running')
      )
    order by d.requested_at
    limit v_left
    for update of d skip locked
  loop
    -- A retry after a failed deleteUser must not count the account twice.
    if not exists (select 1 from public.account_deletions d where d.user_id = v_user and d.done_at is null and d.outcome_recorded) then
      perform public.record_signup_outcome(v_user, 'self');
      update public.account_deletions set outcome_recorded = true where user_id = v_user and done_at is null;
    end if;
    -- Files uploaded after the founder asked are queued too.
    perform public.account_purge_files(v_user);
    v_left := v_left - 1;
    return next v_user;
  end loop;

  if v_left < 1 then
    return;
  end if;

  for v_user in
    select p.id
    from public.profiles p
    where p.retention_from + interval '12 months' < now()
      and not public.account_is_paid(p.id)
      and not exists (
        select 1 from public.tasks t
        where t.user_id = p.id and t.status in ('queued', 'running')
      )
      -- An unpaid pick whose `deleteUser` failed is checked again here, so an account that paid since is kept.
      and not exists (
        select 1 from public.account_deletions d where d.user_id = p.id and d.done_at is null and d.source = 'self'
      )
    order by p.retention_from
    limit v_left
    for update of p skip locked
  loop
    if not exists (select 1 from public.account_deletions d where d.user_id = v_user and d.done_at is null and d.outcome_recorded) then
      perform public.record_signup_outcome(v_user, 'unpaid');
    end if;
    perform public.account_purge_files(v_user);
    insert into public.account_deletions (user_id, source, outcome_recorded) values (v_user, 'unpaid', true)
    on conflict (user_id) where done_at is null do update set outcome_recorded = true;
    return next v_user;
  end loop;
end;
$$;

create or replace function public.account_retention() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_from timestamptz;
begin
  if v_user is null then
    raise exception 'Sign in to continue.' using errcode = '42501';
  end if;
  if public.account_is_paid(v_user) then
    return jsonb_build_object('paid', true, 'delete_after', null);
  end if;
  select retention_from into v_from from public.profiles where id = v_user;
  return jsonb_build_object('paid', false, 'delete_after', coalesce(v_from, now()) + interval '12 months');
end;
$$;
