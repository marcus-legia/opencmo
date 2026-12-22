-- One draft, five first lines (owner, 2026-12-22: "viết 1 draft nhưng có 5 hook hay để user chọn"), and X and Threads
-- as the only two channels that share a post.
--
-- * A card holds up to five versions of one post, so a decision and a rating may name version 3 or 4.
-- * The card carries the post's format and each version's opening.
-- * LinkedIn and Facebook always take slots of their own. The days already planned are moved once, below.
-- * Claude Opus 5.6 writes the first lines; it has its own price.
--
-- Each function is its newest definition with only that change: approval_snapshot_base (20270207050000_autopilot_skips_news.sql),
-- cmo_decide_post (20270210010000_x_ten_a_day.sql), cmo_rate_drafts (20270113030000_draft_ratings.sql),
-- retarget_planned_posts (20270219010000_own_posts_take_their_own_slots.sql).

begin;

alter table public.cmo_draft_outcomes drop constraint if exists cmo_draft_outcomes_chosen_version_check;
alter table public.cmo_draft_outcomes add constraint cmo_draft_outcomes_chosen_version_check check (chosen_version between 0 and 4);
alter table public.cmo_draft_ratings drop constraint if exists cmo_draft_ratings_version_check;
alter table public.cmo_draft_ratings add constraint cmo_draft_ratings_version_check check (version between 0 and 4);

create or replace function public.approval_snapshot_base(p_ref_kind text, p_ref_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;

create or replace function public.cmo_decide_post(p_id uuid, p_action text, p_text text DEFAULT NULL::text, p_reason text DEFAULT NULL::text) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_text text;
  v_versions text[];
  v_best real;
  v_best_index smallint;
  v_sim real;
  v_profile text;
  v_label text;
  v_limit integer;
  v_core boolean := false;
  v_outcome uuid;
  v_note uuid;
begin
  if p_action is null or p_action not in ('approve', 'skip') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_post', 1713));
  select * into v_row from public.content_items
  where id = p_id and user_id = v_user and department = 'post'
  for update;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'in_review' then
    raise exception 'This post was already decided.' using errcode = 'P0001';
  end if;
  -- A post on a platform without a post profile was planned for X (every post before P3).
  v_profile := public.platform_profile_id(v_row.platform);
  if v_profile is null or public.platform_profile(v_profile)->>'kind' <> 'post' then
    v_profile := 'x';
  end if;
  v_label := public.platform_profile(v_profile)->>'label';
  v_limit := (public.platform_profile(v_profile)->>'limit')::integer;
  -- A core post is written once for every platform it goes to, to the core profile's limit: its first target's own
  -- limit does not apply (Threads cuts a long one into a chain when it posts).
  v_core := cardinality(public.post_targets(v_row.id)) > 1;
  if v_core then
    v_limit := (public.platform_profile('core')->>'limit')::integer;
  end if;

  if p_action = 'skip' then
    update public.content_items set status = 'skipped', decided_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    insert into public.cmo_draft_outcomes (user_id, item_id, department, action, model, prompt_version, platform)
    values (v_user, p_id, 'post', 'skip', left(coalesce(v_row.body->'gen'->>'model', ''), 100),
            left(coalesce(v_row.body->'gen'->>'prompt_version', ''), 40), v_profile)
    on conflict (department, item_id) do nothing
    returning id into v_outcome;
    -- The reason is remembered once: as the decision's voice note, or, when no note is written (no outcome, a
    -- failure), as feedback, so Writer never reads the same skip twice.
    if p_reason is not null and char_length(trim(p_reason)) > 0 then
      v_note := null;
      if v_outcome is not null then
        begin
          v_note := (public.voice_note_write(v_outcome, left(trim(p_reason), 400))).id;
        exception when others then
          raise warning 'voice note for decision % failed: %', v_outcome, sqlerrm;
        end;
      end if;
      if v_note is null then
        insert into public.cmo_memories (user_id, type, topic, body)
        values (v_user, 'feedback', 'post', left('Skipped the ' || v_label || ' post "' || left(v_row.idea, 120) || '": ' || trim(p_reason), 600));
      end if;
    end if;
    return v_row;
  end if;

  v_text := coalesce(nullif(trim(p_text), ''), v_row.body->>'text');
  if v_text is null or char_length(v_text) = 0 then
    raise exception 'This post is empty.' using errcode = '22023';
  end if;
  if char_length(v_text) > v_limit then
    if v_core then
      raise exception 'A post that goes to several platforms can be at most % characters.', to_char(v_limit, 'FM999,999')
        using errcode = '22023';
    end if;
    raise exception 'Posts on % can be at most % characters.', v_label, to_char(v_limit, 'FM999,999') using errcode = '22023';
  end if;
  -- No approve cap (owner, 2026-11-30): the plan's posts a day cap the calendar, and a full day moves the post on.
  insert into public.operation_log (user_id, platform, action, target) values (v_user, v_profile, 'approve', p_id::text);
  update public.content_items set status = 'approved', final_text = v_text, decided_at = now(), updated_at = now()
  where id = p_id returning * into v_row;

  -- Version 0 is `text`, 1–4 the alternates, in the order the card shows them.
  v_versions := array[v_row.body->>'text'] || coalesce(array(
    select jsonb_array_elements_text(v_row.body->'alternates')
    where jsonb_typeof(v_row.body->'alternates') = 'array'), '{}');
  for i in 1 .. least(coalesce(array_length(v_versions, 1), 0), 5) loop
    continue when v_versions[i] is null;
    v_sim := case when v_versions[i] = v_text then 1 else extensions.similarity(v_versions[i], v_text) end;
    if v_best is null or v_sim > v_best then
      v_best := v_sim;
      v_best_index := i - 1;
    end if;
  end loop;
  -- A post approved as written is labelled at once; its voice note comes from the outcome's own trigger.
  insert into public.cmo_draft_outcomes (
    user_id, item_id, department, action, chosen_version, similarity, edit_mode, classified_at, model, prompt_version, platform
  ) values (
    v_user, p_id, 'post', 'approve', v_best_index, v_best,
    case when v_best >= public.cmo_as_written() then 'NO_MEANINGFUL_EDIT' end,
    case when v_best >= public.cmo_as_written() then now() end,
    left(coalesce(v_row.body->'gen'->>'model', ''), 100), left(coalesce(v_row.body->'gen'->>'prompt_version', ''), 40),
    v_profile
  )
  on conflict (department, item_id) do nothing;
  return v_row;
end;
$$;

CREATE OR REPLACE FUNCTION public.cmo_rate_drafts(p_ratings jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_round uuid := gen_random_uuid();
  v_r jsonb;
  v_item public.content_items;
  v_version integer;
  v_words text;
  v_code text;
  v_note text;
  v_run public.cmo_runs;
begin
  if p_ratings is null or jsonb_typeof(p_ratings) <> 'array' or jsonb_array_length(p_ratings) not between 1 and 5 then
    raise exception 'Rate one to five drafts.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_ratings', 1713));
  if exists (select 1 from public.cmo_draft_ratings where user_id = v_user and created_at > now() - interval '1 day') then
    raise exception 'You rated drafts today. Rate again tomorrow.' using errcode = 'P0001';
  end if;
  for v_r in select value from jsonb_array_elements(p_ratings) loop
    if jsonb_typeof(v_r) <> 'object' or coalesce(v_r->>'item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_r->'version') is distinct from 'number' or v_r->>'verdict' not in ('up', 'down') then
      raise exception 'A rating is malformed.' using errcode = '22023';
    end if;
    select * into v_item from public.content_items
    where id = (v_r->>'item_id')::uuid and user_id = v_user and department = 'post' and status = 'in_review';
    if not found then
      raise exception 'Only drafts that wait for you can be rated.' using errcode = 'P0002';
    end if;
    v_version := (v_r->>'version')::numeric::integer;
    v_words := case when v_version = 0 then v_item.body->>'text'
      when v_version between 1 and 4 and jsonb_typeof(v_item.body->'alternates') = 'array' then v_item.body->'alternates'->>(v_version - 1) end;
    if (v_r->>'version')::numeric <> v_version or coalesce(v_words, '') = '' then
      raise exception 'That version is not on the draft.' using errcode = '22023';
    end if;
    v_code := nullif(v_r->>'reason_code', '');
    if v_code is not null and (public.cmo_reason_label(v_code) is null or v_r->>'verdict' <> 'down') then
      raise exception 'Pick a reason from the list, on a draft you rated down.' using errcode = '22023';
    end if;
    v_note := nullif(trim(coalesce(v_r->>'note', '')), '');
    if char_length(v_note) > 200 then
      raise exception 'A note is up to 200 characters.' using errcode = '22023';
    end if;
    begin
      insert into public.cmo_draft_ratings (user_id, item_id, version, verdict, reason_code, note, words, round)
      values (v_user, v_item.id, v_version, v_r->>'verdict', v_code, v_note, left(v_words, 3000), v_round);
    exception when unique_violation then
      raise exception 'Each version is rated once.' using errcode = '22023';
    end;
  end loop;
  v_run := public.cmo_enqueue(v_user, 'distill_ratings', jsonb_build_object('round', v_round));
  return jsonb_build_object('round', v_round, 'run_id', v_run.id);
end;
$$;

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
  select posting_plan, coalesce(agents_own_posts, '{}'::text[]) || array['linkedin', 'facebook'] into v_plan, v_own
  from public.profiles where id = p_user;
  if v_plan is null or jsonb_typeof(v_plan->'text') is distinct from 'object' then
    return 0;
  end if;

  -- The day's slots as `dayTargets` builds them (TS `posting-plan.ts`, kept in step with this body):
  --   * a channel that does NOT write its own posts shares the day's story: slot i goes to every such platform (X, then
  --     Threads) whose count is above i;
  --   * LinkedIn and Facebook always write their own: their posts are longer than the short one X and Threads share
  --     (owner, 2026-12-22; TS `ALWAYS_OWN`). Another channel in `agents_own_posts` does too: it leaves that pool and takes one slot of its own per post a day, after the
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

-- The rows are matched by the lowest priority first, so this one is read before `claude-opus-5%` (10).
insert into public.agent_model_prices (pattern, priority, input, output, cache_read, cache_write, allowed, note) values
  ('claude-opus-5-6%', 5, 4, 20, 0.2, 5, true, 'Claude Opus 5.6 list price (2026-12-22).')
on conflict (pattern) do nothing;

-- The week already on the calendar, for founders whose plan posts to LinkedIn or Facebook. Only days after today move.
select public.retarget_planned_posts(id) from public.profiles
where coalesce(case when posting_plan->'text'->>'linkedin' ~ '^[0-9]+$' then (posting_plan->'text'->>'linkedin')::int end, 0) > 0
   or coalesce(case when posting_plan->'text'->>'facebook' ~ '^[0-9]+$' then (posting_plan->'text'->>'facebook')::int end, 0) > 0;

commit;
