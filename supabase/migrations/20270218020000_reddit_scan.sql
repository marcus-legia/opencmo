-- The Reddit scan (owner, 2026-12-18: "Reddit giờ chỉ đi scan subreddit để kéo rules về thôi chứ ko sale scan như
-- trước nữa, hoặc kéo các bài view cao trong 3 ngày hoặc trong ngày").
--
-- `reddit_scan` replaces what `sales_scan` did on Reddit, and it is a smaller thing on purpose: it reads a
-- community's rules into the library every founder shares, and the posts that did best there in the last day or
-- three. It looks for nobody, scores nobody and drafts no reply.
--
-- `sales_scan` stays a valid kind here while its code is still in the tree; the runs already in the table keep their
-- rows either way, so nothing is removed from the constraint in this migration.
--
-- Price 1, not the scan's 5: one listing and one rules read per community, against the five searches, the post reads
-- and the scoring and drafting calls a Sales scan paid for.

alter table public.cmo_runs drop constraint if exists cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind = any (array[
  'onboard', 'plan_week', 'post_draft', 'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory',
  'review_week', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research',
  'distill_ratings', 'repurpose_post', 'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft',
  'reddit_scan'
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
    -- Reading a community (2026-12-18): one listing and one rules read.
    when 'reddit_scan' then 1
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
    -- A community's rules are fresh for a week, so there is no reason to read many a day.
    when 'reddit_scan' then 10
    else 0 end
$$;
