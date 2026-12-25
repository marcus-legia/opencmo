-- Posts a day and the calendar agree (owner, 2026-12-23; spec 03).
--
-- 1. A platform takes at most as many posts a day as the calendar has times for.
-- 2. Changing the count, a pause or "writes its own posts" changes the planned week at once: extra posts nobody wrote
--    yet leave it, missing ones join it. A post keeps its platform: they used to be matched by number, so a second
--    X post turned the planned LinkedIn post into an X one.
-- 3. A day holds up to 15 posts over all platforms.
-- 4. A draft that waits for the founder counts for its day when the next one picks a time.
-- 5. The plan can name the weekdays to post on (`posting_plan.days`, 0 = Sunday; absent = every day).
-- 6. The founder moves and rewrites a planned post, and sees the time it is likely to get.
-- 7. A post from an idea read on the web never approves itself when it carries a link or a handle.

-- The weekdays a founder posts on.
create or replace function public.posting_day_on(p_user uuid, p_day date) returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select case when jsonb_typeof(posting_plan->'days') = 'array' then posting_plan->'days' @> to_jsonb(extract(dow from p_day)::int) end
    from public.profiles where id = p_user), true)
$$;
revoke all on function public.posting_day_on(uuid, date) from public, anon, authenticated;

update public.profiles p set posting_plan = jsonb_set(p.posting_plan, '{text}', (
  select jsonb_object_agg(e.key, case when jsonb_typeof(e.value) = 'number' and (e.value #>> '{}')::numeric > (public.schedule_rules()->'platforms'->e.key->>'dailyCap')::int
    then public.schedule_rules()->'platforms'->e.key->'dailyCap' else e.value end) from jsonb_each(p.posting_plan->'text') e))
where jsonb_typeof(p.posting_plan->'text') = 'object'
  and exists (select 1 from jsonb_each(p.posting_plan->'text') e where jsonb_typeof(e.value) = 'number'
    and (e.value #>> '{}')::numeric > (public.schedule_rules()->'platforms'->e.key->>'dailyCap')::int);

create or replace function public.save_posting_plan(p_plan jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_key text;
  v_val jsonb;
  v_old jsonb;
  v_keys text[];
begin
  if p_plan is null or jsonb_typeof(p_plan) <> 'object'
     or jsonb_typeof(p_plan->'text') is distinct from 'object' or jsonb_typeof(p_plan->'video') is distinct from 'object' then
    raise exception 'The posting plan needs a text and a video section.' using errcode = '22023';
  end if;
  -- `reddit` is optional: a plan saved before the Reddit agent has only text and video, and reads as none. So is `days`.
  select array_agg(k order by k) into v_keys from jsonb_object_keys(p_plan) k where k <> 'days';
  if v_keys is distinct from array['text', 'video'] and v_keys is distinct from array['reddit', 'text', 'video'] then
    raise exception 'The posting plan needs a text and a video section.' using errcode = '22023';
  end if;

  if p_plan ? 'days' and (jsonb_typeof(p_plan->'days') <> 'array' or jsonb_array_length(p_plan->'days') not between 1 and 7
     or exists (select 1 from jsonb_array_elements(p_plan->'days') d where d::text !~ '^[0-6]$')
     or (select count(distinct d) from jsonb_array_elements(p_plan->'days') d) <> jsonb_array_length(p_plan->'days')) then
    raise exception 'Pick at least one day to post on.' using errcode = '22023';
  end if;

  if (select array_agg(k order by k) from jsonb_object_keys(p_plan->'text') k) is distinct from array['facebook', 'linkedin', 'threads', 'x'] then
    raise exception 'Posts a day are set for X, Threads, LinkedIn and Facebook.' using errcode = '22023';
  end if;
  -- As many as the calendar has times for (`schedule_rules`.dailyCap; posting-plan.ts `TEXT_MAX`).
  for v_key, v_val in select * from jsonb_each(p_plan->'text') loop
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and (public.schedule_rules()->'platforms'->v_key->>'dailyCap')::int then
      raise exception 'X takes up to 10 posts a day, Threads and Facebook up to 2, LinkedIn 1.' using errcode = '22023';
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

  -- Reddit: posts a week per subreddit, 0 to 3. Three a week in one community is already more than most allow;
  -- the community's own rule caps it lower at draft time (`subreddit_rules`).
  if p_plan ? 'reddit' then
    if jsonb_typeof(p_plan->'reddit') <> 'object'
       or ((select array_agg(k order by k) from jsonb_object_keys(p_plan->'reddit') k) is distinct from array['perWeekPerSub']
           and (select array_agg(k order by k) from jsonb_object_keys(p_plan->'reddit') k) is distinct from array['perWeekPerSub', 'subs']) then
      raise exception 'The Reddit section holds perWeekPerSub and subs only.' using errcode = '22023';
    end if;
    -- The communities the Reddit agent writes for (owner, 2026-12-20): at most 5, each a community name without "r/",
    -- no repeats. Absent means "the first five of Where they ask" (`lib/cmo/reddit-subs.ts`).
    if p_plan->'reddit' ? 'subs' then
      if jsonb_typeof(p_plan->'reddit'->'subs') <> 'array' or jsonb_array_length(p_plan->'reddit'->'subs') > 5
         or exists (select 1 from jsonb_array_elements(p_plan->'reddit'->'subs') e
                    where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[a-z0-9_]{2,21}$')
         or (select count(distinct e #>> '{}') from jsonb_array_elements(p_plan->'reddit'->'subs') e) <> jsonb_array_length(p_plan->'reddit'->'subs') then
        raise exception 'Up to 5 communities, each a name like saas, no repeats.' using errcode = '22023';
      end if;
    end if;
    v_val := p_plan->'reddit'->'perWeekPerSub';
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and 3 then
      raise exception 'Reddit takes 0 to 3 posts a week in one community.' using errcode = '22023';
    end if;
  end if;

  select posting_plan into v_old from public.profiles where id = v_user for update;
  update public.profiles set posting_plan = p_plan where id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  if v_old->'text' is not distinct from p_plan->'text' and v_old->'days' is not distinct from p_plan->'days' then
    return p_plan;
  end if;

  perform public.retarget_planned_posts(v_user);
  return p_plan;
end;
$_$;

-- Two posts are for the same place when they share a platform; X and Threads read the same short post.
create or replace function public.post_targets_fit(p_a jsonb, p_b jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select exists (select 1 from jsonb_array_elements_text(p_a) a join jsonb_array_elements_text(p_b) b
    on a = b or (a in ('x', 'threads') and b in ('x', 'threads')))
$$;
revoke all on function public.post_targets_fit(jsonb, jsonb) from public, anon, authenticated;

-- How many more posts a platform can still get out today: its free times left, less the posts not written yet.
create or replace function public.post_room_today(p_user uuid, p_platform text) returns integer
language sql stable security definer set search_path = public
as $$
  with t as (select public.user_today(p_user) as today, public.schedule_timezone(p_user) as tz, public.schedule_gap(p_platform) as gap,
    now() + make_interval(mins => (public.schedule_rules()->>'leadMinutes')::integer) as earliest),
  free as (select (t.today + c.at::time) at time zone t.tz as at from t, unnest(public.schedule_candidate_times(p_user, p_platform)) c(at))
  select (select count(*) from free, t where free.at >= t.earliest
      and not exists (select 1 from public.schedule_slots s where s.user_id = p_user and s.platform = p_platform
        and s.status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published') and s.publish_at > free.at - t.gap and s.publish_at < free.at + t.gap)
      and not exists (select 1 from public.content_items c where c.user_id = p_user and c.department = 'post' and c.status = 'in_review'
        and c.body->'proposed'->>'platform' = p_platform and public.post_proposed_at(c.body) > free.at - t.gap and public.post_proposed_at(c.body) < free.at + t.gap))::integer
    - (select count(*) from public.content_items c, t where c.user_id = p_user and c.department = 'post' and c.day = t.today
        and c.status in ('planned', 'drafting') and c.body->'targets' ? p_platform)::integer
$$;
revoke all on function public.post_room_today(uuid, text) from public, anon, authenticated;

-- One day's posts against its slots (`[{slot, targets}]`). A post already written, skipped or being written takes its
-- slot and is never touched. A planned one takes the slot of its platform, and its number. `p_trim` deletes the planned
-- posts left over, except the founder's own ideas and those for `p_idle` (platforms on in the plan with no account now); `p_add` plans one for each
-- slot left, and these come back; after noon, today takes only as many as it still has times for. A day the founder does
-- not post on has no slots.
create or replace function public.post_day_sync(p_user uuid, p_day date, p_slots jsonb, p_trim boolean, p_add boolean, p_idle text[] default '{}')
returns setof jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_n integer := coalesce(jsonb_array_length(p_slots), 0);
  v_used boolean[] := array_fill(false, array[greatest(coalesce(jsonb_array_length(p_slots), 0), 1)]);
  v_kept uuid[] := '{}';
  v_row record;
  v_rest jsonb;
  v_t jsonb;
  v_hit integer;
  v_pass integer;
  i integer;
  v_id uuid;
  v_late boolean := p_day = public.user_today(p_user) and extract(hour from now() at time zone public.schedule_timezone(p_user)) >= 12;
begin
  if not public.posting_day_on(p_user, p_day) then
    v_n := 0;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cmo_fill_day_slots:' || p_user::text || ':' || p_day::text, 0));
  -- A post of its own on several platforms can stand for several slots (X and Threads split after it was written).
  for v_row in
    select c.id, c.body->'targets' as targets from public.content_items c
    where c.user_id = p_user and c.department = 'post' and c.day = p_day and jsonb_typeof(c.body->'slot') = 'number'
      and public.posting_plan_targets(c.body->'targets') is not null
      and (c.status <> 'planned' or exists (select 1 from public.cmo_runs r where r.user_id = p_user and r.kind = 'post_draft'
        and r.status in ('queued', 'running') and r.input->>'item_id' = c.id::text))
    order by (c.body->>'slot')::numeric, c.created_at, c.id
  loop
    v_kept := v_kept || v_row.id;
    v_rest := v_row.targets;
    v_hit := null;
    for i in 1 .. v_n loop
      if not v_used[i] and p_slots->(i - 1)->'targets' = v_row.targets then
        v_used[i] := true; v_hit := i; exit;
      end if;
    end loop;
    if v_hit is null then
      for i in 1 .. v_n loop
        v_t := p_slots->(i - 1)->'targets';
        if not v_used[i] and v_rest @> v_t then
          v_used[i] := true; v_hit := i;
          v_rest := (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(v_rest) e where not v_t @> jsonb_build_array(e));
        end if;
      end loop;
    end if;
    if v_hit is null then
      for i in 1 .. v_n loop
        if not v_used[i] and p_slots->(i - 1)->'targets' ?| array(select jsonb_array_elements_text(v_row.targets)) then
          v_used[i] := true; exit;
        end if;
      end loop;
    end if;
  end loop;

  -- The planned ones: first those that fit a slot exactly, then the same platform. The founder's own words come first.
  for v_pass in 1 .. 2 loop
    for v_row in
      select c.id, c.body->'targets' as targets from public.content_items c
      where c.user_id = p_user and c.department = 'post' and c.day = p_day and c.status = 'planned' and jsonb_typeof(c.body->'slot') = 'number'
        and public.posting_plan_targets(c.body->'targets') is not null and not c.id = any(v_kept)
      order by (c.body ? 'plan' or c.body->>'planned_from' is not distinct from 'day_fill'), (c.body->>'slot')::numeric, c.created_at, c.id
    loop
      for i in 1 .. v_n loop
        v_t := p_slots->(i - 1)->'targets';
        if not v_used[i] and (v_t = v_row.targets or (v_pass = 2 and public.post_targets_fit(v_t, v_row.targets))) then
          v_used[i] := true;
          v_kept := v_kept || v_row.id;
          update public.content_items c set body = c.body || jsonb_build_object('targets', v_t, 'slot', (p_slots->(i - 1)->>'slot')::int),
            platform = public.platform_profile(v_t->>0)->>'label', updated_at = now()
          where c.id = v_row.id and (c.body->'targets' <> v_t or (c.body->>'slot')::numeric <> (p_slots->(i - 1)->>'slot')::int);
          exit;
        end if;
      end loop;
    end loop;
  end loop;

  if p_trim then
    for v_row in
      select c.id from public.content_items c
      where c.user_id = p_user and c.department = 'post' and c.day = p_day and c.status = 'planned' and jsonb_typeof(c.body->'slot') = 'number'
        and public.posting_plan_targets(c.body->'targets') is not null and not c.id = any(v_kept)
        and not array(select jsonb_array_elements_text(c.body->'targets')) <@ p_idle
        and c.body->>'source' is distinct from 'founder'
    loop
      -- Its work order goes with it, or the team's list keeps a task for a post that is gone.
      perform public.work_order_move(o.id, 'cancelled', 'Dropped from the posting plan')
      from public.work_orders o where o.item_id = v_row.id and o.status in ('queued', 'deferred');
      delete from public.content_items where id = v_row.id;
    end loop;
  end if;
  if p_add then
    for i in 1 .. v_n loop
      continue when v_used[i];
      v_t := p_slots->(i - 1)->'targets';
      continue when v_late and not exists (select 1 from jsonb_array_elements_text(v_t) p where public.post_room_today(p_user, p) > 0);
      insert into public.content_items (user_id, department, platform, day, idea, reason, body)
      values (p_user, 'post', left(coalesce(public.platform_profile(v_t->>0)->>'label', 'X'), 20), p_day,
        'Today''s post, from your content plan', 'A slot your posting plan has and the week plan did not fill.',
        jsonb_build_object('slot', (p_slots->(i - 1)->>'slot')::int, 'targets', v_t, 'news', 'hook', 'planned_from', 'day_fill'))
      returning id into v_id;
      return next jsonb_build_object('id', v_id, 'slot', (p_slots->(i - 1)->>'slot')::int);
    end loop;
  end if;
  return;
end;
$$;
revoke all on function public.post_day_sync(uuid, date, jsonb, boolean, boolean, text[]) from public, anon, authenticated;

create or replace function public.cmo_fill_day_slots(p_user uuid, p_day date, p_items jsonb) returns setof jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_slots jsonb;
begin
  if p_user is null or p_day is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 15 then
    raise exception 'These slots are not valid.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('slot', (e->>'slot')::numeric::int, 'targets', e->'targets') order by (e->>'slot')::numeric), '[]'::jsonb) into v_slots
  from jsonb_array_elements(p_items) e
  where case when jsonb_typeof(e->'slot') = 'number' then (e->>'slot')::numeric between 0 and 14 and (e->>'slot')::numeric = trunc((e->>'slot')::numeric) else false end
    and public.posting_plan_targets(e->'targets') is not null;
  return query select * from public.post_day_sync(p_user, p_day, v_slots, false, true);
end;
$$;

-- The planned week follows the posting plan, today to the end of this week (or of the plan, when it runs longer).
-- Today's new posts are written by the next hourly pass; on a Monday only once the week plan of that day is done, which
-- replaces them. A founder who never saved a plan has the default one (TS `defaultPostingPlan`). Returns how many days
-- it went over.
create or replace function public.retarget_planned_posts(p_user uuid) returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_plan jsonb;
  v_text jsonb;
  v_own text[];
  v_paused text[];
  v_live text[];
  v_idle text[] := '{}';
  v_shared text[];
  v_slots jsonb;
  v_today date := public.user_today(p_user);
  v_last date;
  v_day date;
  v_any boolean;
  v_add boolean;
  v_now boolean;
  v_chosen jsonb;
  v_days integer := 0;
begin
  select posting_plan->'text', coalesce(agents_own_posts, '{}'::text[]) || array['linkedin', 'facebook'], coalesce(agents_paused, '{}'::text[])
    into v_plan, v_own, v_paused from public.profiles where id = p_user;
  v_live := array(select distinct platform from public.social_accounts where user_id = p_user and status = 'connected');
  v_any := v_live && array['x', 'threads', 'linkedin', 'facebook'];
  if v_plan is null or jsonb_typeof(v_plan) is distinct from 'object' then
    if not v_any then
      return 0;
    end if;
    select body->'channels' into v_chosen from public.marketing_documents_latest where user_id = p_user and kind = 'post_plan';
    select jsonb_object_agg(p, case when p = any(v_live) or (jsonb_typeof(v_chosen) = 'array' and v_chosen ? p) then 1 else 0 end) into v_plan
    from unnest(array['x', 'threads', 'linkedin', 'facebook']) p;
  end if;
  -- The plan as it runs (TS `connectedOnly`, `activeOnly`). With no account at all the saved counts stand.
  select jsonb_object_agg(p, case when p = any(v_paused) or (v_any and not p = any(v_live)) then 0
      else coalesce(trunc((v_plan->>p)::numeric), 0)::int end) into v_text
  from unnest(array['x', 'threads', 'linkedin', 'facebook']) p;
  if v_any then
    v_idle := array(select p from unnest(array['x', 'threads', 'linkedin', 'facebook']) p
      where not p = any(v_live) and not p = any(v_paused) and coalesce((v_plan->>p)::numeric, 0) >= 1);
  end if;

  -- The day's slots as `dayTargets` builds them (TS `posting-plan.ts`, kept in step with this body): the shared ones
  -- first, then each platform that writes its own.
  v_shared := array(select p from unnest(array['x', 'threads', 'linkedin', 'facebook']) with ordinality u(p, o) where not (p = any(v_own)) order by o);
  select coalesce(jsonb_agg(jsonb_build_object('slot', n - 1, 'targets', targets) order by n), '[]'::jsonb) into v_slots
  from (
    select row_number() over (order by grp, k) as n, targets from (
      select 0 as grp, i as k, (select jsonb_agg(p order by o) from unnest(v_shared) with ordinality u(p, o) where (v_text->>p)::int > i) as targets
      from generate_series(0, (select coalesce(max((v_text->>p)::int), 0) from unnest(v_shared) p) - 1) i
      union all
      select u.o::int, g, jsonb_build_array(u.p)
      from unnest(array['x', 'threads', 'linkedin', 'facebook']) with ordinality u(p, o)
        cross join lateral generate_series(1, (v_text->>u.p)::int) g
      where u.p = any(v_own)
    ) s
  ) t;

  -- Nothing is planned ahead for an account that could not write it.
  v_add := v_any and public.cmo_paid(p_user);
  v_now := extract(isodow from v_today) <> 1 or exists (select 1 from public.cmo_runs where user_id = p_user and kind = 'plan_week' and status = 'done'
    and (finished_at at time zone public.schedule_timezone(p_user))::date = v_today);
  v_last := greatest(date_trunc('week', v_today)::date + 6, (select max(day) from public.content_items
    where user_id = p_user and department = 'post' and status = 'planned' and jsonb_typeof(body->'slot') = 'number'));
  for v_day in select d::date from generate_series(v_today, v_last, interval '1 day') d loop
    perform public.post_day_sync(p_user, v_day, v_slots, true, v_add and (v_day > v_today or v_now), v_idle);
    v_days := v_days + 1;
  end loop;
  return v_days;
end;
$$;

-- What the schedule gave the posts just planned: only a stand-in takes one, and once.
create or replace function public.cmo_slot_ideas(p_user uuid, p_items jsonb) returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_count integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'These ideas are not valid.' using errcode = '22023';
  end if;
  update public.content_items c set idea = left(btrim(e->>'idea'), 300), reason = left(coalesce(e->>'reason', ''), 300),
    body = c.body || jsonb_build_object('plan', public.week_plan_clean(e->'plan'), 'angle', case when e->'plan'->'business' = 'true'::jsonb then 'cta' else 'share' end),
    updated_at = now()
  from jsonb_array_elements(p_items) e
  where c.id::text = e->>'id' and c.user_id = p_user and c.status = 'planned' and c.body->>'planned_from' = 'day_fill' and not c.body ? 'plan'
    and btrim(coalesce(e->>'idea', '')) <> '' and public.week_plan_clean(e->'plan') is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.cmo_slot_ideas(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.cmo_slot_ideas(uuid, jsonb) to service_role;

create or replace function public.set_agent_flags(p_platform text, p_paused boolean DEFAULT NULL::boolean, p_own_posts boolean DEFAULT NULL::boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_platform text := lower(btrim(coalesce(p_platform, '')));
  v_paused text[];
  v_own text[];
begin
  if v_platform is null or v_platform not in ('x', 'threads', 'linkedin', 'facebook', 'reddit') then
    raise exception 'An agent is one of X, Threads, LinkedIn, Facebook or Reddit.' using errcode = '22023';
  end if;
  if p_paused is null and p_own_posts is null then
    raise exception 'Say what to change: paused, writes its own posts, or both.' using errcode = '22023';
  end if;

  select agents_paused, agents_own_posts into v_paused, v_own from public.profiles where id = v_user for update;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;

  if p_paused is not null then
    v_paused := case when p_paused
      then (select array(select distinct unnest(v_paused || array[v_platform]) order by 1))
      else array_remove(v_paused, v_platform) end;
  end if;
  if p_own_posts is not null then
    v_own := case when p_own_posts
      then (select array(select distinct unnest(v_own || array[v_platform]) order by 1))
      else array_remove(v_own, v_platform) end;
  end if;

  update public.profiles set agents_paused = v_paused, agents_own_posts = v_own where id = v_user;
  -- Either switch changes the week's slots, and the week is already on the calendar: it follows now.
  perform public.retarget_planned_posts(v_user);
  return jsonb_build_object('paused', to_jsonb(v_paused), 'ownPosts', to_jsonb(v_own));
end;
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
    -- A post is proposed only for a day the founder posts on.
    continue when p_platform in ('x', 'threads', 'linkedin', 'facebook') and not public.posting_day_on(p_user, v_today + v_day);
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
      -- A draft that waits for the founder is one of the day's posts too.
      continue when public.schedule_day_count(p_user, p_platform, v_at, null)
        + (select count(*) from public.content_items c
           where c.user_id = p_user and c.department = 'post' and c.status = 'in_review'
             and c.id is distinct from p_item and c.body->'proposed'->>'platform' = p_platform
             and (public.post_proposed_at(c.body) at time zone v_tz)::date = (v_at at time zone v_tz)::date) >= v_cap;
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
  -- A post the founder wrote the idea of or moved stays, and keeps its slot.
  delete from public.content_items where user_id = p_user and status = 'planned' and day >= public.user_today(p_user)
    and body->>'source' is distinct from 'founder' and not body ? 'moved';
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_day := (v_item->>'day')::date;
    if v_day < public.user_today(p_user) or v_day > public.user_today(p_user) + 13 then
      continue;
    end if;
    continue when v_item->>'department' = 'post' and (not public.posting_day_on(p_user, v_day) or exists (select 1 from public.content_items c
      where c.user_id = p_user and c.department = 'post' and c.day = v_day and c.status = 'planned' and (c.body->>'source' = 'founder' or c.body ? 'moved') and c.body->'slot' = v_item->'slot'));
    v_targets := case when v_item->>'department' = 'post' then public.posting_plan_targets(v_item->'targets') end;
    v_sources := case when v_item->>'department' = 'post' then public.post_sources_clean(p_user, v_item->'sources') end;
    insert into public.content_items (user_id, run_id, department, platform, day, idea, reason, wants_image, body)
    values (
      p_user, p_run, v_item->>'department', left(v_item->>'platform', 20), v_day,
      left(v_item->>'idea', 300), left(coalesce(v_item->>'reason', ''), 300),
      coalesce(v_item->>'department' = 'post' and jsonb_typeof(v_item->'image') = 'boolean' and (v_item->>'image')::boolean, false),
      (case
        when v_targets is null then '{}'::jsonb
        when jsonb_typeof(v_item->'slot') = 'number' and (v_item->>'slot')::numeric in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14)
          then jsonb_build_object('targets', v_targets, 'slot', (v_item->>'slot')::int)
        else jsonb_build_object('targets', v_targets)
      end) || jsonb_strip_nulls(jsonb_build_object(
        'sources', v_sources,
        -- The planner's angle (owner, 2026-11-24): about four posts in five share, one asks to try the product.
        'angle', case when v_item->>'department' = 'post' and v_item->>'angle' in ('share', 'cta') then v_item->>'angle' end,
        -- How the post uses an X News story (owner, 2026-11-27): required, hook or none; anything else is dropped and
        -- the draft reads it as hook.
        'news', case when v_item->>'department' = 'post' and v_item->>'news' in ('required', 'hook', 'none') then v_item->>'news' end,
        -- What the founder's content plan asks for on this weekday: their words, not a planner's.
        'source', case when v_item->>'department' = 'post' and v_item->>'source' = 'content_plan' then 'content_plan' end,
        -- A post planned with no Library sources from the founder's brief or the first week (onboarding): the draft
        -- writes it without sources instead of refusing it for an empty Library.
        -- What the week's schedule gave the post (`week_plan_clean`).
        'plan', case when v_item->>'department' = 'post' then public.week_plan_clean(v_item->'plan') end,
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

-- The day's planned posts with the time each is likely to get, by the same rules as `schedule_pick_time`, in the order
-- they are written. No time: the day has none left.
create or replace function public.planned_post_times() returns table (id uuid, at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_user uuid := public.require_user();
  v_tz text := public.schedule_timezone(v_user);
  v_today date := public.user_today(v_user);
  v_earliest timestamptz := now() + make_interval(mins => (public.schedule_rules()->>'leadMinutes')::integer);
  v_row record;
  v_day date;
  v_taken jsonb := '{}';
  v_gap interval;
  v_time text;
  v_at timestamptz;
begin
  for v_row in
    select c.id, c.day, c.body->'targets'->>0 as platform from public.content_items c
    where c.user_id = v_user and c.department = 'post' and c.status in ('planned', 'drafting') and c.day >= v_today
      and public.posting_plan_targets(c.body->'targets') is not null
    order by c.day, (c.body->>'slot')::numeric nulls last, c.created_at, c.id limit 500
  loop
    if v_row.day is distinct from v_day then
      v_day := v_row.day;
      v_taken := '{}';
    end if;
    v_gap := public.schedule_gap(v_row.platform);
    id := v_row.id;
    at := null;
    foreach v_time in array public.schedule_candidate_times(v_user, v_row.platform) loop
      v_at := (v_day + v_time::time) at time zone v_tz;
      continue when v_at < v_earliest or coalesce(v_taken->v_row.platform, '[]') ? v_time;
      continue when exists (select 1 from public.schedule_slots s where s.user_id = v_user and s.platform = v_row.platform
        and s.status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published') and s.publish_at > v_at - v_gap and s.publish_at < v_at + v_gap);
      continue when exists (select 1 from public.content_items c where c.user_id = v_user and c.department = 'post' and c.status = 'in_review'
        and c.body->'proposed'->>'platform' = v_row.platform and public.post_proposed_at(c.body) > v_at - v_gap and public.post_proposed_at(c.body) < v_at + v_gap);
      at := v_at;
      v_taken := v_taken || jsonb_build_object(v_row.platform, coalesce(v_taken->v_row.platform, '[]') || to_jsonb(v_time));
      exit;
    end loop;
    return next;
  end loop;
end;
$$;
revoke all on function public.planned_post_times() from public, anon;
grant execute on function public.planned_post_times() to authenticated;

-- A planned post of the founder's that no draft has started on, locked; raises when there is none.
create or replace function public.planned_post_mine(p_user uuid, p_item uuid) returns public.content_items
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.content_items;
begin
  select * into v_row from public.content_items where id = p_item and user_id = p_user and department = 'post' for update;
  if not found then
    raise exception 'This post is no longer planned.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'planned' or exists (select 1 from public.cmo_runs r where r.user_id = p_user and r.kind = 'post_draft'
     and r.status in ('queued', 'running') and r.input->>'item_id' = p_item::text) then
    raise exception 'Ferreto has started writing this post. Change it when it reaches your drafts.' using errcode = 'P0001';
  end if;
  return v_row;
end;
$$;
revoke all on function public.planned_post_mine(uuid, uuid) from public, anon, authenticated;

-- Moves a planned post to another day. Each day keeps the number of posts the plan gives it, so the two days swap when
-- the other one has a planned post for the same place. Returns whether they did.
create or replace function public.move_planned_post(p_item uuid, p_day date) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_other public.content_items;
  v_slot integer;
  v_full text;
begin
  if p_day is null or p_day < public.user_today(v_user) or p_day > public.user_today(v_user) + 13 then
    raise exception 'Pick a day in the next two weeks.' using errcode = '22023';
  end if;
  if not public.posting_day_on(v_user, p_day) then
    raise exception 'You do not post on that day. Change your posting days in the plan first.' using errcode = '22023';
  end if;
  -- One move at a time, and never beside the fill of either day.
  perform pg_advisory_xact_lock(hashtextextended('cmo_fill_day_slots:' || v_user::text || ':' || d::text, 0))
  from (select distinct d from unnest(array[p_day, (select day from public.content_items where id = p_item and user_id = v_user)]) d where d is not null order by d) days;
  v_row := public.planned_post_mine(v_user, p_item);
  if v_row.day = p_day then
    return jsonb_build_object('swapped', false);
  end if;
  select c.* into v_other from public.content_items c
  where c.user_id = v_user and c.department = 'post' and c.day = p_day and c.status = 'planned' and public.post_targets_fit(c.body->'targets', v_row.body->'targets')
    and not exists (select 1 from public.cmo_runs r where r.user_id = v_user and r.kind = 'post_draft' and r.status in ('queued', 'running') and r.input->>'item_id' = c.id::text)
  order by (c.body->'targets' = v_row.body->'targets') desc, (c.body->'slot' = v_row.body->'slot') desc, c.created_at, c.id limit 1 for update;
  if found then
    -- Day, slot and platforms change places; the ideas are what moved. Both stay where the founder put them (`moved`).
    update public.content_items set day = v_row.day, platform = v_row.platform, updated_at = now(),
      body = body || jsonb_build_object('slot', v_row.body->'slot', 'targets', v_row.body->'targets', 'moved', true) where id = v_other.id;
    update public.content_items set day = p_day, platform = v_other.platform, updated_at = now(),
      body = body || jsonb_build_object('slot', v_other.body->'slot', 'targets', v_other.body->'targets', 'moved', true) where id = v_row.id;
  else
    select public.schedule_platform_label(p) into v_full from jsonb_array_elements_text(v_row.body->'targets') p
    where (select count(*) from public.content_items c where c.user_id = v_user and c.department = 'post' and c.day = p_day and c.status <> 'skipped' and c.body->'targets' ? p)
      >= public.schedule_day_cap(v_user, p) limit 1;
    if v_full is not null then
      raise exception 'That day already has its % posts.', v_full using errcode = 'P0001';
    end if;
    select n into v_slot from generate_series(0, 14) n
    where not exists (select 1 from public.content_items c where c.user_id = v_user and c.department = 'post' and c.day = p_day and c.body->'slot' = to_jsonb(n)) order by n limit 1;
    update public.content_items set day = p_day, updated_at = now(), body = body || jsonb_build_object('slot', coalesce(v_slot, 14), 'moved', true) where id = v_row.id;
  end if;
  update public.work_orders o set due_at = (c.day + interval '23 hours 59 minutes') at time zone 'UTC', updated_at = now()
  from public.content_items c where o.item_id = c.id and c.id in (v_row.id, v_other.id) and o.status in ('queued', 'deferred');
  return jsonb_build_object('swapped', v_other.id is not null);
end;
$$;
revoke all on function public.move_planned_post(uuid, date) from public, anon;
grant execute on function public.move_planned_post(uuid, date) to authenticated;

-- The founder's own idea for a planned post: it is written from their words, and the Library's idea is free again.
create or replace function public.edit_planned_post(p_item uuid, p_idea text) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := public.require_user();
  v_idea text := btrim(regexp_replace(coalesce(p_idea, ''), '\s+', ' ', 'g'));
begin
  if char_length(v_idea) not between 3 and 300 then
    raise exception 'Write the idea in 3 to 300 characters.' using errcode = '22023';
  end if;
  perform public.planned_post_mine(v_user, p_item);
  update public.content_items set idea = v_idea, reason = 'Your idea.', updated_at = now(),
    body = (body - 'plan' - 'sources' - 'planned_from' - 'angle' - 'news') || '{"source": "founder"}'::jsonb where id = p_item;
end;
$$;
revoke all on function public.edit_planned_post(uuid, text) from public, anon;
grant execute on function public.edit_planned_post(uuid, text) to authenticated;

-- The draft keeps whose idea it is (`source`): without it the guard below never sees the founder's own.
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
        body = (p_body - 'targets' - 'slot' - 'sources' - 'source')
          || jsonb_strip_nulls(jsonb_build_object('targets', body->'targets', 'slot', body->'slot', 'source', body->'source',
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

-- A stranger's page can ask for a link or a name in what it says. A post that may come from one and carries either waits
-- for the founder, whatever Auto-schedule says. Only a fact about their own business (`from` with no topic) is not from
-- the web: an idea on a topic, a second version of an older post and a post from Library conversations all may be, with or
-- without the page's address. Any `name.ending` counts as a link: a list of endings always misses some. Read as X and
-- browsers read it: full-width signs as plain ones, hidden characters gone.
create or replace function public.post_from_web_points_out(p_body jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select (coalesce(p_body->'from'->>'url', '') <> '' or coalesce(p_body->'from'->>'topic', '') <> '' or coalesce(p_body->>'again', '') <> ''
      or coalesce(p_body->'sources', '[]'::jsonb) not in ('[]'::jsonb, 'null'::jsonb))
    and regexp_replace(normalize(coalesce(p_body->>'text', ''), NFKC), '[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFE00-\uFE0F\uFEFF]', '', 'g')
      ~* '(https?://|www\.|(^|[^a-z0-9])@[a-z0-9_]{2,}|[[:alnum:]-][.\u3002][[:alpha:]]{2,})'
$$;
revoke all on function public.post_from_web_points_out(jsonb) from public, anon, authenticated;

create or replace function public.post_autopilot_at(p_user uuid, p_ref_kind text, p_ref_id uuid, p_snapshot jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_p jsonb := p_snapshot->'proposed';
  v_profile public.profiles;
  v_item public.content_items;
  v_at timestamptz;
  v_auto timestamptz;
begin
  if p_snapshot->>'kind' is distinct from 'post' or p_ref_kind <> 'content_item' or p_snapshot ? 'thread'
     or v_p is null or v_p->>'mode' is distinct from 'publish' then
    return null;
  end if;
  select * into v_profile from public.profiles where id = p_user;
  if not found or v_profile.cmo_paused_at is not null or v_profile.autopilot_paused
     or v_profile.plan not in ('starter', 'creator')
     or not (v_p->>'platform' = any (v_profile.autopilot_platforms)) then
    return null;
  end if;
  select * into v_item from public.content_items where id = p_ref_id and user_id = p_user and department = 'post';
  -- A brief the founder wrote in the chat is theirs to read before it goes out. So is a post that opens from X News
  -- (Part B7): the story's summary is written by a model and can be wrong.
  if not found or v_item.status <> 'in_review' or v_item.body->>'source' in ('cmo_chat', 'founder') or public.post_from_web_points_out(v_item.body)
     or (jsonb_typeof(v_item.body->'news') = 'object' and coalesce(v_item.body->'news'->>'name', '') <> '') then
    return null;
  end if;
  if not exists (select 1 from public.social_accounts a
                 where a.user_id = p_user and a.platform = v_p->>'platform' and a.status = 'connected'
                   and a.id::text = v_p->>'account_id') then
    return null;
  end if;
  begin
    v_at := (v_p->>'at')::timestamptz;
  exception when others then
    return null;
  end;
  -- Approved a quarter of an hour before its time at the latest, so the slot is waiting when the sweep looks.
  v_auto := least(now() + make_interval(hours => v_profile.autopilot_hours), v_at - interval '15 minutes');
  if v_auto < now() + public.autopilot_min_window() then
    return null;
  end if;
  return v_auto;
end;
$$;

create or replace function public.post_autopilot_still_on(p_card public.approvals) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p_card.kind = 'post' and p_card.ref_kind = 'content_item' and not (p_card.snapshot ? 'thread')
    and p_card.snapshot->'proposed'->>'mode' = 'publish'
    and exists (select 1 from public.profiles p
                where p.id = p_card.user_id and p.cmo_paused_at is null and not p.autopilot_paused
                  and p.plan in ('starter', 'creator')
                  and p_card.snapshot->'proposed'->>'platform' = any (p.autopilot_platforms))
    and exists (select 1 from public.content_items c
                where c.id = p_card.ref_id and c.user_id = p_card.user_id and c.status = 'in_review'
                  and coalesce(c.body->>'source', '') not in ('cmo_chat', 'founder') and not public.post_from_web_points_out(c.body)
                  -- The same test as the card's: a story with a headline (`approval_snapshot_base`).
                  and not (jsonb_typeof(c.body->'news') = 'object' and coalesce(c.body->'news'->>'name', '') <> ''))
    and exists (select 1 from public.social_accounts a
                where a.user_id = p_card.user_id and a.status = 'connected'
                  and a.platform = p_card.snapshot->'proposed'->>'platform'
                  and a.id::text = p_card.snapshot->'proposed'->>'account_id');
$$;
