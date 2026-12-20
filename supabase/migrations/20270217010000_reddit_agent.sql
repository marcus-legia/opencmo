-- The Reddit agent (plan docs/cmo/2026-12-17-plan-post-agent-theo-kenh.md, owner 2026-12-17). Reddit is its own
-- track, not a variant of the day's core post: its own calendar item with a title, its own cadence, its own
-- composer, and no automatic publishing (Reddit has closed its API to third parties, so nothing can post there
-- for the founder). Three changes, all additive:
--
--   1. `subreddit_rules.no_ai_posts` — a community that forbids AI-written posts. Separate from `verdict`, which
--      is about self-promotion: a sub can allow promotion and still remove a generated post, and the two are
--      read from different rules. The draft is written either way (owner, 2026-12-18); where this is true the
--      card carries the warning and the founder rewrites it in their own words.
--   2. `save_posting_plan` takes an optional `reddit` section. The unit is posts a week PER SUBREDDIT, because
--      that is the unit the rules use: two a week across two subs is ordinary, two a week in one sub breaks
--      "one self-post a week" in most communities. A plan saved with only `text` and `video` stays valid and
--      reads as none.
--   3. `reddit_draft` joins the run kinds, at the price and the daily cap of a post draft.
--
-- `posting_plan_targets` is deliberately left alone: a Reddit post carries no `targets`, because it is never one
-- of the day's fanned-out variants.

alter table public.subreddit_rules add column if not exists no_ai_posts boolean not null default false;

comment on column public.subreddit_rules.no_ai_posts is
  'True when the community''s rules forbid AI-generated posts. The draft is still written; its card carries the warning.';

-- Run kinds: everything that was there, plus `reddit_draft`.
alter table public.cmo_runs drop constraint if exists cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind = any (array[
  'onboard', 'plan_week', 'post_draft', 'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory',
  'review_week', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research',
  'distill_ratings', 'repurpose_post', 'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft'
]));

-- Both bodies are re-stated whole: `create or replace` takes the whole body, so a partial edit drops the rest.
create or replace function public.cmo_job_price(p_kind text) returns integer
  language sql immutable
  set search_path to ''
as $$
  select case p_kind when 'plan_week' then 1 when 'post_draft' then 1 when 'sales_scan' then 5
    when 'competitor_research' then 2 when 'pull_metrics' then 0 when 'summarize_memory' then 0 when 'review_week' then 0
    when 'write_caption' then 1 when 'write_video_brief' then 1 when 'publish_post' then 0 when 'niche_video_research' then 2
    when 'repurpose_post' then 1
    when 'photo_caption' then 1
    -- Included in the plan (wave 2); `cmo_enqueue` keeps it paid-only.
    when 'sales_reply_drafts' then 0
    -- The Composer's AI check (2026-11-25).
    when 'compose_check' then 1
    -- A Reddit post costs what a post costs: one draft, one community's rules read from the shared library.
    when 'reddit_draft' then 1
    else 0 end
$$;

create or replace function public.cmo_job_daily_limit(p_kind text) returns integer
  language sql immutable
  set search_path to ''
as $$
  select case p_kind when 'plan_week' then 5 when 'post_draft' then 20 when 'sales_scan' then 3
    when 'competitor_research' then 2 when 'pull_metrics' then 2 when 'summarize_memory' then 1 when 'review_week' then 1
    when 'write_caption' then 20 when 'publish_post' then 100
    -- cmo-review-3 2.2: one rating round a day (`cmo_rate_drafts`), with room for a retry.
    when 'distill_ratings' then 2
    when 'repurpose_post' then 20
    when 'sales_reply_drafts' then 5
    when 'compose_check' then 30
    -- The same cap as a post draft: the founder reads these one at a time either way.
    when 'reddit_draft' then 20
    else 0 end
$$;

-- The posting plan, now with an optional Reddit section. Everything else is the definition as it stands.
create or replace function public.save_posting_plan(p_plan jsonb) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_key text;
  v_val jsonb;
  v_slots jsonb[];
  v_n integer;
  v_most integer;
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

  -- The day's slots as `dayTargets` builds them: slot i goes to every platform (in X, Threads, LinkedIn order) whose
  -- count is above i. Reddit is not in here: it is its own track, never a target of the day's core post.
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
