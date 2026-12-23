-- Every automation runs on the founder's own clock (owner, 2026-12-23).
--
-- "Today" and "this week" were `current_date`, the UTC date: in Vietnam the day changed at 07:00, in New York at 19:00
-- the evening before. The app's schedule now works on the founder's date, so the database has to agree with it.
--
-- 1. `user_today(user)`: the date where the founder is (`profiles.timezone`), in place of `current_date` in every
--    function that dates a founder's calendar, goals or orders. Bodies are otherwise the newest ones, unchanged.
-- 2. The time zone follows the founder's device until they choose one in Settings, and can go back to automatic.

-- Settings used to send the zone with every budget save and mark it as chosen, so an account whose zone was not
-- detected yet was pinned to UTC. Those go back to automatic: the next visit detects the real one.
update public.profiles set timezone_source = 'default' where timezone = 'UTC' and timezone_source = 'founder';

create or replace function public.user_today(p_user uuid) returns date
language sql stable security definer set search_path = public
as $$ select (now() at time zone public.schedule_timezone(p_user))::date $$;
revoke all on function public.user_today(uuid) from public, anon, authenticated;
grant execute on function public.user_today(uuid) to service_role;

create or replace function public.caption_targets(p_user uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(
    (select array_agg(p order by array_position(public.caption_profiles(), p))
     from (select distinct public.platform_profile_id(c.platform) as p from public.content_items c
           where c.user_id = p_user and c.department = 'video' and c.clip_id is null
             and c.day between date_trunc('week', public.user_today(p_user))::date and date_trunc('week', public.user_today(p_user))::date + 6) x
     where p = any(public.caption_profiles())),
    public.caption_profiles())
$$;

create or replace function public.cmo_add_item(p_department text, p_idea text, p_day date, p_reason text DEFAULT ''::text, p_body jsonb DEFAULT '{}'::jsonb) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_platform text;
  v_row public.content_items;
begin
  if p_department is null or p_department not in ('post', 'sales', 'video') then
    raise exception 'Pick X, Reddit or video for this task.' using errcode = '22023';
  end if;
  if p_idea is null or char_length(trim(p_idea)) = 0 or char_length(p_idea) > 300 then
    raise exception 'Write the idea in 300 characters or fewer.' using errcode = '22023';
  end if;
  if p_day is null or p_day < public.user_today(v_user) or p_day > public.user_today(v_user) + 13 then
    raise exception 'Pick a day in the next two weeks.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_reason, '')) > 300 then
    raise exception 'Keep the reason under 300 characters.' using errcode = '22023';
  end if;
  if p_body is null or jsonb_typeof(p_body) <> 'object' or octet_length(p_body::text) > 4096 then
    raise exception 'This task has too much detail.' using errcode = '22023';
  end if;
  -- Trần mục còn mở: một agent chat lặp vòng không được đổ đầy lịch.
  if (select count(*) from public.content_items where user_id = v_user and status = 'planned' and day >= public.user_today(v_user)) >= 40 then
    raise exception 'Your calendar is full for the next two weeks. Remove an item first.' using errcode = 'P0001';
  end if;
  v_platform := case p_department when 'post' then 'X' when 'sales' then 'Reddit' else 'Shorts' end;
  insert into public.content_items (user_id, department, platform, day, idea, reason, body)
  values (v_user, p_department, v_platform, p_day, trim(p_idea), coalesce(trim(p_reason), ''), p_body || jsonb_build_object('source', 'cmo_chat'))
  returning * into v_row;
  return v_row;
end;
$$;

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
  delete from public.content_items where user_id = p_user and status = 'planned' and day >= public.user_today(p_user);
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_day := (v_item->>'day')::date;
    if v_day < public.user_today(p_user) or v_day > public.user_today(p_user) + 13 then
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

create or replace function public.cmo_put_goal(p_user uuid, p_run uuid, p_week date, p_goal text, p_metric text, p_target integer) RETURNS public.cmo_goals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.cmo_goals;
begin
  if p_week is null or extract(isodow from p_week) <> 1 then
    raise exception 'The week must start on a Monday.' using errcode = '22023';
  end if;
  if p_week < date_trunc('week', public.user_today(p_user))::date or p_week > date_trunc('week', public.user_today(p_user))::date + 7 then
    raise exception 'Goals are for this week or next week.' using errcode = '22023';
  end if;
  if p_goal is null or char_length(trim(p_goal)) < 3 or char_length(p_goal) > 300 then
    raise exception 'Describe the goal in 3 to 300 characters.' using errcode = '22023';
  end if;
  if p_metric is null or p_metric not in ('posts', 'replies', 'views') then
    raise exception 'The goal must count posts, replies or views.' using errcode = '22023';
  end if;
  if p_target is null or p_target < 1 or p_target > 1000000 then
    raise exception 'The target must be between 1 and 1,000,000.' using errcode = '22023';
  end if;
  select * into v_row from public.cmo_goals where user_id = p_user and week = p_week for update;
  if found and v_row.status = 'approved' then
    raise exception 'This week''s goal is already approved. Edit it on the goal card.' using errcode = 'P0001';
  end if;
  insert into public.cmo_goals (user_id, run_id, week, goal, metric, target)
  values (p_user, p_run, p_week, trim(p_goal), p_metric, p_target)
  on conflict (user_id, week) do update
    set goal = excluded.goal, metric = excluded.metric, target = excluded.target, run_id = excluded.run_id,
        status = 'proposed', decided_at = null, created_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.cmo_runs_budget_gate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_root public.work_orders;
  v_in_flight integer;
  v_budget integer;
  v_hour integer;
  v_ceiling integer;
begin
  if new.credits <= 0 or new.kind in ('plan_week', 'publish_post') or not public.cmo_brain_started(new.input) then
    return new;
  end if;
  select * into v_root from public.work_orders
  where user_id = new.user_id and parent_id is null and week = date_trunc('week', public.user_today(new.user_id))::date;
  if not found then
    return new;
  end if;
  -- Runs already holding credits this week count as spent: they settle later.
  select coalesce(sum(credits), 0)::integer into v_in_flight from public.cmo_runs
  where user_id = new.user_id and status in ('queued', 'running') and created_at >= v_root.week::timestamptz;
  if v_root.spent_credits + v_in_flight + new.credits > v_root.budget_credits then
    raise exception 'This week''s credit budget (% credits) is used up. Raise it in Settings, or ask your CMO for this yourself.',
      v_root.budget_credits using errcode = 'P0001';
  end if;

  select weekly_credit_budget into v_budget from public.profiles where id = new.user_id;
  v_ceiling := greatest(10, ceil(coalesce(v_budget, 0) * 0.4)::integer);
  select coalesce(sum(credits), 0)::integer into v_hour from public.cmo_runs
  where user_id = new.user_id and created_at > now() - interval '1 hour' and public.cmo_brain_started(input);
  if v_hour + new.credits > v_ceiling then
    update public.profiles set cmo_paused_at = coalesce(cmo_paused_at, now()) where id = new.user_id;
    perform public.work_order_event(v_root, 'note',
      'Paused: your CMO started ' || (v_hour + new.credits) || ' credits of work within an hour (limit ' || v_ceiling
      || '). Resume it when you are ready.');
  end if;
  return new;
end;
$$;

create or replace function public.cmo_save_caption(p_user uuid, p_run uuid, p_clip uuid, p_profile text, p_text text, p_title text DEFAULT NULL::text, p_gen jsonb DEFAULT '{}'::jsonb) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_hook text;
  v_text text := trim(coalesce(p_text, ''));
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_row public.content_items;
begin
  select c.hook into v_hook from public.clips c join public.jobs j on j.id = c.job_id where c.id = p_clip and j.user_id = p_user;
  if not found then
    raise exception 'Video not found.' using errcode = 'P0002';
  end if;
  perform public.caption_check(p_profile, v_text, v_title);
  if p_gen is not null and (jsonb_typeof(p_gen) <> 'object' or octet_length(p_gen::text) > 1024) then
    raise exception 'This caption is not valid.' using errcode = '22023';
  end if;
  select * into v_row from public.content_items where clip_id = p_clip and platform = p_profile for update;
  if found and (v_row.body ? 'edited_at' or v_row.status <> 'in_review') then
    return v_row;
  end if;
  insert into public.content_items (user_id, run_id, department, platform, day, idea, status, body, clip_id)
  values (p_user, p_run, 'video', p_profile, public.user_today(p_user), left(coalesce(v_title, nullif(v_hook, ''), 'Caption'), 300), 'in_review',
    jsonb_strip_nulls(jsonb_build_object('text', v_text, 'title', v_title, 'drafted_text', v_text, 'drafted_title', v_title,
      'gen', coalesce(p_gen, '{}'::jsonb))),
    p_clip)
  on conflict (clip_id, platform) where clip_id is not null do update
  set body = excluded.body, idea = excluded.idea, run_id = excluded.run_id, updated_at = now()
  returning * into v_row;
  perform public.caption_cards_refresh(p_clip);
  return v_row;
end;
$$;

create or replace function public.cmo_save_draft(p_user uuid, p_run uuid, p_item uuid, p_idea text, p_body jsonb, p_priority text DEFAULT 'medium'::text, p_platform text DEFAULT NULL::text) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.content_items;
  v_profile jsonb := public.platform_profile(public.platform_profile_id(p_platform));
  v_post boolean := coalesce(v_profile->>'kind' = 'post', false);
  v_platform text := case when v_post then v_profile->>'label' else 'x' end;
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object' or coalesce(p_body->>'text', '') = '' then
    raise exception 'This draft is not valid.' using errcode = '22023';
  end if;
  if p_body ? 'thread' then
    if not public.thread_valid(p_body) then
      raise exception 'A thread has 5 to 8 posts of at most 280 characters, the first being the post.' using errcode = '22023';
    end if;
    if coalesce(public.platform_profile_id(case when p_item is not null
         then (select platform from public.content_items where id = p_item and user_id = p_user) else v_platform end), 'x') <> 'x' then
      raise exception 'Only an X post can be a thread.' using errcode = '22023';
    end if;
  end if;
  if p_item is not null then
    -- The draft's own sources win; a draft that sends none keeps the ones the plan gave its item.
    update public.content_items
    set status = 'in_review',
        body = (p_body - 'targets' - 'slot' - 'sources')
          || jsonb_strip_nulls(jsonb_build_object('targets', body->'targets', 'slot', body->'slot',
               'sources', coalesce(public.post_sources_clean(p_user, p_body->'sources'), public.post_sources_clean(p_user, body->'sources')))),
        priority = coalesce(p_priority, 'medium'), run_id = p_run, updated_at = now()
    where id = p_item and user_id = p_user and status in ('planned', 'drafting')
    returning * into v_row;
    if not found then
      raise exception 'This calendar item is no longer open.' using errcode = 'P0002';
    end if;
  else
    insert into public.content_items (user_id, run_id, department, platform, day, idea, status, priority, body)
    values (p_user, p_run, 'post', v_platform, public.user_today(p_user),
            left(coalesce(nullif(p_idea, ''), 'Post for ' || case when v_post then v_profile->>'label' else 'X' end), 300),
            'in_review', coalesce(p_priority, 'medium'),
            (p_body - 'targets' - 'slot' - 'sources')
              || jsonb_strip_nulls(jsonb_build_object('sources', public.post_sources_clean(p_user, p_body->'sources'))))
    returning * into v_row;
  end if;
  return v_row;
end;
$$;

create or replace function public.cmo_save_opportunities(p_user uuid, p_run uuid, p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item jsonb;
  v_count integer := 0;
  v_score integer;
  v_gen jsonb;
  v_rule text;
  v_karma integer;
  v_age integer;
  v_platform text;
  v_person text;
  -- The account's free scan (priced 0, 20270131010000) saves its cards without a draft: '' means not drafted yet.
  v_free boolean := exists (
    select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind = 'sales_scan' and r.credits = 0
  );
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 10 then
    raise exception 'These conversations are not valid.' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_score := least(100, greatest(0, coalesce((v_item->>'score')::integer, 0)));
    v_gen := case when jsonb_typeof(v_item->'gen') = 'object' then jsonb_strip_nulls(jsonb_build_object(
      'model', left(v_item->'gen'->>'model', 100),
      'prompt_version', left(v_item->'gen'->>'prompt_version', 40))) else '{}'::jsonb end;
    -- The subreddit's rule the draft was written under (P5 R1, 5.1); a skipped thread is kept without a draft.
    v_rule := case v_item->>'rule'
      when 'mention_ok' then 'safe'
      when 'help_only' then 'no_product_mention'
      else case when v_item->>'rule' in ('safe', 'requires_disclosure', 'no_product_mention', 'not_verified', 'skip') then v_item->>'rule' end
    end;
    if v_rule is distinct from 'skip' and coalesce(v_item->>'reply', '') = '' and not v_free then
      continue;
    end if;
    v_platform := coalesce(v_item->>'platform', 'reddit');
    if v_platform not in ('reddit', 'hn', 'facebook', 'threads') then
      raise exception 'A conversation comes from Reddit, Hacker News, a Facebook group or Threads.' using errcode = '22023';
    end if;
    -- One card per person: the key is the stored author (cut to 100 like the column), trimmed and lower-cased.
    v_person := lower(btrim(left(coalesce(v_item->>'author', ''), 100)));
    if v_person not in ('', '[deleted]', '[removed]', 'u/[deleted]', 'u/[removed]') and exists (
      select 1 from public.opportunities o
      where o.user_id = p_user and o.platform = v_platform and lower(btrim(o.author)) = v_person
    ) then
      continue;
    end if;
    -- Clamped while still numeric: a huge number (1e10) cast to integer first would abort the whole scan's save.
    v_karma := case when jsonb_typeof(v_item->'min_karma') = 'number' and (v_item->>'min_karma')::numeric between 0 and 1000000
      then (v_item->>'min_karma')::numeric::integer end;
    v_age := case when jsonb_typeof(v_item->'min_account_age_days') = 'number' and (v_item->>'min_account_age_days')::numeric between 0 and 3650
      then (v_item->>'min_account_age_days')::numeric::integer end;
    insert into public.opportunities (
      user_id, run_id, platform, url, community, title, author, snippet, posted_at, comments, score, score_parts, reply,
      priority, gen, rule, rule_why, min_karma, min_account_age_days
    ) values (
      p_user, p_run, v_platform, v_item->>'url', left(coalesce(v_item->>'community', ''), 100),
      left(v_item->>'title', 400),
      left(coalesce(v_item->>'author', ''), 100), left(coalesce(v_item->>'snippet', ''), 1200),
      nullif(v_item->>'posted_at', '')::timestamptz, greatest(0, coalesce((v_item->>'comments')::integer, 0)),
      v_score, coalesce(v_item->'score_parts', '[]'::jsonb),
      case when v_rule = 'skip' then null else left(coalesce(v_item->>'reply', ''), 3000) end,
      case when v_score >= 85 then 'high' when v_score >= 70 then 'medium' else 'low' end,
      v_gen, v_rule, left(nullif(trim(coalesce(v_item->>'rule_why', '')), ''), 200),
      case when v_karma between 0 and 1000000 then v_karma end,
      case when v_age between 0 and 3650 then v_age end
    )
    on conflict (user_id, url) do nothing;
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  update public.content_items set status = 'published', published_at = now(), updated_at = now()
  where user_id = p_user and department = 'sales' and status = 'planned' and day <= public.user_today(p_user);
  return v_count;
end;
$$;

create or replace function public.cmo_update_item(p_id uuid, p_idea text, p_day date) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
begin
  if p_idea is null or char_length(trim(p_idea)) = 0 or char_length(p_idea) > 300 then
    raise exception 'Write the idea in 300 characters or fewer.' using errcode = '22023';
  end if;
  if p_day is null or p_day < public.user_today(v_user) or p_day > public.user_today(v_user) + 13 then
    raise exception 'Pick a day in the next two weeks.' using errcode = '22023';
  end if;
  update public.content_items set idea = trim(p_idea), day = p_day, updated_at = now()
  where id = p_id and user_id = v_user and status = 'planned'
  returning * into v_row;
  if not found then
    raise exception 'This calendar item is no longer open.' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

create or replace function public.retarget_planned_posts(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_plan jsonb;
  v_own text[];
  v_shared text[];
  v_slots jsonb[];
  v_n integer;
  v_most integer;
  v_moved integer;
begin
  select posting_plan, coalesce(agents_own_posts, '{}'::text[]) || array['linkedin', 'facebook'] into v_plan, v_own
  from public.profiles where id = p_user;
  if v_plan is null or jsonb_typeof(v_plan->'text') is distinct from 'object' then
    return 0;
  end if;

  -- The day's slots as `dayTargets` builds them (TS `posting-plan.ts`, kept in step with this body):
  --   * a channel that does NOT write its own posts shares the day's story: slot i goes to every such platform (X, then
  --     Threads) whose count is above i;
  --   * LinkedIn and Facebook always write their own: their posts are longer than the short one X and Threads share
  --     (owner, 2026-12-22; TS `ALWAYS_OWN`). Another channel in `agents_own_posts` does too: it leaves that pool and takes one slot of its own per post a day, after the
  --     shared ones, so the shared slots keep their numbers and nobody's planned posts move under them.
  -- Reddit is in neither: it is its own track, never a target of the day's core post.
  v_shared := array(select p from unnest(array['x', 'threads', 'linkedin', 'facebook']) p where not (p = any(v_own)));
  v_most := (select coalesce(max((v_plan->'text'->>p)::int), 0) from unnest(v_shared) p);
  v_slots := array(
    select (select jsonb_agg(p order by o) from unnest(v_shared) with ordinality as u(p, o)
            where (v_plan->'text'->>p)::int > i)
    from generate_series(0, v_most - 1) i order by i);
  v_slots := v_slots || array(
    select jsonb_build_array(u.p)
    from unnest(array['x', 'threads', 'linkedin', 'facebook']) with ordinality as u(p, o)
      cross join lateral generate_series(1, (v_plan->'text'->>u.p)::int) g
    where u.p = any(v_own)
    order by u.o, g);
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
      where user_id = p_user and department = 'post' and status = 'planned' and day > public.user_today(p_user)
    ) r
    where c.id = r.id;
    get diagnostics v_moved = row_count;
  end if;
  return coalesce(v_moved, 0);
end;
$$;

create or replace function public.social_account_save(p_user uuid, p_platform text, p_handle text, p_avatar_url text, p_zernio_account_id text) RETURNS public.social_accounts
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.social_accounts;
  v_d uuid;
begin
  if not exists (select 1 from public.zernio_profiles where user_id = p_user) then
    raise exception 'Connect starts with a Zernio profile.' using errcode = 'P0001';
  end if;
  if not public.cmo_paid(p_user) and not exists (
    select 1 from public.social_accounts
    where user_id = p_user and platform = p_platform and zernio_account_id = p_zernio_account_id and status = 'connected'
  ) then
    perform public.cmo_plan_required();
  end if;
  insert into public.social_accounts (user_id, platform, handle, avatar_url, zernio_account_id)
  values (p_user, p_platform, left(trim(p_handle), 100), nullif(trim(coalesce(p_avatar_url, '')), ''), p_zernio_account_id)
  on conflict (user_id, platform) do update
    set handle = excluded.handle, avatar_url = excluded.avatar_url, zernio_account_id = excluded.zernio_account_id,
        status = 'connected', connected_at = case when social_accounts.zernio_account_id = excluded.zernio_account_id
          then social_accounts.connected_at else now() end,
        updated_at = now()
  returning * into v_row;
  if v_row.status = 'connected' then
    for v_d in
      select d.id from public.deliverables d
      join public.content_items c on c.id = d.ref_id and c.user_id = p_user
      where d.user_id = p_user and d.kind = 'post' and d.ref_kind = 'content_item' and d.status = 'decided'
        and c.department = 'post' and c.status = 'approved' and c.day >= public.user_today(p_user)
        and p_platform = any(public.post_targets(c.id))
    loop
      begin
        perform public.schedule_propose(v_d);
      exception when others then
        raise warning 'schedule after connect failed for deliverable %: %', v_d, sqlerrm;
      end;
    end loop;
  end if;
  return v_row;
end;
$$;

create or replace function public.work_order_for_run(p_run public.cmo_runs) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_row public.work_orders;
  v_root public.work_orders;
  v_source text := p_run.input->>'source';
  v_free integer;
  v_price integer;
begin
  select * into v_row from public.work_orders where run_id = p_run.id limit 1;
  if found or p_run.kind in ('onboard', 'plan_week') then
    return v_row;
  end if;
  if coalesce(p_run.input->>'order_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    update public.work_orders set run_id = p_run.id, updated_at = now()
    where id = (p_run.input->>'order_id')::uuid and user_id = p_run.user_id and kind = p_run.kind
      and run_id is null and status in ('queued', 'deferred')
    returning * into v_row;
    if found then
      return v_row;
    end if;
  end if;
  select * into v_root from public.work_orders
  where user_id = p_run.user_id and parent_id is null and week = date_trunc('week', public.user_today(p_run.user_id))::date;
  if not found then
    return null;
  end if;
  select * into v_row from public.work_orders
  where root_id = v_root.id and kind = p_run.kind and run_id is null and status in ('queued', 'deferred')
  order by due_at nulls last, created_at
  limit 1
  for update skip locked;
  if not found then
    -- A run the week plan did not order (Scan now, the chat) is paid on its own: its order is created within what the
    -- week has free (so `work_order_create`'s check passes, counted the same way, under a lock on the root so two such
    -- runs do not count the same credits), then carries the job's price. The week's own budget is never raised here:
    -- it is the cap `cmo_runs_budget_gate` holds the CMO's own runs to (security review 2026-11-24).
    v_price := coalesce(public.cmo_job_price(p_run.kind), 0);
    select * into v_root from public.work_orders where id = v_root.id for update;
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_row := public.work_order_create(p_run.user_id, v_root.week, v_root.id, p_run.kind,
      case p_run.kind
        when 'post_draft' then 'Draft a post' when 'sales_scan' then coalesce(p_run.input->>'brief', 'Find people asking')
        when 'competitor_research' then 'Competitor research' when 'niche_video_research' then 'What works on video in your niche' when 'pull_metrics' then 'Pull post metrics'
        when 'summarize_memory' then 'Weekly memory' when 'review_week' then 'Sunday review' else p_run.kind end,
      jsonb_build_object('objective', coalesce(p_run.input->>'brief', p_run.kind)), least(v_price, greatest(v_free, 0)), null, '{}',
      case when v_source in ('chat', 'mcp') then v_source when v_source = 'schedule' then 'loop' else 'founder' end);
  end if;
  update public.work_orders set run_id = p_run.id, budget_credits = greatest(budget_credits, coalesce(v_price, 0)), updated_at = now()
  where id = v_row.id returning * into v_row;
  return v_row;
end;
$_$;

create or replace function public.work_order_week_root(p_user uuid) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_week date := date_trunc('week', public.user_today(p_user))::date;
  v_root public.work_orders;
  v_goal text;
  v_budget integer;
begin
  select * into v_root from public.work_orders where user_id = p_user and week = v_week and parent_id is null for update;
  if found then
    return v_root;
  end if;
  select goal into v_goal from public.cmo_goals where user_id = p_user and week = v_week and status = 'approved';
  select weekly_credit_budget into v_budget from public.profiles where id = p_user;
  return public.work_order_create(p_user, v_week, null, 'plan_week',
    coalesce('Week of ' || to_char(v_week, 'Mon DD') || ': ' || v_goal, 'Week of ' || to_char(v_week, 'Mon DD')),
    jsonb_build_object('objective', coalesce(v_goal, 'Plan and run this week''s marketing.')),
    coalesce(v_budget, 0), (v_week + 7)::timestamptz);
end;
$$;

create or replace function public.work_orders_follow_run() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.work_orders;
begin
  if tg_op = 'UPDATE' and old.status = new.status then
    return new;
  end if;
  -- Orders follow runs; they never hold one back. A fault rolls back only the tree's change.
  begin
    -- A plan run's credits count against the week it planned (its rows are the tree itself, not deliverables).
    if new.kind = 'plan_week' then
      if new.status = 'done' and new.credits > 0 and not coalesce((new.output->>'refund')::boolean, false) then
        select * into v_order from public.work_orders
        where user_id = new.user_id and parent_id is null and week = date_trunc('week', public.user_today(new.user_id))::date;
        if found then
          perform public.work_order_spend(v_order.id, new.credits);
        end if;
      end if;
      return new;
    end if;
    v_order := public.work_order_for_run(new);
    if v_order.id is null then
      return new;
    end if;
    if new.status = 'running' then
      perform public.work_order_move(v_order.id, 'running');
    elsif new.status = 'queued' and tg_op = 'UPDATE' then
      -- Deferred by the runner (`cmo_defer_run`) or put back after a lost lease.
      if v_order.status = 'running' then
        perform public.work_order_move(v_order.id, 'deferred');
      end if;
    elsif new.status in ('done', 'failed') then
      if v_order.status = 'queued' then
        perform public.work_order_move(v_order.id, 'running');
        v_order.status := 'running';
      end if;
      perform public.work_order_finish_run(new, v_order);
    end if;
  exception when others then
    raise warning 'work orders did not follow run %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.work_orders_plan_week(p_user uuid, p_run uuid) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_week date := date_trunc('week', public.user_today(p_user))::date;
  v_root public.work_orders;
  v_item record;
  v_free integer;
  v_price integer;
  v_brief public.work_orders;
  v_due timestamptz;
  v_run public.cmo_runs;
  v_niche public.work_orders;
begin
  v_root := public.work_order_week_root(p_user);
  update public.work_orders set run_id = coalesce(run_id, p_run), updated_at = now() where id = v_root.id returning * into v_root;
  if v_root.status = 'queued' then
    v_root := public.work_order_move(v_root.id, 'running', 'Planned the week');
  end if;

  -- Posts and Reddit scans whose calendar item the new plan deleted.
  for v_item in
    select id from public.work_orders where root_id = v_root.id and item_id is null and run_id is null
      and kind in ('post_draft', 'sales_scan') and status = 'queued' and created_by = 'loop' and id <> v_root.id
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Dropped from the new plan');
  end loop;
  -- The replan deleted the item of a video already ordered (its order lost `item_id`, whether under way or still
  -- waiting on its brief): a new video item is that same video, not a second one this week.
  for v_item in
    select c.id from public.content_items c
    where c.user_id = p_user and c.run_id = p_run and c.status = 'planned' and c.department = 'video'
      and c.platform <> 'Slideshow'
      and c.clip_id is null and not exists (select 1 from public.work_orders o where o.item_id = c.id)
    order by c.day, c.created_at
  loop
    update public.work_orders set item_id = v_item.id, updated_at = now()
    where id = (select b.id from public.work_orders b where b.root_id = v_root.id and b.kind = 'write_video_brief'
                  and b.item_id is null and b.created_by = 'loop' and b.status not in ('done', 'failed', 'cancelled')
                  and not exists (select 1 from public.work_orders v where v.root_id = v_root.id and b.id = any(v.depends_on)
                                  and v.status not in ('done', 'failed', 'cancelled'))
                order by b.created_at, b.title limit 1);
  end loop;
  -- Videos the new plan dropped that have not started.
  for v_item in
    select id from public.work_orders where root_id = v_root.id and item_id is null and run_id is null
      and kind = 'build_video' and status = 'queued' and created_by = 'loop'
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Dropped from the new plan');
  end loop;
  -- Slideshows the new plan dropped that have not started (cmo-review B2.3).
  for v_item in
    select id from public.work_orders where root_id = v_root.id and item_id is null and run_id is null
      and kind = 'build_slideshow' and status = 'queued' and created_by = 'loop'
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Dropped from the new plan');
  end loop;
  -- A brief or slides not started yet whose every video or slideshow was dropped, and its run, which would still run
  -- and charge.
  for v_item in
    select b.id, b.kind from public.work_orders b
    where b.root_id = v_root.id and b.kind in ('write_video_brief', 'write_slides') and b.status in ('queued', 'deferred')
      -- A script (owner, 2026-11-09) has no video waiting on it: it goes only when the plan dropped its item.
      and b.item_id is null
      and not exists (select 1 from public.work_orders v where v.root_id = v_root.id and b.id = any(v.depends_on)
                      and v.status not in ('done', 'failed', 'cancelled'))
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Its video was dropped from the new plan');
    for v_run in
      update public.cmo_runs set status = 'failed', error = 'Its video was dropped from the new plan.', finished_at = now(),
        lease_until = null
      where user_id = p_user and kind = v_item.kind and status = 'queued' and input->>'order_id' = v_item.id::text
      returning *
    loop
      perform public.cmo_refund_run(v_run);
    end loop;
  end loop;

  -- A script whose item the new plan dropped after it was written: its waiting card goes (a run under way raises
  -- none, `work_orders_brief_rules`).
  for v_item in
    select b.id from public.work_orders b
    where b.root_id = v_root.id and b.kind = 'write_video_brief' and b.item_id is null and b.status = 'done'
      and not exists (select 1 from public.work_orders v where v.root_id = v_root.id and b.id = any(v.depends_on)
                      and v.status not in ('done', 'failed', 'cancelled'))
  loop
    perform public.approval_close('work_order', v_item.id, 'cancelled');
  end loop;

  -- Niche video research (P5 R2): once a week, when the plan has a new video item. Its briefs wait on it, so Writer
  -- cites what works on video in the founder's niche; a research run that cannot start leaves them to go on alone.
  if exists (select 1 from public.content_items c
             where c.user_id = p_user and c.run_id = p_run and c.status = 'planned' and c.department = 'video'
               and c.platform <> 'Slideshow' and c.clip_id is null and not exists (select 1 from public.work_orders o where o.item_id = c.id))
     and not exists (select 1 from public.work_orders where root_id = v_root.id and kind = 'niche_video_research'
                     and status not in ('failed', 'cancelled'))
     -- Research from the last six days is still fresh: the briefs read it, nothing is paid twice.
     and not exists (select 1 from public.cmo_insights where user_id = p_user and kind = 'niche_video'
                     and created_at > now() - interval '6 days') then
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_price := public.cmo_job_price('niche_video_research');
    v_niche := public.work_order_create(p_user, v_week, v_root.id, 'niche_video_research', 'What works on video in your niche',
      jsonb_build_object('objective', 'Find what works on short video in the founder''s niche.',
        'done_when', 'The week''s video briefs can cite standout videos.'),
      least(v_price, greatest(v_free, 0)), null, '{}', 'loop');
    perform public.writer_order_start(v_niche, '{}'::jsonb);
  end if;
  select * into v_niche from public.work_orders where root_id = v_root.id and kind = 'niche_video_research'
    and status not in ('done', 'failed', 'cancelled') order by created_at desc limit 1;

  for v_item in
    select c.id, c.department, c.idea, c.reason, c.platform, c.day from public.content_items c
    where c.user_id = p_user and c.run_id = p_run and c.status = 'planned' and c.department in ('post', 'sales', 'video')
      and c.clip_id is null and not exists (select 1 from public.work_orders o where o.item_id = c.id)
    order by c.day, c.created_at
  loop
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_due := (v_item.day + interval '23 hours 59 minutes') at time zone 'UTC';
    -- A slideshow is the founder's own photos now (D7, 2026-11-12): an old plan's Slideshow item orders nothing.
    if v_item.department = 'video' and v_item.platform = 'Slideshow' then
      continue;
    end if;
    if v_item.department = 'video' then
      -- The founder makes the videos (owner, 2026-11-09): Writer writes the script and the storyboard, a script card
      -- asks the founder (`work_orders_brief_rules`), and nothing builds the video.
      v_price := public.cmo_job_price('write_video_brief');
      v_brief := public.work_order_create(p_user, v_week, v_root.id, 'write_video_brief',
        left('Script for “' || v_item.idea || '”', 200),
        jsonb_build_object('objective', v_item.idea, 'reason', coalesce(v_item.reason, ''), 'platform', v_item.platform,
          'done_when', 'The founder approved the script.'),
        least(v_price, greatest(v_free, 0)), v_due, case when v_niche.id is null then '{}'::uuid[] else array[v_niche.id] end,
        'loop', v_item.id);
      -- With research under way, the brief starts when it ends (`work_orders_brief_rules`).
      if v_niche.id is null then
        perform public.writer_order_start(v_brief, jsonb_build_object('idea', v_item.idea, 'reason', coalesce(v_item.reason, ''),
          'seconds', public.cmo_video_seconds(), 'aspect', '9:16', 'platform', v_item.platform));
      end if;
      continue;
    end if;
    v_price := public.cmo_job_price(case v_item.department when 'post' then 'post_draft' else 'sales_scan' end);
    -- Past the weekly budget the order is still planned, with nothing to spend: it shows as over budget.
    perform public.work_order_create(p_user, v_week, v_root.id,
      case v_item.department when 'post' then 'post_draft' else 'sales_scan' end, v_item.idea,
      jsonb_build_object('objective', v_item.idea, 'done_when',
        case v_item.department when 'post' then 'A draft waits on the founder''s card.' else 'Threads worth a reply wait on cards.' end),
      least(v_price, greatest(v_free, 0)), v_due, '{}', 'loop', v_item.id);
  end loop;

  -- The week on one card (cmo-review B2.1): a replan replaces this week's card, last week's goes. A resync after the
  -- founder dropped items from the card raises nothing.
  if coalesce(current_setting('opencmo.plan_resync', true), '') <> '1' then
    update public.approvals set status = 'cancelled', decided_at = now()
    where user_id = p_user and kind = 'plan' and status in ('waiting', 'held') and ref_id <> v_root.id;
    perform public.approval_raise(p_user, 'work_order', v_root.id);
  end if;

  if not exists (select 1 from public.work_orders where root_id = v_root.id and kind = 'review_week') then
    perform public.work_order_create(p_user, v_week, v_root.id, 'review_week', 'Sunday review',
      jsonb_build_object('objective', 'Measure the week against its goal and propose the next one.'),
      0, (v_week + 6)::timestamptz + interval '12 hours');
  end if;
  return v_root;
end;
$$;

create or replace function public.profile_timezone_detect(p_timezone text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_zone text;
begin
  -- An unknown name is ignored, not an error: this runs unattended on app load.
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    return (select timezone from public.profiles where id = v_user);
  end if;
  update public.profiles
  set timezone = p_timezone, timezone_source = 'browser'
  where id = v_user and timezone_source <> 'founder' and (timezone <> p_timezone or timezone_source = 'default')
  returning timezone into v_zone;
  return coalesce(v_zone, (select timezone from public.profiles where id = v_user));
end;
$$;

create or replace function public.save_cmo_settings_patch(p_patch jsonb) RETURNS TABLE(weekly_credit_budget integer, timezone text, digest_hour smallint, digest_days text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_budget integer;
  v_zone text;
  v_hour smallint;
  v_days text;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  if p_patch ? 'weekly_credit_budget' then
    v_budget := (p_patch->>'weekly_credit_budget')::integer;
    if v_budget is null or v_budget < 0 or v_budget > 10000 then
      raise exception 'The weekly budget must be between 0 and 10,000 credits.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'timezone' then
    v_zone := p_patch->>'timezone';
    if v_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
      raise exception 'Choose a time zone from the list.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'digest_hour' then
    v_hour := (p_patch->>'digest_hour')::smallint;
    if v_hour is not null and (v_hour < 0 or v_hour > 23) then
      raise exception 'The digest hour must be between 0 and 23.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'digest_days' then
    v_days := p_patch->>'digest_days';
    if v_days is null or v_days not in ('weekdays', 'daily', 'monday', 'off') then
      raise exception 'Choose weekdays, every day, Mondays or off.' using errcode = '22023';
    end if;
  end if;
  update public.profiles p set
    weekly_credit_budget = case when p_patch ? 'weekly_credit_budget' then v_budget else p.weekly_credit_budget end,
    timezone = case when p_patch ? 'timezone' then v_zone else p.timezone end,
    timezone_source = case when not p_patch ? 'timezone' then p.timezone_source
      when p_patch->'timezone_auto' = 'true'::jsonb then 'browser' else 'founder' end,
    digest_hour = case when p_patch ? 'digest_hour' then v_hour else p.digest_hour end,
    digest_days = case when p_patch ? 'digest_days' then v_days else p.digest_days end
  where p.id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  return query select p.weekly_credit_budget, p.timezone, p.digest_hour, p.digest_days from public.profiles p where p.id = v_user;
end;
$$;

create or replace function public.save_cmo_settings(p_weekly_credit_budget integer, p_timezone text, p_digest_hour smallint, p_digest_days text DEFAULT NULL::text) RETURNS TABLE(weekly_credit_budget integer, timezone text, digest_hour smallint, digest_days text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if p_weekly_credit_budget is null or p_weekly_credit_budget < 0 or p_weekly_credit_budget > 10000 then
    raise exception 'The weekly budget must be between 0 and 10,000 credits.' using errcode = '22023';
  end if;
  -- pg_timezone_names is the list `at time zone` accepts; an unknown name would fail every digest later.
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'Choose a time zone from the list.' using errcode = '22023';
  end if;
  if p_digest_hour is not null and (p_digest_hour < 0 or p_digest_hour > 23) then
    raise exception 'The digest hour must be between 0 and 23.' using errcode = '22023';
  end if;
  if p_digest_days is not null and p_digest_days not in ('weekdays', 'daily', 'monday', 'off') then
    raise exception 'Choose weekdays, every day, Mondays or off.' using errcode = '22023';
  end if;
  update public.profiles p
  set weekly_credit_budget = p_weekly_credit_budget, timezone = p_timezone, digest_hour = p_digest_hour,
      digest_days = coalesce(p_digest_days, p.digest_days),
      -- The chat sends the zone back unchanged with a new budget: that is not a choice of zone.
      timezone_source = case when p.timezone is distinct from p_timezone then 'founder' else p.timezone_source end
  where p.id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  return query select p.weekly_credit_budget, p.timezone, p.digest_hour, p.digest_days from public.profiles p where p.id = v_user;
end;
$$;
