-- 20270222030000: the first email for each person (cold outreach spec 04). A CMO job (`outreach_draft`) reads the
-- person's website and writes a subject and a body; the founder reads it on the Drafts tab, edits it, or asks for it
-- written again. Nothing is sent here (spec 05). Drafting is free for now, like the radar (pricing week).
--
-- How the radar found someone is never shown and never written into the email (owner, 2026-12-22: "bí mật").

begin;

-- `refresh_ingredients` (20270223030000) is here because production ran that migration first and may hold such runs.
alter table public.cmo_runs drop constraint cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind in ('onboard', 'plan_week', 'post_draft',
  'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory', 'review_week', 'write_caption',
  'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research', 'distill_ratings', 'repurpose_post',
  'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft', 'reddit_scan', 'refresh_ingredients',
  'outreach_zones',
  'outreach_draft'));

-- Rebuilt from 20270222015000 (their newest definitions); only `outreach_draft` is new.
create or replace function public.cmo_job_price(p_kind text) returns integer
  language sql immutable set search_path to ''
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
    -- Reading the founder's business into outreach zones (2026-12-22): free, Ferreto starts it on its own.
    when 'outreach_zones' then 0
    -- The first emails (2026-12-22): free until the pricing week, like the radar. The job itself drafts only for an
    -- account that has a plan (`cmo_paid`).
    when 'outreach_draft' then 0
    else 0 end
$$;

create or replace function public.cmo_job_daily_limit(p_kind text) returns integer
  language sql immutable set search_path to ''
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
    -- The zones change when the website does; three a day covers a retry and an edit.
    when 'outreach_zones' then 3
    -- One run drafts up to ten people and queues the next: 60 runs cover the 500 a day the radar allows, plus
    -- the founder's "write it again".
    when 'outreach_draft' then 60
    else 0 end
$$;

alter table public.outreach_people
  add column draft_subject text check (draft_subject is null or char_length(draft_subject) between 1 and 150),
  add column draft_body text check (draft_body is null or char_length(draft_body) between 1 and 5000),
  add column draft_at timestamptz,
  -- The founder changed the draft: Ferreto never writes over it.
  add column draft_edited_at timestamptz,
  add constraint outreach_people_draft_whole check ((draft_subject is null) = (draft_body is null)
    and (draft_subject is null) = (draft_at is null));
create index outreach_people_undrafted_idx on public.outreach_people (user_id, created_at desc)
  where draft_at is null and state in ('waiting', 'unchecked');

-- Queues the drafting job for a founder who has people without a first email. Never raises: the radar's end and the
-- page call it, and a paused account or a full day simply waits.
create or replace function public.outreach_drafts_start(p_user uuid, p_input jsonb default '{}'::jsonb)
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  if not exists (select 1 from public.outreach_people where user_id = p_user and draft_at is null
      and state in ('waiting', 'unchecked')) then
    return false;
  end if;
  if not public.cmo_paid(p_user) or public.cmo_paused(p_user) then
    return false;
  end if;
  perform public.cmo_enqueue(p_user, 'outreach_draft', coalesce(p_input, '{}'::jsonb));
  return true;
exception when sqlstate 'P0001' then
  return false;
end;
$$;
revoke all on function public.outreach_drafts_start(uuid, jsonb) from public, anon, authenticated;

-- The founder's page asks for drafts when people wait without one (no button).
create or replace function public.outreach_drafts_request()
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  return public.outreach_drafts_start(public.require_user(), '{}'::jsonb);
end;
$$;
revoke all on function public.outreach_drafts_request() from public, anon;
grant execute on function public.outreach_drafts_request() to authenticated;

-- The job saves one draft. A person the founder already decided on, or whose draft they edited, is left alone.
create or replace function public.outreach_draft_save(p_user uuid, p_person uuid, p_subject text, p_body text)
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  if char_length(coalesce(btrim(p_subject), '')) not between 1 and 150
     or char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'A draft needs a subject and a body.' using errcode = '22023';
  end if;
  update public.outreach_people
  set draft_subject = btrim(p_subject), draft_body = btrim(p_body), draft_at = now(), updated_at = now()
  where id = p_person and user_id = p_user and state in ('waiting', 'unchecked') and draft_edited_at is null;
  return found;
end;
$$;
revoke all on function public.outreach_draft_save(uuid, uuid, text, text) from public, anon, authenticated;

-- The founder's own words.
create or replace function public.outreach_draft_edit(p_person uuid, p_subject text, p_body text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  if char_length(coalesce(btrim(p_subject), '')) not between 1 and 150 then
    raise exception 'The subject must be 1 to 150 characters.' using errcode = '22023';
  end if;
  if char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;
  update public.outreach_people
  set draft_subject = btrim(p_subject), draft_body = btrim(p_body), draft_at = coalesce(draft_at, now()),
    draft_edited_at = now(), updated_at = now()
  where id = p_person and user_id = v_user and state in ('waiting', 'unchecked');
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.outreach_draft_edit(uuid, text, text) from public, anon;
grant execute on function public.outreach_draft_edit(uuid, text, text) to authenticated;

-- "Write it again": the draft goes, edits included, and a run for this one person is queued.
create or replace function public.outreach_draft_redo(p_person uuid)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  update public.outreach_people
  set draft_subject = null, draft_body = null, draft_at = null, draft_edited_at = null, updated_at = now()
  where id = p_person and user_id = v_user and state in ('waiting', 'unchecked');
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  perform public.cmo_enqueue(v_user, 'outreach_draft', jsonb_build_object('person', p_person));
end;
$$;
revoke all on function public.outreach_draft_redo(uuid) from public, anon;
grant execute on function public.outreach_draft_redo(uuid) to authenticated;

-- Rebuilt from 20270222015000: the end of a run also queues the drafts for the people it found.
create or replace function public.outreach_radar_finish(p_task uuid, p_status text, p_detail jsonb)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_task public.tasks;
  v_found int;
begin
  if p_status not in ('enough', 'short') then
    raise exception 'A radar run ends enough or short.' using errcode = '22023';
  end if;
  select * into v_task from public.tasks where id = p_task and kind = 'outreach_radar';
  if not found then
    raise exception 'That radar run is no longer running.' using errcode = 'P0002';
  end if;
  select count(*) into v_found from public.outreach_people where task_id = p_task and email is not null
    and state in ('waiting', 'unchecked');
  perform public.credit_settle(v_task.user_id, 'outreach_radar', p_task, v_found * public.outreach_radar_price(),
    'Outreach radar');
  update public.outreach_settings
  set status = p_status, updated_at = now(),
    status_detail = coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('found', v_found)
  where user_id = v_task.user_id and status <> 'off';
  perform public.outreach_drafts_start(v_task.user_id, '{}'::jsonb);
end;
$$;
revoke all on function public.outreach_radar_finish(uuid, text, jsonb) from public, anon, authenticated;

-- Rebuilt from 20270120060000 (its newest definition): the founder queues first emails only through
-- `outreach_drafts_request` and `outreach_draft_redo`, never with any input they like (security review 2026-12-22).
create or replace function public.enqueue_cmo_run(p_kind text, p_input jsonb default '{}'::jsonb)
returns public.cmo_runs language plpgsql security definer set search_path to 'public'
as $$
begin
  -- Posting is ordered only by Schedule, for a slot whose card the founder approved.
  -- The schedule's own jobs are free and spend provider money (the planner model, ScrapeCreators): only the schedule
  -- queues them (enqueue_cmo_run_for), never a direct call (review R5).
  if p_kind in ('publish_post', 'review_week', 'pull_metrics', 'summarize_memory', 'distill_ratings', 'repurpose_post',
      'photo_caption', 'outreach_draft') then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  return public.cmo_enqueue(public.require_user(), p_kind, p_input);
end;
$$;

commit;
