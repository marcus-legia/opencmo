-- Demo mode (owner, 2026-12-22): an account that never paid keeps everything its one scan made, reads all of it, and
-- can press nothing. No sample data and no trial. The web app refuses its writes (`withApi`); this file closes what a
-- signed-in browser could still call on the database itself.

-- One scan. A run that failed on our side still does not count (`start_cmo_run`).
create or replace function public.cmo_free_onboard_runs() returns integer
language sql immutable set search_path to '' as $$ select 1 $$;

-- What the one scan pays for: the week's plan, its first draft, one community read and one Reddit draft.
create or replace function public.cmo_first_run_free(p_user uuid, p_kind text) returns boolean
language sql stable security definer set search_path to '' as $$
  -- `reddit_scan` and the retired `sales_scan` are one kind throughout: the free read under the old name was the free read.
  select p_user is not null
    and p_kind in ('plan_week', 'post_draft', 'sales_scan', 'reddit_scan', 'reddit_draft')
    and not public.cmo_paid(p_user)
    -- The free read is of a community named in the documents onboarding writes: none yet, no free run.
    and (p_kind not in ('sales_scan', 'reddit_scan') or exists (
      select 1 from public.marketing_documents d where d.user_id = p_user and d.kind = 'product'))
    and not exists (
      select 1 from public.cmo_runs r
      where r.user_id = p_user and r.status in ('queued', 'running', 'done')
        and (r.kind = p_kind
          or (p_kind in ('sales_scan', 'reddit_scan') and r.kind in ('sales_scan', 'reddit_scan'))))
    -- A failed run gives the free run back, at most twice: runs made to fail cannot become free work every day.
    and (select count(*) from public.cmo_runs r
         where r.user_id = p_user and r.status = 'failed'
           and (r.kind = p_kind
             or (p_kind in ('sales_scan', 'reddit_scan') and r.kind in ('sales_scan', 'reddit_scan')))) < 3;
$$;

create function pg_temp.patch(p_name text, p_from text, p_to text) returns void
language plpgsql as $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(oid) into strict v_def from pg_proc
  where pronamespace = 'public'::regnamespace and proname = p_name;
  v_new := regexp_replace(v_def, p_from, p_to);
  if v_new = v_def then
    raise exception 'patch: % has no %', p_name, p_from;
  end if;
  execute v_new;
end;
$$;

do $$
declare
  v_name text;
begin
  -- Who buys from this founder is worked out once for a demo account. It costs the founder nothing, so without this
  -- line it could be asked for again three times a day, for ever.
  perform pg_temp.patch('cmo_enqueue', $r$(  -- Read under the lock above, so two requests)$r$,
    E'  if p_kind = ''outreach_zones'' and not public.cmo_paid(p_user) and (\n'
    '    exists (select 1 from public.cmo_runs r where r.user_id = p_user and r.kind = p_kind and r.status = ''done'')\n'
    '    or (select count(*) from public.cmo_runs r where r.user_id = p_user and r.kind = p_kind) >= 3) then\n'
    '    perform public.cmo_plan_required();\n'
    '  end if;\n\n\\1');
  -- Work that costs Ferreto and has no price of its own: a page capture, a transcript, an export, stored files.
  foreach v_name in array array['capture_create', 'request_media_transcript', 'request_document_export', 'reserve_upload'] loop
    perform pg_temp.patch(v_name, E'\nbegin\n', E'\nbegin\n  perform public.cmo_require_paid(public.require_user());\n');
  end loop;
end;
$$;
drop function pg_temp.patch(text, text, text);

-- Demo mode shows the first people the Email agent found, with the whole email written to each (owner, 2026-12-22: a
-- demo is the founder's real data). Row security keeps `outreach_people` closed until the first top-up, so this is
-- the one way to them, and the address leaves the database with its name hidden.
create function public.outreach_demo_people() returns setof jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'site', p.site, 'source_url', null, 'signal', p.signal,
      'person_name', p.person_name, 'email', regexp_replace(p.email, '^(.)[^@]*', '\1•••'), 'email_label', p.email_label,
      'email_source', p.email_source, 'state', p.state, 'drop_reason', null, 'not_fit_reason', null, 'backups', '[]'::jsonb,
      'zone_id', p.zone_id, 'created_at', p.created_at, 'draft_subject', p.draft_subject, 'draft_body', p.draft_body,
      'draft_edited_at', null, 'about', p.about, 'why', p.why, 'fit_reason', null)
  from public.outreach_people p
  where p.user_id = public.require_user() and p.task_id = public.outreach_preview_task(public.require_user())
    and p.state in ('waiting', 'unchecked') and p.draft_at is not null
  order by (p.why is null), p.created_at;
$$;
revoke all on function public.outreach_demo_people() from public, anon;
grant execute on function public.outreach_demo_people() to authenticated, service_role;
-- The three locked rows it replaces.
drop function public.outreach_preview();
