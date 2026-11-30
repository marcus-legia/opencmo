-- Owner, 2026-11-30: the posts a day in the Post plan are the only cap. Approving is no longer counted (the 10
-- approvals per platform in 24 hours of 20270209010000 refused a founder approving several days ahead); a full day sends
-- the post to the next free one (20270209020000). X takes up to 10 posts a day (was 5), at ten default times 90 minutes
-- apart, so X's own gap is 90 minutes; the other platforms keep 3 hours and their caps.

create or replace function public.schedule_rules() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select '{"minGapHours": 3, "windowMinutes": 15, "leadMinutes": 30, "horizonDays": 14, "maxProposals": 3, "jitterSeconds": 240, "platforms": {"x": {"times": ["08:00", "09:30", "11:00", "12:30", "14:00", "15:30", "17:00", "18:30", "20:00", "21:30"], "dailyCap": 10, "minGapMinutes": 90}, "threads": {"times": ["09:00", "12:00"], "dailyCap": 2}, "linkedin": {"times": ["16:00"], "dailyCap": 1}, "facebook": {"times": ["09:00", "13:00"], "dailyCap": 2}, "tiktok": {"times": ["09:00", "13:00"], "dailyCap": 2}, "instagram": {"times": ["09:00"], "dailyCap": 1}, "youtube": {"times": ["16:00", "19:00"], "dailyCap": 2}}}'::jsonb $$;

-- The least time between two posts on one platform: the platform's own gap when it has one, else the shared one.
create or replace function public.schedule_gap(p_platform text) returns interval
    language sql immutable
    set search_path to 'public'
    as $$ select make_interval(mins => coalesce((public.schedule_rules()->'platforms'->p_platform->>'minGapMinutes')::integer,
                                               (public.schedule_rules()->>'minGapHours')::integer * 60)) $$;
revoke all on function public.schedule_gap(text) from public, anon, authenticated;

create or replace function public.post_proposal_taken(p_user uuid, p_item uuid, p_body jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with p as (
    select public.post_proposed_at(p_body) as at, p_body->'proposed'->>'platform' as platform,
      public.schedule_gap(p_body->'proposed'->>'platform') as gap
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

create or replace function public.schedule_pick_time(p_user uuid, p_platform text, p_deliverable uuid, p_item uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules jsonb := public.schedule_rules();
  v_tz text := public.schedule_timezone(p_user);
  v_gap interval := public.schedule_gap(p_platform);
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
  v_gap interval := public.schedule_gap(p_platform);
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

create or replace function public.save_posting_plan(p_plan jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_key text;
  v_val jsonb;
  v_slots jsonb[];
  v_n integer;
  v_most integer;
  v_old_text jsonb;
begin
  if p_plan is null or jsonb_typeof(p_plan) <> 'object'
     or jsonb_typeof(p_plan->'text') is distinct from 'object' or jsonb_typeof(p_plan->'video') is distinct from 'object'
     or (select count(*) from jsonb_object_keys(p_plan)) <> 2 then
    raise exception 'The posting plan needs a text and a video section.' using errcode = '22023';
  end if;

  if (select array_agg(k order by k) from jsonb_object_keys(p_plan->'text') k) is distinct from array['facebook', 'linkedin', 'threads', 'x'] then
    raise exception 'Posts a day are set for X, Threads, LinkedIn and Facebook.' using errcode = '22023';
  end if;
  -- X takes up to 10 posts a day (owner, 2026-11-30), the others up to 3 (posting-plan.ts `TEXT_MAX`).
  for v_key, v_val in select * from jsonb_each(p_plan->'text') loop
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and (case when v_key = 'x' then 10 else 3 end) then
      raise exception 'X takes 0 to 10 posts a day; the others 0 to 3.' using errcode = '22023';
    end if;
  end loop;

  if (select array_agg(k order by k) from jsonb_object_keys(p_plan->'video') k) is distinct from array['instagram', 'tiktok', 'youtube'] then
    raise exception 'Videos a week are set for TikTok, Instagram and YouTube.' using errcode = '22023';
  end if;
  for v_key, v_val in select * from jsonb_each(p_plan->'video') loop
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and 7 then
      raise exception 'Videos a week must be between 0 and 7.' using errcode = '22023';
    end if;
  end loop;

  select posting_plan->'text' into v_old_text from public.profiles where id = v_user for update;
  update public.profiles set posting_plan = p_plan where id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  if v_old_text is not distinct from p_plan->'text' then
    return p_plan;
  end if;

  -- The day's slots as `dayTargets` builds them: slot i goes to every platform (in X, Threads, LinkedIn order) whose
  -- count is above i.
  v_most := greatest((p_plan->'text'->>'x')::int, (p_plan->'text'->>'threads')::int, (p_plan->'text'->>'linkedin')::int,
    (p_plan->'text'->>'facebook')::int);
  v_slots := array(
    select (select jsonb_agg(p order by o) from unnest(array['x', 'threads', 'linkedin', 'facebook']) with ordinality as u(p, o)
            where (p_plan->'text'->>p)::int > i)
    from generate_series(0, v_most - 1) i order by i);
  v_n := coalesce(array_length(v_slots, 1), 0);
  if v_n > 0 then
    update public.content_items c
    -- body.slot stays the planner's: a retarget that caps two posts onto one slot must not tie them for the next save.
    set body = c.body || jsonb_build_object('targets', v_slots[least(r.rank, v_n)]),
        platform = public.platform_profile(v_slots[least(r.rank, v_n)]->>0)->>'label',
        updated_at = now()
    from (
      select id, row_number() over (
               partition by day
               order by case when jsonb_typeof(body->'slot') = 'number' then (body->>'slot')::numeric end nulls last, created_at, id
             )::int as rank
      from public.content_items
      where user_id = v_user and department = 'post' and status = 'planned' and day > current_date
    ) r
    where c.id = r.id;
  end if;
  return p_plan;
end;
$$;

create or replace function public.cmo_decide_post(p_id uuid, p_action text, p_text text DEFAULT NULL::text, p_reason text DEFAULT NULL::text) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_text text;
  v_versions text[];
  v_best real;
  v_best_index smallint;
  v_sim real;
  v_profile text;
  v_label text;
  v_limit integer;
  v_core boolean := false;
  v_outcome uuid;
  v_note uuid;
begin
  if p_action is null or p_action not in ('approve', 'skip') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_post', 1713));
  select * into v_row from public.content_items
  where id = p_id and user_id = v_user and department = 'post'
  for update;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'in_review' then
    raise exception 'This post was already decided.' using errcode = 'P0001';
  end if;
  -- A post on a platform without a post profile was planned for X (every post before P3).
  v_profile := public.platform_profile_id(v_row.platform);
  if v_profile is null or public.platform_profile(v_profile)->>'kind' <> 'post' then
    v_profile := 'x';
  end if;
  v_label := public.platform_profile(v_profile)->>'label';
  v_limit := (public.platform_profile(v_profile)->>'limit')::integer;
  -- A core post is written once for every platform it goes to, to the core profile's limit: its first target's own
  -- limit does not apply (Threads cuts a long one into a chain when it posts).
  v_core := cardinality(public.post_targets(v_row.id)) > 1;
  if v_core then
    v_limit := (public.platform_profile('core')->>'limit')::integer;
  end if;

  if p_action = 'skip' then
    update public.content_items set status = 'skipped', decided_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    insert into public.cmo_draft_outcomes (user_id, item_id, department, action, model, prompt_version, platform)
    values (v_user, p_id, 'post', 'skip', left(coalesce(v_row.body->'gen'->>'model', ''), 100),
            left(coalesce(v_row.body->'gen'->>'prompt_version', ''), 40), v_profile)
    on conflict (department, item_id) do nothing
    returning id into v_outcome;
    -- The reason is remembered once: as the decision's voice note, or, when no note is written (no outcome, a
    -- failure), as feedback, so Writer never reads the same skip twice.
    if p_reason is not null and char_length(trim(p_reason)) > 0 then
      v_note := null;
      if v_outcome is not null then
        begin
          v_note := (public.voice_note_write(v_outcome, left(trim(p_reason), 400))).id;
        exception when others then
          raise warning 'voice note for decision % failed: %', v_outcome, sqlerrm;
        end;
      end if;
      if v_note is null then
        insert into public.cmo_memories (user_id, type, topic, body)
        values (v_user, 'feedback', 'post', left('Skipped the ' || v_label || ' post "' || left(v_row.idea, 120) || '": ' || trim(p_reason), 600));
      end if;
    end if;
    return v_row;
  end if;

  v_text := coalesce(nullif(trim(p_text), ''), v_row.body->>'text');
  if v_text is null or char_length(v_text) = 0 then
    raise exception 'This post is empty.' using errcode = '22023';
  end if;
  if char_length(v_text) > v_limit then
    if v_core then
      raise exception 'A post that goes to several platforms can be at most % characters.', to_char(v_limit, 'FM999,999')
        using errcode = '22023';
    end if;
    raise exception 'Posts on % can be at most % characters.', v_label, to_char(v_limit, 'FM999,999') using errcode = '22023';
  end if;
  -- No approve cap (owner, 2026-11-30): the plan's posts a day cap the calendar, and a full day moves the post on.
  insert into public.operation_log (user_id, platform, action, target) values (v_user, v_profile, 'approve', p_id::text);
  update public.content_items set status = 'approved', final_text = v_text, decided_at = now(), updated_at = now()
  where id = p_id returning * into v_row;

  -- Version 0 is `text`, 1–2 the alternates, in the order the card shows them.
  v_versions := array[v_row.body->>'text'] || coalesce(array(
    select jsonb_array_elements_text(v_row.body->'alternates')
    where jsonb_typeof(v_row.body->'alternates') = 'array'), '{}');
  for i in 1 .. least(coalesce(array_length(v_versions, 1), 0), 3) loop
    continue when v_versions[i] is null;
    v_sim := case when v_versions[i] = v_text then 1 else extensions.similarity(v_versions[i], v_text) end;
    if v_best is null or v_sim > v_best then
      v_best := v_sim;
      v_best_index := i - 1;
    end if;
  end loop;
  -- A post approved as written is labelled at once; its voice note comes from the outcome's own trigger.
  insert into public.cmo_draft_outcomes (
    user_id, item_id, department, action, chosen_version, similarity, edit_mode, classified_at, model, prompt_version, platform
  ) values (
    v_user, p_id, 'post', 'approve', v_best_index, v_best,
    case when v_best >= public.cmo_as_written() then 'NO_MEANINGFUL_EDIT' end,
    case when v_best >= public.cmo_as_written() then now() end,
    left(coalesce(v_row.body->'gen'->>'model', ''), 100), left(coalesce(v_row.body->'gen'->>'prompt_version', ''), 40),
    v_profile
  )
  on conflict (department, item_id) do nothing;
  return v_row;
end;
$$;

-- A ten-a-day week: slots 0 to 9 are kept, and a week holds up to 120 items (70 posts, 21 videos, Reddit items).
create or replace function public.cmo_plan_week(p_user uuid, p_run uuid, p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item jsonb;
  v_count integer := 0;
  v_day date;
  v_targets jsonb;
  v_sources jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 120 then
    raise exception 'This plan is not valid.' using errcode = '22023';
  end if;
  delete from public.content_items where user_id = p_user and status = 'planned' and day >= current_date;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_day := (v_item->>'day')::date;
    if v_day < current_date or v_day > current_date + 13 then
      continue;
    end if;
    v_targets := case when v_item->>'department' = 'post' then public.posting_plan_targets(v_item->'targets') end;
    v_sources := case when v_item->>'department' = 'post' then public.post_sources_clean(p_user, v_item->'sources') end;
    insert into public.content_items (user_id, run_id, department, platform, day, idea, reason, wants_image, body)
    values (
      p_user, p_run, v_item->>'department', left(v_item->>'platform', 20), v_day,
      left(v_item->>'idea', 300), left(coalesce(v_item->>'reason', ''), 300),
      coalesce(v_item->>'department' = 'post' and jsonb_typeof(v_item->'image') = 'boolean' and (v_item->>'image')::boolean, false),
      (case
        when v_targets is null then '{}'::jsonb
        when jsonb_typeof(v_item->'slot') = 'number' and (v_item->>'slot')::numeric in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
          then jsonb_build_object('targets', v_targets, 'slot', (v_item->>'slot')::int)
        else jsonb_build_object('targets', v_targets)
      end) || jsonb_strip_nulls(jsonb_build_object(
        'sources', v_sources,
        -- The planner's angle (owner, 2026-11-24): about four posts in five share, one asks to try the product.
        'angle', case when v_item->>'department' = 'post' and v_item->>'angle' in ('share', 'cta') then v_item->>'angle' end,
        -- How the post uses an X News story (owner, 2026-11-27): required, hook or none; anything else is dropped and
        -- the draft reads it as hook.
        'news', case when v_item->>'department' = 'post' and v_item->>'news' in ('required', 'hook', 'none') then v_item->>'news' end,
        -- A post planned with no Library sources from the founder's brief or the first week (onboarding): the draft
        -- writes it without sources instead of refusing it for an empty Library.
        'planned_from', case when v_item->>'department' = 'post' and v_sources is null
                               and v_item->>'planned_from' in ('brief', 'onboarding') then v_item->>'planned_from' end))
    );
    v_count := v_count + 1;
  end loop;
  -- The tree only tracks the plan: a fault in it must not lose the calendar.
  begin
    perform public.work_orders_plan_week(p_user, p_run);
  exception when others then
    raise warning 'work_orders_plan_week failed for run %: %', p_run, sqlerrm;
  end;
  return v_count;
end;
$$;
