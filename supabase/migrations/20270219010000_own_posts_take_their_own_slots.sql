-- "Writes its own posts" does something now (owner, 2026-12-19). The flag was stored and read by nothing: a channel
-- switched on still shared the day's core post, so the page promised a writer that did not exist.
--
-- One idea, in `dayTargets` (TS) and here: a channel in `profiles.agents_own_posts` leaves the shared pool and takes
-- slots of its own, one per post a day. `plan_week` writes one idea per slot, so that channel's posts are its own
-- subjects rather than the day's story reworded, and each costs its own draft.
--
-- This re-states `save_posting_plan` of 20270217010000 — the newest definition, checked before writing (a migration
-- built on an older copy silently drops whatever a later one added).

-- The retarget, in one place: `save_posting_plan` runs it when the counts change, and `set_agent_flags` when a
-- channel starts or stops writing its own posts. Two callers, one body — the slot rule must not be written twice.
create or replace function public.retarget_planned_posts(p_user uuid) returns integer
  language plpgsql security definer
  set search_path to 'public'
as $$
declare
  v_plan jsonb;
  v_own text[];
  v_shared text[];
  v_slots jsonb[];
  v_n integer;
  v_most integer;
  v_moved integer;
begin
  select posting_plan, coalesce(agents_own_posts, '{}'::text[]) into v_plan, v_own
  from public.profiles where id = p_user;
  if v_plan is null or jsonb_typeof(v_plan->'text') is distinct from 'object' then
    return 0;
  end if;

  -- The day's slots as `dayTargets` builds them (TS `posting-plan.ts`, kept in step with this body):
  --   * a channel that does NOT write its own posts shares the day's story: slot i goes to every such platform (in
  --     X, Threads, LinkedIn, Facebook order) whose count is above i;
  --   * a channel in `agents_own_posts` leaves that pool and takes one slot of its own per post a day, after the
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
      where user_id = p_user and department = 'post' and status = 'planned' and day > current_date
    ) r
    where c.id = r.id;
    get diagnostics v_moved = row_count;
  end if;
  return coalesce(v_moved, 0);
end;
$$;

revoke all on function public.retarget_planned_posts(uuid) from public, anon, authenticated;
grant execute on function public.retarget_planned_posts(uuid) to service_role;

create or replace function public.save_posting_plan(p_plan jsonb) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_key text;
  v_val jsonb;
  v_old_text jsonb;
  v_keys text[];
begin
  if p_plan is null or jsonb_typeof(p_plan) <> 'object'
     or jsonb_typeof(p_plan->'text') is distinct from 'object' or jsonb_typeof(p_plan->'video') is distinct from 'object' then
    raise exception 'The posting plan needs a text and a video section.' using errcode = '22023';
  end if;
  -- `reddit` is optional: a plan saved before the Reddit agent has only text and video, and reads as none.
  select array_agg(k order by k) into v_keys from jsonb_object_keys(p_plan) k;
  if v_keys is distinct from array['text', 'video'] and v_keys is distinct from array['reddit', 'text', 'video'] then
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

  -- Reddit: posts a week per subreddit, 0 to 3. Three a week in one community is already more than most allow;
  -- the community's own rule caps it lower at draft time (`subreddit_rules`).
  if p_plan ? 'reddit' then
    if jsonb_typeof(p_plan->'reddit') <> 'object'
       or (select array_agg(k order by k) from jsonb_object_keys(p_plan->'reddit') k) is distinct from array['perWeekPerSub'] then
      raise exception 'The Reddit section holds perWeekPerSub only.' using errcode = '22023';
    end if;
    v_val := p_plan->'reddit'->'perWeekPerSub';
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and 3 then
      raise exception 'Reddit takes 0 to 3 posts a week in one community.' using errcode = '22023';
    end if;
  end if;

  select posting_plan->'text' into v_old_text from public.profiles where id = v_user for update;
  update public.profiles set posting_plan = p_plan where id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  if v_old_text is not distinct from p_plan->'text' then
    return p_plan;
  end if;

  perform public.retarget_planned_posts(v_user);
  return p_plan;
end;
$$;

-- The flags RPC, re-stated so turning the switch on moves the week already planned. The rest is 20270217030000.
create or replace function public.set_agent_flags(p_platform text, p_paused boolean default null, p_own_posts boolean default null)
  returns jsonb
  language plpgsql security definer
  set search_path to 'public'
as $$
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
  -- A channel that just started (or stopped) writing its own posts changes the week's slots, and the week is already
  -- on the calendar: the planned days are retargeted now rather than at the next Monday (2026-12-19). Only the days
  -- still ahead move, and `body.slot` stays the planner's.
  if p_own_posts is not null then
    perform public.retarget_planned_posts(v_user);
  end if;
  return jsonb_build_object('paused', to_jsonb(v_paused), 'ownPosts', to_jsonb(v_own));
end;
$$;

revoke all on function public.set_agent_flags(text, boolean, boolean) from public;

revoke all on function public.set_agent_flags(text, boolean, boolean) from public;
grant execute on function public.set_agent_flags(text, boolean, boolean) to authenticated;
