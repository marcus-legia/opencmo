-- The free first run is a Reddit scan now (2026-12-18, after deleting `sales_scan`). Two functions still named the
-- old kind, and the first of them is what decided the run was free:
--
--   `cmo_first_run_free`  — `cmo_enqueue` asks it before holding credits (`if v_price > 0 and cmo_first_run_free(…)`).
--                           `reddit_scan` was not in its list and costs 1 credit, so onboarding's own run was refused
--                           for lack of credits on exactly the accounts it is meant for: the free ones.
--   `my_usage_state`      — the `free_scan` state the screens read (available / running / used / failed / not_ready).
--
-- `sales_scan` stays in `cmo_first_run_free` for the rows already in `cmo_runs`: a founder who used their free scan
-- before today must not get a second free run under the new name. The body below replaces 20270131020001's whole
-- definition, so it keeps that migration's "one more free run after one that found no one" rule as well.

create or replace function public.cmo_first_run_free(p_user uuid, p_kind text) returns boolean
  language sql stable security definer
  set search_path to ''
as $$
  -- `reddit_scan` and `sales_scan` are read as one kind throughout: a founder who used the free scan before today
  -- gets no second free run under the new name, and the "one more after one that found no one" rule of
  -- 20270131020001 is kept (this body replaces that one whole, so dropping a clause here would drop it in production).
  select p_user is not null
    and p_kind in ('plan_week', 'post_draft', 'sales_scan', 'reddit_scan')
    and not public.cmo_paid(p_user)
    -- The free run reads a community named in the documents onboarding writes: none yet, no free run.
    and (p_kind not in ('sales_scan', 'reddit_scan') or exists (
      select 1 from public.marketing_documents d where d.user_id = p_user and d.kind = 'product'
    ))
    and (
      not exists (
        select 1 from public.cmo_runs r
        where r.user_id = p_user and r.status in ('queued', 'running', 'done')
          and (r.kind = p_kind
            or (p_kind in ('sales_scan', 'reddit_scan') and r.kind in ('sales_scan', 'reddit_scan')))
      )
      -- One more free run after one that found no one (wave 2): the founder edits Strategy and tries again.
      or (p_kind in ('sales_scan', 'reddit_scan')
        and not exists (
          select 1 from public.cmo_runs r
          where r.user_id = p_user and r.kind in ('sales_scan', 'reddit_scan') and r.status in ('queued', 'running', 'done')
            -- coalesce: a done run with no verdict (an older run) is not one that found no one.
            and not coalesce(r.status = 'done' and r.credits = 0 and r.output->>'verdict' = 'none', false)
        )
        and (select count(*) from public.cmo_runs r
             where r.user_id = p_user and r.kind in ('sales_scan', 'reddit_scan') and r.status = 'done') < 2)
    )
    -- A failed run gives the free run back, at most twice: runs made to fail cannot become free work every day.
    and (select count(*) from public.cmo_runs r
         where r.user_id = p_user and r.status = 'failed'
           and (r.kind = p_kind
             or (p_kind in ('sales_scan', 'reddit_scan') and r.kind in ('sales_scan', 'reddit_scan')))) < 3;
$$;

revoke all on function public.cmo_first_run_free(uuid, text) from public, anon, authenticated;
grant execute on function public.cmo_first_run_free(uuid, text) to service_role;

-- The rest is the definition as it stands (20270202030000), with `reddit_scan` where the free run is counted and
-- `sales_scan` dropped from the lists of what stops: nothing can order it any more.
create or replace function public.my_usage_state()
returns jsonb
  language plpgsql stable security definer
  set search_path to ''
as $$
declare
  v_user uuid := public.require_user();
  v_usage record;
  v_paid boolean;
  v_free_scan text;
  v_blocked boolean := false;
  v_reason text;
  v_stopped text[] := '{}';
  v_works text[] := array['read', 'edit', 'copy_drafts'];
begin
  select * into v_usage from public.plan_usage_for(v_user);
  v_paid := public.cmo_paid(v_user);

  if v_usage.plan = 'pro' then
    if v_usage.paused then
      -- `cmo_usage_paused_check` refuses these kinds at 100%; drafts of what the founder already has still run.
      v_blocked := true;
      v_reason := 'allowance_used';
      v_stopped := array['reddit_scan', 'research'];
      v_works := v_works || array['post_drafts'];
    else
      v_works := v_works || array['reddit_scan', 'research', 'post_drafts'];
    end if;
  elsif not v_paid then
    v_free_scan := case
      when exists (select 1 from public.cmo_runs r
                   where r.user_id = v_user and r.kind in ('sales_scan', 'reddit_scan') and r.status in ('queued', 'running'))
        then 'running'
      when public.cmo_first_run_free(v_user, 'reddit_scan') then 'available'
      when not exists (select 1 from public.cmo_runs r
                       where r.user_id = v_user and r.kind in ('sales_scan', 'reddit_scan') and r.status = 'done')
           and not exists (select 1 from public.marketing_documents d
                           where d.user_id = v_user and d.kind = 'product')
        -- Onboarding has not written the product document yet: the free run is still to come.
        then 'not_ready'
      -- Review of #241: three failed runs also end the free run (`cmo_first_run_free`), but nothing was found, so it
      -- is not "used": the screens lock nothing and the run's own refusal says what happened.
      when not exists (select 1 from public.cmo_runs r
                       where r.user_id = v_user and r.kind in ('sales_scan', 'reddit_scan') and r.status = 'done')
        then 'failed'
      else 'used'
    end;
    if v_free_scan = 'used' then
      v_blocked := true;
      v_reason := 'free_scan_used';
      v_stopped := array['reddit_scan'];
    end if;
    if public.cmo_first_run_free(v_user, 'post_draft') then
      v_works := v_works || array['post_drafts'];
    elsif v_blocked then
      v_stopped := v_stopped || array['post_drafts'];
    end if;
  end if;

  return jsonb_build_object(
    'plan', v_usage.plan,
    'interval', v_usage."interval",
    'used', v_usage.used,
    'allowance', v_usage.allowance,
    'percent', v_usage.percent,
    'resets_at', v_usage.resets_at,
    'blocked', v_blocked,
    'reason', v_reason,
    'stopped', to_jsonb(v_stopped),
    'still_works', to_jsonb(v_works),
    'free_scan', v_free_scan
  );
end;
$$;
