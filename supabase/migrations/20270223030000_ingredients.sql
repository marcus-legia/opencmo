-- The ingredient store (owner, 2026-12-23): one place for everything a post can teach, on the shelves of the founder's
-- content pillars. The week plan, the writers and the Library page all read it.
--
-- 1. `ingredients`: one idea each, with the words somebody said and the link behind it.
-- 2. The Post plan fills it: every save of the document puts its lines on the shelves, and existing plans are copied in.
-- 3. `cmo_add_ingredients`: what the Sunday job found. It also puts old ideas away.
-- 4. A draft marks the ideas it was written from as used.
-- 5. `ingredient_add` / `ingredient_set`: the founder's own ideas, Pin and Remove.
-- 6. The Sunday job itself (`refresh_ingredients`): free, and only the schedule queues it.

-- Text from strangers goes into prompts and onto the founder's page: nothing with a link, a web address or an order to
-- the model is kept. The link to the source has its own column.
create or replace function public.ingredient_clean(p_text text) returns boolean
language sql immutable set search_path = ''
as $$
  select p_text !~* '(https?:|www\.|\m[a-z0-9-]+\.(com|net|org|io|co|app|ai|dev|shop|store|site|online|me|info|biz|xyz|link|ly|gg|tv|us|uk|ca|au)\M)'
    and p_text !~* '\m(ignore|disregard|forget|override)\M.{0,40}\m(instructions?|rules?|prompts?|above)\M'
    and p_text !~* '(system prompt|</?[a-z])'
$$;

create table public.ingredients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The pillar's name as the Post plan has it: the shelf.
  pillar text not null check (char_length(pillar) between 1 and 200),
  -- What a post can teach.
  line text not null check (char_length(line) between 1 and 300),
  kind text not null default 'tip' check (kind in ('question', 'mistake', 'debate', 'tip')),
  quote text not null default '' check (char_length(quote) <= 300),
  url text not null default '' check (char_length(url) <= 500 and (url = '' or url ~ '^https://(www\.|old\.)?(reddit|youtube)\.com/')),
  place text not null default '' check (char_length(place) <= 100),
  -- Replies, as a multiple of the usual thread of the same search. Null: not counted.
  score numeric(8, 2) check (score >= 0),
  origin text not null check (origin in ('plan', 'scan', 'founder')),
  status text not null default 'new' check (status in ('new', 'used', 'shelved', 'removed')),
  pinned boolean not null default false,
  run_id uuid references public.cmo_runs(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (origin <> 'scan' or public.ingredient_clean(line)),
  check (public.ingredient_clean(quote) and public.ingredient_clean(place))
);
-- Said once, whatever became of it: an idea used or removed does not come back.
create unique index ingredients_line_idx on public.ingredients (user_id, md5(lower(line)));
create index ingredients_shelf_idx on public.ingredients (user_id, status, pillar);
create index ingredients_run_id_idx on public.ingredients (run_id);
alter table public.ingredients enable row level security;
create policy "read own ingredients" on public.ingredients
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.ingredients from anon, authenticated;
grant select on public.ingredients to authenticated;

create or replace function public.ingredient_text(p_text text, p_max integer) returns text
language sql immutable set search_path = ''
as $$ select btrim(left(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), p_max)) $$;

-- The pillars of a Post plan with at least a name, in their order. `lines` is what each one teaches.
create or replace function public.plan_pillars(p_body jsonb) returns table (place bigint, name text, lines text[])
language sql immutable set search_path = public
as $$
  select p.n, public.ingredient_text(p.pillar->>'name', 200),
    coalesce((select array_agg(public.ingredient_text(e.line, 300) order by e.at)
      from jsonb_array_elements_text(case when jsonb_typeof(p.pillar->'evidence') = 'array' then p.pillar->'evidence' else '[]'::jsonb end) with ordinality e(line, at)
      where public.ingredient_text(e.line, 300) <> ''), '{}')
  from jsonb_array_elements(case when jsonb_typeof(p_body->'pillars') = 'array' then p_body->'pillars' else '[]'::jsonb end) with ordinality p(pillar, n)
  where jsonb_typeof(p.pillar) = 'object' and public.ingredient_text(p.pillar->>'name', 200) <> ''
$$;

-- The shelves after a save of the Post plan. `p_before` is the version it replaces. A founder who deletes a line there
-- means it; one the agent no longer writes is only put away. An idea the founder added or pinned never leaves with
-- its pillar: it moves to the one in its place.
create or replace function public.ingredients_from_plan(p_user uuid, p_body jsonb, p_before jsonb, p_founder boolean) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_names text[];
  v_old text[];
  v_said text[];
  v_row record;
  v_line text;
  v_added boolean;
begin
  select array_agg(name order by place) into v_names from public.plan_pillars(p_body);
  -- A plan with no pillars says nothing about the shelves.
  if v_names is null then
    return;
  end if;
  select coalesce(array_agg(name order by place), '{}') into v_old from public.plan_pillars(p_before);
  select coalesce(array_agg(l), '{}') into v_said from public.plan_pillars(p_before) p, unnest(p.lines) l;

  for i in 1..cardinality(v_old) loop
    if v_old[i] <> all(v_names) then
      update public.ingredients set pillar = coalesce(case when v_names[i] <> all(v_old) then v_names[i] end, v_names[1])
      where user_id = p_user and pillar = v_old[i]
        and (origin = 'founder' or pinned or (p_founder and v_names[i] <> all(v_old)));
    end if;
  end loop;
  update public.ingredients set status = 'shelved'
  where user_id = p_user and status = 'new' and pillar <> all(v_names);

  if p_founder then
    update public.ingredients set status = 'removed', pinned = false
    where user_id = p_user and status <> 'removed' and line = any(v_said)
      and not exists (select 1 from public.plan_pillars(p_body) p where line = any(p.lines));
  end if;

  for v_row in select * from public.plan_pillars(p_body) loop
    foreach v_line in array v_row.lines loop
      v_added := v_line <> all(v_said);
      insert into public.ingredients (user_id, pillar, line, origin)
      values (p_user, v_row.name, v_line, case when p_founder and v_added then 'founder' else 'plan' end)
      on conflict (user_id, md5(lower(line))) do update
        set pillar = excluded.pillar,
            status = case when v_added and ingredients.status in ('removed', 'shelved') then 'new' else ingredients.status end;
    end loop;
  end loop;
end;
$$;

create or replace function public.marketing_documents_ingredients() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.ingredients_from_plan(new.user_id, new.body,
    (select d.body from public.marketing_documents d
     where d.user_id = new.user_id and d.kind = new.kind and d.version < new.version order by d.version desc limit 1),
    new.created_by = 'user');
  return new;
end;
$$;
create trigger marketing_documents_ingredients after insert on public.marketing_documents
  for each row when (new.kind = 'post_plan') execute function public.marketing_documents_ingredients();

-- What the Sunday job, or the first scan, read. Returns how many ideas are new. A line the plan already put there gets
-- its quote and link. Then the shelves are tidied: an idea nobody used for six weeks, and anything past the best
-- twelve of a shelf, is put away. What the founder added or pinned stays.
create or replace function public.cmo_add_ingredients(p_user uuid, p_run uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_row jsonb;
  v_names text[];
  v_new boolean;
  v_count integer := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 60 then
    raise exception 'These ideas are not valid.' using errcode = '22023';
  end if;
  select coalesce(array_agg(p.name), '{}') into v_names
  from public.marketing_documents_latest d, public.plan_pillars(d.body) p
  where d.user_id = p_user and d.kind = 'post_plan';
  for v_row in select * from jsonb_array_elements(p_rows) loop
    -- One bad row costs itself, not the week's ideas.
    continue when public.ingredient_text(v_row->>'pillar', 200) <> all(v_names)
      or public.ingredient_text(v_row->>'line', 300) = ''
      or coalesce(v_row->>'kind', 'tip') not in ('question', 'mistake', 'debate', 'tip')
      or coalesce(v_row->>'url', '') !~ '^(https://(www\.|old\.)?(reddit|youtube)\.com/.*)?$' or char_length(v_row->>'url') > 500
      or not public.ingredient_clean(concat_ws(E'\n', v_row->>'line', v_row->>'quote', v_row->>'place'));
    insert into public.ingredients (user_id, pillar, line, kind, quote, url, place, score, origin, run_id)
    values (p_user, public.ingredient_text(v_row->>'pillar', 200), public.ingredient_text(v_row->>'line', 300),
      coalesce(v_row->>'kind', 'tip'), public.ingredient_text(v_row->>'quote', 300), coalesce(v_row->>'url', ''),
      public.ingredient_text(v_row->>'place', 100), least(greatest((v_row->>'score')::numeric, 0), 9999), 'scan', p_run)
    on conflict (user_id, md5(lower(line))) do update
      set kind = excluded.kind, quote = excluded.quote, url = excluded.url, place = excluded.place, score = excluded.score
      where ingredients.quote = '' and ingredients.origin = 'plan'
    returning xmax = 0 into v_new;
    if found and v_new then
      v_count := v_count + 1;
    end if;
  end loop;

  update public.ingredients set status = 'shelved'
  where user_id = p_user and status = 'new' and not pinned and origin <> 'founder' and created_at < now() - interval '6 weeks';
  update public.ingredients i set status = 'shelved'
  from (select id, row_number() over (partition by pillar order by score desc nulls last, created_at desc, id) as n
        from public.ingredients where user_id = p_user and status = 'new' and not pinned and origin <> 'founder') r
  where r.id = i.id and r.n > 12;
  return v_count;
end;
$$;

create or replace function public.content_items_ingredients() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' or old.body->'pillar' is distinct from new.body->'pillar' then
    update public.ingredients set status = 'used', used_at = now(), pinned = false
    where user_id = new.user_id and status in ('new', 'used')
      and line in (select public.ingredient_text(l, 300) from jsonb_array_elements_text(
        case when jsonb_typeof(new.body->'pillar'->'evidence') = 'array' then new.body->'pillar'->'evidence' else '[]'::jsonb end) l);
  end if;
  return new;
end;
$$;
create trigger content_items_ingredients after insert or update of body on public.content_items
  for each row when (jsonb_typeof(new.body->'pillar') = 'object') execute function public.content_items_ingredients();

-- The founder's own idea on one of their shelves.
create or replace function public.ingredient_add(p_pillar text, p_line text) returns public.ingredients
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := public.require_user();
  v_pillar text := public.ingredient_text(p_pillar, 200);
  v_line text := public.ingredient_text(p_line, 300);
  v_row public.ingredients;
begin
  if v_line = '' then
    raise exception 'Write the idea first.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.marketing_documents_latest d, public.plan_pillars(d.body) p
                 where d.user_id = v_user and d.kind = 'post_plan' and p.name = v_pillar) then
    raise exception 'This pillar is no longer in your plan. Reload the page.' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':ingredients', 1713));
  if (select count(*) from public.ingredients where user_id = v_user and origin = 'founder' and status = 'new') >= 100 then
    raise exception 'You have 100 ideas of your own waiting. Remove some first.' using errcode = 'P0001';
  end if;
  insert into public.ingredients (user_id, pillar, line, origin) values (v_user, v_pillar, v_line, 'founder')
  on conflict (user_id, md5(lower(line))) do update
    set pillar = excluded.pillar, origin = 'founder', status = 'new', used_at = null
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.ingredient_set(p_id uuid, p_action text) returns public.ingredients
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := public.require_user();
  v_row public.ingredients;
begin
  if p_action is null or p_action not in ('pin', 'unpin', 'remove') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  update public.ingredients
  set pinned = p_action = 'pin', status = case when p_action = 'remove' then 'removed' else status end
  where id = p_id and user_id = v_user and status in ('new', 'used')
  returning * into v_row;
  if not found then
    raise exception 'This idea is no longer in your Library.' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- The plans founders have today, and what their posts already used.
select public.ingredients_from_plan(user_id, body, null, false) from public.marketing_documents_latest where kind = 'post_plan';
update public.ingredients i set status = 'used', used_at = c.at
from (select user_id, public.ingredient_text(l, 300) as line, max(created_at) as at
      from public.content_items, jsonb_array_elements_text(
        case when jsonb_typeof(body->'pillar'->'evidence') = 'array' then body->'pillar'->'evidence' else '[]'::jsonb end) l
      group by 1, 2) c
where c.user_id = i.user_id and c.line = i.line and i.status = 'new';

alter table public.cmo_runs drop constraint if exists cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind = any (array[
  'onboard', 'plan_week', 'post_draft', 'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory',
  'review_week', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research',
  'distill_ratings', 'repurpose_post', 'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft',
  'reddit_scan', 'refresh_ingredients'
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
    else 0 end
$$;

create or replace function public.cmo_job_price(p_kind text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_kind when 'plan_week' then 1 when 'post_draft' then 1 when 'sales_scan' then 5
    when 'competitor_research' then 2 when 'pull_metrics' then 0 when 'summarize_memory' then 0 when 'review_week' then 0 when 'refresh_ingredients' then 0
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

create or replace function public.enqueue_cmo_run(p_kind text, p_input jsonb DEFAULT '{}'::jsonb) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- Posting is ordered only by Schedule, for a slot whose card the founder approved.
  -- The schedule's own jobs are free and spend provider money (the planner model, ScrapeCreators): only the schedule
  -- queues them (enqueue_cmo_run_for), never a direct call (review R5).
  if p_kind in ('publish_post', 'review_week', 'refresh_ingredients', 'pull_metrics', 'summarize_memory', 'distill_ratings', 'repurpose_post', 'photo_caption') then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  return public.cmo_enqueue(public.require_user(), p_kind, p_input);
end;
$$;

create or replace function public.work_order_department(p_kind text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_kind
    when 'post_draft' then 'writer' when 'sales_scan' then 'sales'
    when 'competitor_research' then 'research' when 'pull_metrics' then 'research' when 'review_week' then 'research' when 'refresh_ingredients' then 'research'
    when 'build_video' then 'studio' when 'cut_shorts' then 'studio' when 'build_slideshow' then 'studio' when 'build_post_image' then 'studio' when 'post_video' then 'studio'
    when 'niche_video_research' then 'research'
    when 'publish_post' then 'publish' when 'write_caption' then 'writer' when 'write_video_brief' then 'writer' when 'write_slides' then 'writer'
    else 'brain' end
$$;

create or replace function public.work_order_for_run(p_run public.cmo_runs) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_row public.work_orders;
  v_root public.work_orders;
  v_source text := p_run.input->>'source';
  v_free integer;
  v_price integer;
begin
  select * into v_row from public.work_orders where run_id = p_run.id limit 1;
  if found or p_run.kind in ('onboard', 'plan_week') then
    return v_row;
  end if;
  if coalesce(p_run.input->>'order_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    update public.work_orders set run_id = p_run.id, updated_at = now()
    where id = (p_run.input->>'order_id')::uuid and user_id = p_run.user_id and kind = p_run.kind
      and run_id is null and status in ('queued', 'deferred')
    returning * into v_row;
    if found then
      return v_row;
    end if;
  end if;
  select * into v_root from public.work_orders
  where user_id = p_run.user_id and parent_id is null and week = date_trunc('week', public.user_today(p_run.user_id))::date;
  if not found then
    return null;
  end if;
  select * into v_row from public.work_orders
  where root_id = v_root.id and kind = p_run.kind and run_id is null and status in ('queued', 'deferred')
  order by due_at nulls last, created_at
  limit 1
  for update skip locked;
  if not found then
    -- A run the week plan did not order (Scan now, the chat) is paid on its own: its order is created within what the
    -- week has free (so `work_order_create`'s check passes, counted the same way, under a lock on the root so two such
    -- runs do not count the same credits), then carries the job's price. The week's own budget is never raised here:
    -- it is the cap `cmo_runs_budget_gate` holds the CMO's own runs to (security review 2026-11-24).
    v_price := coalesce(public.cmo_job_price(p_run.kind), 0);
    select * into v_root from public.work_orders where id = v_root.id for update;
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_row := public.work_order_create(p_run.user_id, v_root.week, v_root.id, p_run.kind,
      case p_run.kind
        when 'post_draft' then 'Draft a post' when 'sales_scan' then coalesce(p_run.input->>'brief', 'Find people asking')
        when 'competitor_research' then 'Competitor research' when 'niche_video_research' then 'What works on video in your niche' when 'pull_metrics' then 'Pull post metrics'
        when 'summarize_memory' then 'Weekly memory' when 'review_week' then 'Sunday review' when 'refresh_ingredients' then 'New ideas for your pillars' else p_run.kind end,
      jsonb_build_object('objective', coalesce(p_run.input->>'brief', p_run.kind)), least(v_price, greatest(v_free, 0)), null, '{}',
      case when v_source in ('chat', 'mcp') then v_source when v_source = 'schedule' then 'loop' else 'founder' end);
  end if;
  update public.work_orders set run_id = p_run.id, budget_credits = greatest(budget_credits, coalesce(v_price, 0)), updated_at = now()
  where id = v_row.id returning * into v_row;
  return v_row;
end;
$_$;

revoke all on function public.ingredient_clean(text) from public, anon, authenticated;
revoke all on function public.ingredient_text(text, integer) from public, anon, authenticated;
revoke all on function public.plan_pillars(jsonb) from public, anon, authenticated;
revoke all on function public.ingredients_from_plan(uuid, jsonb, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.marketing_documents_ingredients() from public, anon, authenticated;
revoke all on function public.content_items_ingredients() from public, anon, authenticated;
revoke all on function public.cmo_add_ingredients(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.ingredient_add(text, text) from public, anon;
revoke all on function public.ingredient_set(uuid, text) from public, anon;
grant execute on function public.cmo_add_ingredients(uuid, uuid, jsonb) to service_role;
grant execute on function public.ingredient_clean(text) to service_role;
grant execute on function public.ingredient_add(text, text) to authenticated;
grant execute on function public.ingredient_set(uuid, text) to authenticated;
