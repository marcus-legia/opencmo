-- Owner, 2026-11-29: approving a post never asks for a new time because the one Ferreto picked passed or was taken.
-- 1. `schedule_day_cap`: posts a day on a platform follow the founder's Post plan (Post > Plan, "How often"), capped by
--    the platform's safety cap in `schedule_rules()` (X 5). A plan of 0 for a platform keeps the safety cap, so a post
--    the founder writes by hand still gets a time.
-- 2. `schedule_pick_time` fills a day up to that cap, then moves to the next day.
-- 3. `schedule_take_proposal`: a time Ferreto picked that has passed, is taken or falls on a full day moves to the next
--    free one on approve. A time the founder picked is kept or asked about, as before.
-- 4. `post_refresh_proposals` (hourly) also re-picks a waiting card whose Ferreto-picked time was taken since.

create or replace function public.schedule_day_cap(p_user uuid, p_platform text) returns integer
  language sql stable security definer
  set search_path to 'public'
as $$
  select case
    when (public.schedule_rules()->'platforms'->p_platform->>'dailyCap') is null then null
    -- Through numeric: a saved plan can hold 3.0 (save_posting_plan accepts whole numbers in any form), and a cast
    -- straight to integer would raise inside the hourly refresh, which reads every founder's cap.
    when jsonb_typeof(p.posting_plan->'text'->p_platform) = 'number' and (p.posting_plan->'text'->>p_platform)::numeric >= 1
      then least((public.schedule_rules()->'platforms'->p_platform->>'dailyCap')::integer,
        least(trunc((p.posting_plan->'text'->>p_platform)::numeric), 1000)::integer)
    else (public.schedule_rules()->'platforms'->p_platform->>'dailyCap')::integer
  end
  from (select (select posting_plan from public.profiles where id = p_user) as posting_plan) p
$$;
revoke all on function public.schedule_day_cap(uuid, text) from public, anon, authenticated;
grant execute on function public.schedule_day_cap(uuid, text) to service_role;

-- Whether a waiting card's proposed time is no longer free: another post's slot within the gap, or its day full.
create or replace function public.post_proposal_taken(p_user uuid, p_item uuid, p_body jsonb) returns boolean
  language sql stable security definer
  set search_path to 'public'
as $$
  with p as (
    select public.post_proposed_at(p_body) as at, p_body->'proposed'->>'platform' as platform,
      make_interval(hours => (public.schedule_rules()->>'minGapHours')::integer) as gap
  )
  select p.at is not null and p.platform is not null and (
    exists (select 1 from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
      where s.user_id = p_user and s.platform = p.platform
        and s.status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
        and not (d.ref_kind = 'content_item' and d.ref_id = p_item)
        and s.publish_at > p.at - p.gap and s.publish_at < p.at + p.gap)
    or public.schedule_day_count(p_user, p.platform, p.at, null) >= public.schedule_day_cap(p_user, p.platform))
  from p
$$;
revoke all on function public.post_proposal_taken(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.post_proposal_taken(uuid, uuid, jsonb) to service_role;

create or replace function public.schedule_pick_time(p_user uuid, p_platform text, p_deliverable uuid, p_item uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules jsonb := public.schedule_rules();
  v_tz text := public.schedule_timezone(p_user);
  v_gap interval := make_interval(hours => (v_rules->>'minGapHours')::integer);
  v_earliest timestamptz := now() + make_interval(mins => (v_rules->>'leadMinutes')::integer);
  v_cap integer := public.schedule_day_cap(p_user, p_platform);
  v_today date := (now() at time zone v_tz)::date;
  v_times text[] := public.schedule_candidate_times(p_user, p_platform);
  v_parent uuid;
  v_day integer;
  v_time text;
  v_at timestamptz;
begin
  if v_cap is null then
    return null;
  end if;
  select c.parent_clip_id into v_parent
  from public.deliverables d join public.clips c on c.id = d.ref_id
  where d.id = p_deliverable and d.ref_kind = 'clip';
  for v_day in 0 .. (v_rules->>'horizonDays')::integer loop
    foreach v_time in array v_times loop
      v_at := ((v_today + v_day) + v_time::time) at time zone v_tz;
      continue when v_at < v_earliest;
      continue when exists (select 1 from public.schedule_slots
        where user_id = p_user and platform = p_platform
          and status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
          and publish_at > v_at - v_gap and publish_at < v_at + v_gap);
      continue when exists (select 1 from public.content_items c
        where c.user_id = p_user and c.department = 'post' and c.status = 'in_review'
          and c.id is distinct from p_item and c.body->'proposed'->>'platform' = p_platform
          and public.post_proposed_at(c.body) > v_at - v_gap and public.post_proposed_at(c.body) < v_at + v_gap);
      continue when public.schedule_day_count(p_user, p_platform, v_at, null) >= v_cap;
      continue when v_parent is not null and exists (select 1 from public.schedule_slots s
        join public.deliverables d on d.id = s.deliverable_id
        where s.user_id = p_user and s.platform = p_platform and d.ref_kind = 'clip' and d.ref_id = v_parent
          and s.status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
          and (s.publish_at at time zone v_tz)::date = (v_at at time zone v_tz)::date);
      return v_at;
    end loop;
  end loop;
  return null;
end;
$$;


create or replace function public.schedule_take_proposal(p_d public.deliverables, p_platform text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules jsonb := public.schedule_rules();
  v_item public.content_items;
  v_p jsonb;
  v_at timestamptz;
  v_gap interval := make_interval(hours => (v_rules->>'minGapHours')::integer);
  v_slot public.schedule_slots;
  v_snapshot jsonb;
  v_id uuid;
  v_gone constant text := 'The time you approved is no longer free. Pick a new one.';
  v_founder boolean;
  v_free boolean;
begin
  -- "I posted it" approves and marks the post posted at once: nothing is scheduled for it.
  if coalesce(current_setting('opencmo.posted_self', true), '') = 'on' then
    return 'none';
  end if;
  -- A rewrite for this platform was not on the post card (daily core drafts D4): the founder sees it on its own
  -- schedule card before it goes out, so this slot does not ride on the post's approval.
  if public.post_variant_text(p_d.ref_id, p_platform) is not null then
    return 'none';
  end if;
  -- The approved time is used once, for the post's first slot on the platform; a slot asked again later (missed,
  -- expired, a Retry past its window) gets a new time on a card, as before.
  if exists (select 1 from public.schedule_slots where deliverable_id = p_d.id and platform = p_platform) then
    return 'none';
  end if;
  select * into v_item from public.content_items where id = p_d.ref_id and user_id = p_d.user_id
    and public.post_schedules(status, p_d.id);
  if not found then
    return 'none';
  end if;
  v_p := public.post_proposal_snapshot(v_item.body);
  if v_p is null or v_p->>'platform' is distinct from p_platform then
    return 'none';
  end if;
  v_at := (v_p->>'at')::timestamptz;
  v_founder := v_item.body->'proposed'->>'picked' is not distinct from 'founder';
  -- The founder's own pick is kept next to another post (`schedule_change` keeps it too); the picked one is not.
  v_free := v_at >= now() + interval '1 minute'
    and (v_founder or not exists (select 1 from public.schedule_slots
        where user_id = p_d.user_id and platform = p_platform and deliverable_id <> p_d.id
          and status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
          and publish_at > v_at - v_gap and publish_at < v_at + v_gap))
    and public.schedule_day_count(p_d.user_id, p_platform, v_at, null)
        < case when v_founder then (v_rules->'platforms'->p_platform->>'dailyCap')::integer
               else public.schedule_day_cap(p_d.user_id, p_platform) end;
  if not v_free then
    -- A time the founder picked is theirs: ask again rather than move it.
    if v_founder then
      return case when v_at < now() + interval '1 minute' then 'The time you approved has passed. Pick a new one.' else v_gone end;
    end if;
    -- Owner, 2026-11-29: a time Ferreto picked that has passed, is taken or falls on a full day moves to the next free
    -- one (the next day when today is full) instead of asking the founder to pick.
    v_at := public.schedule_pick_time(p_d.user_id, p_platform, p_d.id, v_item.id);
    if v_at is null then
      return 'Your calendar has no free time on ' || public.schedule_platform_label(p_platform) || ' in the next two weeks. Pick a time.';
    end if;
  end if;
  -- Copy and open was approved, but an account is connected now: the founder decides again with the account.
  if v_p->>'mode' = 'intent' and exists (select 1 from public.social_accounts
      where user_id = p_d.user_id and platform = p_platform and status = 'connected') then
    return 'You connected ' || public.schedule_platform_label(p_platform) || ' since you approved it. Check the time and the account.';
  end if;
  v_slot.user_id := p_d.user_id;
  v_slot.deliverable_id := p_d.id;
  v_slot.platform := p_platform;
  v_slot.mode := v_p->>'mode';
  v_slot.account_id := case when v_slot.mode = 'publish' then (v_p->>'account_id')::uuid end;
  v_slot.options := '{}'::jsonb;
  if v_slot.mode = 'publish' and not exists (select 1 from public.social_accounts
      where id = v_slot.account_id and user_id = p_d.user_id and platform = p_platform) then
    return 'Reconnect your ' || public.schedule_platform_label(p_platform) || ' account first.';
  end if;
  begin
    perform public.schedule_ready_check(v_slot);
  exception when others then
    -- Its own words ("Reconnect your Threads account first."): the card shows why, not a time that is taken.
    return left(sqlerrm, 300);
  end;
  begin
    insert into public.schedule_slots (user_id, deliverable_id, platform, account_id, mode, publish_at, jitter_seconds,
      window_ends_at, options, status)
    values (v_slot.user_id, v_slot.deliverable_id, p_platform, v_slot.account_id, v_slot.mode, v_at, public.schedule_jitter(),
      v_at + make_interval(mins => (v_rules->>'windowMinutes')::integer), v_slot.options, 'waiting')
    returning * into v_slot;
  exception when unique_violation then
    return v_gone;
  end;
  -- The approval the firing checks (`schedule_approval_holds`): the slot as it is now, decided with the post card.
  v_snapshot := public.approval_snapshot('schedule_slot', v_slot.id);
  insert into public.approvals (user_id, kind, department, ref_kind, ref_id, snapshot, content_hash, post_at, account,
    status, decided_at, decided_via)
  values (v_slot.user_id, 'schedule', 'schedule', 'schedule_slot', v_slot.id, v_snapshot, public.approval_hash(v_snapshot),
    v_at, left(v_snapshot->>'handle', 100), 'approved', now(),
    coalesce(nullif(current_setting('opencmo.decided_via', true), ''), 'app'))
  returning id into v_id;
  update public.schedule_slots set approval_id = v_id, updated_at = now() where id = v_slot.id;
  return 'taken';
end;
$$;


create or replace function public.post_refresh_proposals(p_limit integer DEFAULT 500) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_lead interval := make_interval(mins => (public.schedule_rules()->>'leadMinutes')::integer);
  v_row record;
  v_new jsonb;
  v_n integer := 0;
begin
  for v_row in
    select c.id, c.user_id, c.platform from public.content_items c
    where c.department = 'post' and c.status = 'in_review'
      and (public.post_proposed_at(c.body) < now() + v_lead
        -- Owner, 2026-11-29: a time Ferreto picked that another post took since (or a day now full) is picked again,
        -- so the card shows the time it will really go out. A time the founder picked stays.
        or (c.body->'proposed'->>'picked' is distinct from 'founder' and public.post_proposal_taken(c.user_id, c.id, c.body)))
    order by public.post_proposed_at(c.body), c.id
    limit greatest(1, least(coalesce(p_limit, 500), 2000))
    for update of c skip locked
  loop
    begin
      v_new := public.post_proposal(v_row.user_id, v_row.platform, v_row.id);
    exception when others then
      -- A time is a convenience on the card: one founder's failure never stops the others' refresh.
      raise warning 'post proposal refresh for content item % failed: %', v_row.id, sqlerrm;
      v_new := null;
    end;
    -- A null proposal is stripped by the trigger, which then leaves the card without a time.
    update public.content_items set body = jsonb_set(body, '{proposed}', coalesce(v_new, 'null'::jsonb)), updated_at = now()
    where id = v_row.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

