-- Twenty post drafts a day instead of ten (owner, 2026-12-14). Ten was reached three days running while the pillar
-- and hook work was being read on production, and the rolling 24-hour window then put the next slot six hours out,
-- so a change shipped in the morning could not be looked at until mid-afternoon. The cap exists to bound the model
-- spend per founder, which matters once there are founders; today it was only stopping the one reading the output.
--
-- Everything else is the definition as it stands, re-stated because `create or replace` takes the whole body.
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
    else 0 end
$$;
