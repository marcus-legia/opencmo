-- The outreach jobs (cold outreach specs 01 and 04) again, after `20270223030000_ingredients`.
--
-- Main's ingredients migration rebuilt the job kinds, the daily limits and `enqueue_cmo_run` from main, where the
-- outreach jobs did not exist yet, and it runs after the outreach migrations. Each object is rebuilt here from that
-- newest body, with the outreach kinds put back as `20270222030000_outreach_drafts` had them. Their price stays 0:
-- `cmo_job_price` already answers 0 for any kind it does not name.

alter table public.cmo_runs drop constraint if exists cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind = any (array[
  'onboard', 'plan_week', 'post_draft', 'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory',
  'review_week', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research',
  'distill_ratings', 'repurpose_post', 'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft',
  'reddit_scan', 'refresh_ingredients', 'outreach_zones', 'outreach_draft'
]));

create or replace function public.cmo_job_daily_limit(p_kind text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_kind when 'plan_week' then 5 when 'post_draft' then 20 when 'sales_scan' then 3
    when 'competitor_research' then 2 when 'pull_metrics' then 2 when 'summarize_memory' then 1 when 'review_week' then 1
    -- Once a week; the second is for a day that failed.
    when 'refresh_ingredients' then 2
    when 'write_caption' then 20 when 'publish_post' then 100
    -- cmo-review-3 2.2: one rating round a day (`cmo_rate_drafts`), with room for a retry.
    when 'distill_ratings' then 2
    when 'repurpose_post' then 20
    when 'sales_reply_drafts' then 5
    when 'compose_check' then 30
    -- The same cap as a post draft: the founder reads these one at a time either way.
    when 'reddit_draft' then 20
    -- A community's rules are fresh for a week, so there is no reason to read many a day.
    when 'reddit_scan' then 10
    -- The zones change when the website does; three a day covers a retry and an edit.
    when 'outreach_zones' then 3
    -- One run drafts up to ten people and queues the next: 60 runs cover the 500 a day the radar allows, plus
    -- the founder's "write it again".
    when 'outreach_draft' then 60
    else 0 end
$$;

create or replace function public.enqueue_cmo_run(p_kind text, p_input jsonb DEFAULT '{}'::jsonb) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- Posting is ordered only by Schedule, for a slot whose card the founder approved.
  -- The schedule's own jobs are free and spend provider money (the planner model, ScrapeCreators): only the schedule
  -- queues them (enqueue_cmo_run_for), never a direct call (review R5). The first emails are queued by the radar and
  -- by the founder's "write it again" (`outreach_draft_redo`), never directly.
  if p_kind in ('publish_post', 'review_week', 'refresh_ingredients', 'pull_metrics', 'summarize_memory', 'distill_ratings', 'repurpose_post', 'photo_caption', 'outreach_draft') then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  return public.cmo_enqueue(public.require_user(), p_kind, p_input);
end;
$$;
