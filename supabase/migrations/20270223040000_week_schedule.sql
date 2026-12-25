-- The week's schedule (owner, 2026-12-23): code gives each planned post its topic, idea and format, and the draft is
-- written from exactly that.
--
-- 1. `cmo_plan_week` keeps `plan` on the item; the founder's own words on a planned post drop it.
-- 2. A draft may name the idea of its own planned item again, when the first one left the Library.
-- 3. An idea whose draft the founder skips is put away.
-- 4. The post card says where its idea comes from.

-- The plan of one post: only the keys the draft reads, each in its bounds. Null when there is nothing to follow.
create or replace function public.week_plan_clean(p_plan jsonb) returns jsonb
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_plan) = 'object' and coalesce(p_plan->>'line', '') <> '' and coalesce(p_plan->>'format', '') ~ '^[a-z_]{1,40}$'
    then jsonb_strip_nulls(jsonb_build_object(
      'pillar', left(p_plan->>'pillar', 200), 'line', left(p_plan->>'line', 300), 'format', p_plan->>'format',
      'kind', case when p_plan->>'kind' in ('question', 'mistake', 'debate', 'tip') then p_plan->>'kind' end,
      'ingredient', left(p_plan->>'ingredient', 80), 'url', left(p_plan->>'url', 500), 'place', left(p_plan->>'place', 100),
      'again', left(p_plan->>'again', 80), 'business', case when p_plan->'business' = 'true'::jsonb then true end)) end
$$;
revoke all on function public.week_plan_clean(jsonb) from public, anon, authenticated;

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
  delete from public.content_items where user_id = p_user and status = 'planned' and day >= public.user_today(p_user);
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_day := (v_item->>'day')::date;
    if v_day < public.user_today(p_user) or v_day > public.user_today(p_user) + 13 then
      continue;
    end if;
    v_targets := case when v_item->>'department' = 'post' then public.posting_plan_targets(v_item->'targets') end;
    v_sources := case when v_item->>'department' = 'post' then public.post_sources_clean(p_user, v_item->'sources') end;
    insert into public.content_items (user_id, run_id, department, platform, day, idea, reason, wants_image, body)
    values (
      p_user, p_run, v_item->>'department', left(v_item->>'platform', 20), v_day,
      left(v_item->>'idea', 300), left(coalesce(v_item->>'reason', ''), 300),
      coalesce(v_item->>'department' = 'post' and jsonb_typeof(v_item->'image') = 'boolean' and (v_item->>'image')::boolean, false),
      (case
        when v_targets is null then '{}'::jsonb
        when jsonb_typeof(v_item->'slot') = 'number' and (v_item->>'slot')::numeric in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
          then jsonb_build_object('targets', v_targets, 'slot', (v_item->>'slot')::int)
        else jsonb_build_object('targets', v_targets)
      end) || jsonb_strip_nulls(jsonb_build_object(
        'sources', v_sources,
        -- The planner's angle (owner, 2026-11-24): about four posts in five share, one asks to try the product.
        'angle', case when v_item->>'department' = 'post' and v_item->>'angle' in ('share', 'cta') then v_item->>'angle' end,
        -- How the post uses an X News story (owner, 2026-11-27): required, hook or none; anything else is dropped and
        -- the draft reads it as hook.
        'news', case when v_item->>'department' = 'post' and v_item->>'news' in ('required', 'hook', 'none') then v_item->>'news' end,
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

create or replace function public.cmo_day_fill_idea(p_user uuid, p_run uuid, p_item uuid, p_idea text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid;
  v_idea text := left(btrim(coalesce(p_idea, '')), 300);
begin
  if v_idea = '' then
    return false;
  end if;
  if not exists (
    select 1 from public.cmo_runs r
    where r.id = p_run and r.user_id = p_user and r.kind = 'post_draft' and r.status = 'running'
      and (r.input->>'item_id' = p_item::text or r.input->>'item_id' is null)
  ) then
    return false;
  end if;
  update public.content_items
  set idea = v_idea, updated_at = now()
  where id = p_item and user_id = p_user and department = 'post' and status = 'planned' and (body->>'planned_from' = 'day_fill' or body ? 'plan')
  returning id into v_id;
  return v_id is not null;
end;
$$;

create or replace function public.cmo_update_item(p_id uuid, p_idea text, p_day date) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
begin
  if p_idea is null or char_length(trim(p_idea)) = 0 or char_length(p_idea) > 300 then
    raise exception 'Write the idea in 300 characters or fewer.' using errcode = '22023';
  end if;
  if p_day is null or p_day < public.user_today(v_user) or p_day > public.user_today(v_user) + 13 then
    raise exception 'Pick a day in the next two weeks.' using errcode = '22023';
  end if;
  update public.content_items set idea = trim(p_idea), day = p_day, updated_at = now(),
    -- An idea in the founder's own words replaces the one the week planned; a new day alone keeps it.
    body = case when idea is distinct from trim(p_idea) then body - 'plan' else body end
  where id = p_id and user_id = v_user and status = 'planned'
  returning * into v_row;
  if not found then
    raise exception 'This calendar item is no longer open.' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- The founder said no to a draft: its idea does not come round again. Not when the post was rewritten in the Composer,
-- and not for a post that was never written.
create or replace function public.content_items_skip_ingredients() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.ingredients set status = 'shelved', pinned = false
  where user_id = new.user_id and status = 'used'
    and line in (select public.ingredient_text(l, 300) from jsonb_array_elements_text(
      case when jsonb_typeof(new.body->'pillar'->'evidence') = 'array' then new.body->'pillar'->'evidence' else '[]'::jsonb end) l);
  return new;
end;
$$;
revoke all on function public.content_items_skip_ingredients() from public, anon, authenticated;
create trigger content_items_skip_ingredients after update of status on public.content_items
  for each row when (new.status = 'skipped' and old.status in ('in_review', 'approved') and jsonb_typeof(new.body->'pillar') = 'object'
    and not (new.body ? 'replaced_in_composer') and not (new.body ? 'skip_reason'))
  execute function public.content_items_skip_ingredients();

create or replace function public.approval_snapshot_base(p_ref_kind text, p_ref_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v jsonb;
  v_captions jsonb;
begin
  case p_ref_kind
    when 'content_item' then
      select jsonb_build_object('kind', 'post', 'platform', platform, 'day', day, 'idea', idea,
        'text', coalesce(body->>'text', ''),
        'alternates', case when jsonb_typeof(body->'alternates') = 'array' then body->'alternates' else '[]'::jsonb end,
        'rationale', coalesce(body->>'rationale', reason))
        -- The founder's own photos are part of what they approve; a post without any keeps its old hash.
        || case when cardinality(photos) > 0 then jsonb_build_object('photos', to_jsonb(photos)) else '{}'::jsonb end
        -- How the post is built and the opening each version uses (owner, 2026-12-22), named on the card. A post without
        -- them keeps its old hash.
        || case when jsonb_typeof(body->'format') = 'string' and body->>'format' <> '' then
             jsonb_build_object('format', left(body->>'format', 40)) else '{}'::jsonb end
        || case when jsonb_typeof(body->'hooks') = 'array' and jsonb_array_length(body->'hooks') between 1 and 5 then
             jsonb_build_object('hooks', body->'hooks') else '{}'::jsonb end
        -- Where the idea comes from (owner, 2026-12-23): the topic, its kind and the thread it was read in.
        || case when jsonb_typeof(body->'from') = 'object' and coalesce(body->'from'->>'line', '') <> '' then
             jsonb_build_object('from', jsonb_strip_nulls(jsonb_build_object(
               'topic', left(body->'from'->>'topic', 200), 'kind', left(body->'from'->>'kind', 20),
               'url', case when body->'from'->>'url' ~ '^https://(www\.|old\.)?(reddit|youtube)\.com/' then left(body->'from'->>'url', 500) end,
               'place', left(body->'from'->>'place', 100)))) else '{}'::jsonb end
        -- The X News story the draft opens from (Part B7): shown on the card and part of what the founder approves. A
        -- post without one keeps its old hash.
        || case when jsonb_typeof(body->'news') = 'object' and coalesce(body->'news'->>'name', '') <> '' then
             jsonb_build_object('news', jsonb_build_object(
               'name', left(body->'news'->>'name', 120),
               'url', case when coalesce(body->'news'->>'url', '') ~ '^https://x\.com/i/status/[0-9]{1,19}$' then body->'news'->>'url' else '' end,
               'why', left(coalesce(body->'news'->>'why', ''), 200)))
           else '{}'::jsonb end
      into v from public.content_items where id = p_ref_id;
    when 'opportunity' then
      select jsonb_build_object('kind', 'reply', 'url', url, 'community', community, 'title', title,
        'reply', reply, 'score', score, 'score_parts', score_parts)
        || case when rule is not null then jsonb_build_object('rule', rule, 'rule_why', coalesce(rule_why, '')) else '{}'::jsonb end
      into v from public.opportunities where id = p_ref_id and (rule is distinct from 'skip');
    when 'goal' then
      select jsonb_build_object('kind', 'goal', 'week', week, 'goal', goal, 'metric', metric, 'target', target)
      into v from public.cmo_goals where id = p_ref_id;
    when 'correction' then
      select jsonb_build_object('kind', 'correction', 'rule', rule, 'source_edits', source_edits)
        || case when edit_mode is not null then jsonb_build_object('edit_mode', edit_mode, 'times', times) else '{}'::jsonb end
      into v from public.cmo_corrections where id = p_ref_id;
    when 'studio_step' then
      select case s.kind
        when 'script' then jsonb_build_object('kind', 'script', 'step_id', s.id, 'clip_id', s.clip_id, 'tool', s.tool,
          'title', coalesce(s.card->>'title', ''), 'seconds', s.card->'seconds', 'aspect', s.card->'aspect',
          'beats', case when jsonb_typeof(s.card->'beats') = 'array' then s.card->'beats' else '[]'::jsonb end,
          'price_credits', s.price_credits)
        -- The slideshow as built (B3): its slides, the MP4 and the PNG set of this exact document. Any edit to the
        -- document changes `document_hash` and supersedes the card.
        when 'slideshow' then jsonb_build_object('kind', 'slideshow', 'step_id', s.id, 'clip_id', s.clip_id,
          'title', coalesce(s.card->>'title', ''), 'aspect', s.card->'aspect',
          'slides', case when jsonb_typeof(s.card->'slides') = 'array' then s.card->'slides' else '[]'::jsonb end,
          'document_hash', (select public.editor_document_hash(p.document) from public.editor_projects p where p.clip_id = s.clip_id),
          'mp4_path', s.card->'mp4_path', 'png_set_path', s.card->'png_set_path')
        else jsonb_build_object('kind', 'price', 'step_id', s.id, 'clip_id', s.clip_id, 'tool', s.tool,
          'title', coalesce(s.card->>'title', ''), 'what', coalesce(s.card->>'what', ''), 'seconds', s.card->'seconds',
          'wait_minutes', s.card->'wait_minutes',
          'keyframes', case when jsonb_typeof(s.card->'keyframes') = 'array' then s.card->'keyframes' else '[]'::jsonb end,
          'shots', coalesce(s.card->'shots', '0'::jsonb), 'price_credits', s.price_credits)
        end
      into v from public.studio_steps s where s.id = p_ref_id;
      if v->>'kind' = 'slideshow' then
        v_captions := public.caption_snapshots(array[(v->>'clip_id')::uuid]);
      end if;
    when 'editor_project' then
      select jsonb_build_object('kind', 'finished_video', 'clip_id', c.id, 'title', coalesce(c.hook, ''),
        'document_hash', public.editor_document_hash(p.document),
        'render_task_id', r.id, 'render_path', r.output_path, 'seconds', r.duration)
      into v
      from public.editor_projects p
      join public.clips c on c.id = p.clip_id
      left join lateral (
        select t.id, t.output_path, t.duration from public.tasks t
        where t.clip_id = p.clip_id and t.kind = 'render_document' and t.status = 'done'
          and t.settings_hash = public.editor_document_hash(p.document)
        order by t.finished_at desc nulls last, t.created_at desc
        limit 1
      ) r on true
      where p.clip_id = p_ref_id;
      v_captions := public.caption_snapshots(array[p_ref_id]);
    when 'short_batch' then
      select jsonb_build_object('kind', 'shorts_batch', 'batch_id', b.id, 'parent_clip_id', b.parent_clip_id,
        'title', coalesce(c.hook, ''), 'parent_hash', b.parent_hash,
        'shorts', coalesce((
          select jsonb_agg(jsonb_build_object('short_id', s.id, 'short_clip_id', s.short_clip_id,
            'start', s.source_start, 'end', s.source_end, 'hook', s.hook, 'reason', s.reason)
            order by s.source_start, s.id)
          from public.shorts s where s.batch_id = b.id and s.status <> 'failed'), '[]'::jsonb))
      into v
      from public.short_batches b
      left join public.clips c on c.id = b.parent_clip_id
      where b.id = p_ref_id;
      v_captions := public.caption_snapshots(array(
        select s.short_clip_id from public.shorts s
        where s.batch_id = p_ref_id and s.status <> 'failed' and s.short_clip_id is not null
        order by s.source_start, s.id));
    when 'schedule_slot' then
      -- Content, time, account and the platform's fields: everything the founder approves before it posts
      -- (approval.md rule 1). `content_hash` covers the words and the edit, so a change to either supersedes it.
      select jsonb_build_object('kind', 'schedule', 'slot_id', s.id, 'deliverable_id', s.deliverable_id,
        'deliverable_kind', d.kind, 'platform', s.platform, 'mode', s.mode, 'account_id', s.account_id,
        'handle', a.handle, 'publish_at', to_char(s.publish_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'options', s.options, 'last_error', s.error->>'message')
        || public.schedule_content(s.deliverable_id, s.platform)
      into v
      from public.schedule_slots s
      join public.deliverables d on d.id = s.deliverable_id
      left join public.social_accounts a on a.id = s.account_id
      where s.id = p_ref_id;
    else
      raise exception 'Unknown card source.' using errcode = '22023';
  end case;
  if v is not null and v_captions is not null then
    v := v || jsonb_build_object('captions', v_captions);
  end if;
  return v;
end;
$_$;
