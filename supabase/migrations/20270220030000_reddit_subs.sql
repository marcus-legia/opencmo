-- The Reddit agent writes on its own (owner, 2026-12-20: "reddit vẫn soạn draft theo số lượng yêu cầu"): each week,
-- `perWeekPerSub` posts in each of up to 5 communities. The communities are `posting_plan.reddit.subs`, chosen in the
-- Reddit agent's Settings; with none saved the cron takes the first five of the strategy's "Where they ask".
-- Rebuilt from 20270219010000_own_posts_take_their_own_slots.sql (its newest definition); only the Reddit section changes.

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

