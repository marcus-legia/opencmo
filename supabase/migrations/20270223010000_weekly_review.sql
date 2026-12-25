-- The weekly review from real numbers (owner, 2026-12-23).
--
-- 1. `post_metrics.platform`: a post shared on X and Threads kept one channel's numbers, whichever slot was newest.
-- 2. `cmo_review_posts`: each published post on each channel with its first settled reading, for the Sunday review.
-- 3. `weekly_reviews`: what the review found, shown on Analytics and in the Monday email.

alter table public.post_metrics add column platform text
  check (platform in ('x', 'threads', 'linkedin', 'facebook', 'tiktok', 'youtube', 'instagram', 'reddit'));

-- Older rows: the public reading only read X; Zernio's rows say it in their link. The rest stay null and read as the
-- item's own channel.
update public.post_metrics set platform = case
    when source = 'public' then 'x'
    when url ~ '^https://(www\.)?(x|twitter)\.com/' then 'x'
    when url ~ '^https://(www\.)?threads\.(net|com)/' then 'threads'
    when url ~ '^https://(www\.)?linkedin\.com/' then 'linkedin'
    when url ~ '^https://(www\.)?facebook\.com/' then 'facebook'
  end
where platform is null;

-- The channel a calendar item is for, as `schedule_slots.platform` writes it.
create or replace function public.item_channel(p_item uuid) returns text
language sql stable security definer set search_path = public
as $$ select public.slot_platform_of(i.platform) from public.content_items i where i.id = p_item $$;

-- Published items per channel they went out on: every Zernio slot, and an item posted by hand on its own channel. An
-- item that Zernio posted counts on its own channel only when a slot, or a link to X, says it went there: a post
-- shared to Threads alone is still labelled X.
create or replace function public.published_on_channels(p_user uuid, p_since timestamptz)
returns table (item_id uuid, platform text, published_at timestamptz)
language sql stable security definer set search_path = public
as $$
  with slots as (
    select z.item_id, z.platform, min(z.published_at) as at
    from public.cmo_zernio_posts_all(p_user, p_since) z where z.item_id is not null
    group by 1, 2
  )
  select s.item_id, s.platform, s.at from slots s
  union all
  select p.item_id, public.slot_platform_of(p.platform), p.published_at
  from public.published_items(p_user, p_since) p
  join public.content_items i on i.id = p.item_id
  where public.slot_platform_of(p.platform) is not null
    and not exists (select 1 from slots s where s.item_id = p.item_id and s.platform = public.slot_platform_of(p.platform))
    and (not exists (select 1 from slots s where s.item_id = p.item_id)
      or (public.slot_platform_of(p.platform) = 'x' and i.external_url ~ '^https://(www\.)?(x|twitter)\.com/'))
$$;

create or replace function public.cmo_save_metrics(p_user uuid, p_rows jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row jsonb;
  v_count integer := 0;
  v_source text;
  v_item uuid;
  v_zernio uuid[];
  v_pairs text[];
  v_platform text;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then
    raise exception 'These numbers are not valid.' using errcode = '22023';
  end if;
  -- Once per save, not per row.
  if exists (select 1 from jsonb_array_elements(p_rows) r where r->>'source' = 'zernio') then
    select array_agg(z.item_id), array_agg(z.item_id || ':' || z.platform) into v_zernio, v_pairs
      from public.cmo_zernio_posts_all(p_user, '-infinity') z where z.item_id is not null;
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_source := coalesce(v_row->>'source', 'public');
    if v_source not in ('public', 'zernio') then
      raise exception 'These numbers are not valid.' using errcode = '22023';
    end if;
    v_item := (v_row->>'item_id')::uuid;
    -- The public reading only ever reads X. A Zernio row without a channel comes from a worker older than this column.
    v_platform := case when v_source = 'public' then 'x' else v_row->>'platform' end;
    -- Only the founder's own published posts: the job never writes numbers onto someone else's.
    if (v_source = 'public' and exists (select 1 from public.content_items i
          where i.id = v_item and i.user_id = p_user and i.status = 'published'))
       or (v_source = 'zernio' and v_item = any(v_zernio)
           and (v_platform is null or (v_item || ':' || v_platform) = any(v_pairs))) then
      if coalesce(v_row->>'views', v_row->>'impressions', v_row->>'likes', v_row->>'replies', v_row->>'reposts', v_row->>'engagements') is null then
        continue;
      end if;
      insert into public.post_metrics (user_id, item_id, url, views, likes, replies, reposts, source, impressions, engagements, platform)
      values (p_user, v_item, left(coalesce(v_row->>'url', ''), 500),
        public.nonneg((v_row->>'views')::bigint), public.nonneg((v_row->>'likes')::bigint),
        public.nonneg((v_row->>'replies')::bigint), public.nonneg((v_row->>'reposts')::bigint),
        v_source, public.nonneg((v_row->>'impressions')::bigint), public.nonneg((v_row->>'engagements')::bigint), v_platform);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.best_time_posts(p_user uuid) RETURNS TABLE(item_id uuid, platform text, hour smallint, views_per_hour double precision)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with r as (select public.best_time_rules() as j),
  latest as (
    select distinct on (m.item_id, c.platform) m.item_id, c.platform, greatest(m.views, m.impressions) as views, m.measured_at
    from public.post_metrics m
    -- A reading from before the column counts on the item's own channel, not beside it.
    cross join lateral (select coalesce(m.platform, public.item_channel(m.item_id)) as platform) c
    where m.user_id = p_user
    order by m.item_id, c.platform, m.measured_at desc
  )
  select p.item_id, p.platform,
    extract(hour from p.published_at at time zone public.schedule_timezone(p_user))::smallint,
    l.views / greatest(1.0, extract(epoch from l.measured_at - p.published_at) / 3600.0)
  from r, public.published_on_channels(p_user, now() - make_interval(days => (r.j->>'windowDays')::integer)) p
  join latest l on l.item_id = p.item_id and l.platform = p.platform
  where l.views is not null
    and p.platform in ('x', 'threads', 'linkedin', 'facebook', 'tiktok', 'youtube', 'instagram')
    and p.published_at <= now() - make_interval(hours => (r.j->>'settleHours')::integer)
$$;

-- What the Sunday review compares. The first reading at two days old or more, so a post read daily and one read once a
-- week are measured at about the same age; a post on X with no reach was not read (Zernio answers zero when X numbers
-- are off). 35 days: 28 of readings plus the week a post can wait for its first one.
create or replace function public.cmo_review_posts(p_user uuid, p_until timestamptz)
returns table (item_id uuid, platform text, title text, published_at timestamptz, pillar_id text, pillar_name text,
  format text, reach bigint, measured_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select p.item_id, p.platform, left(split_part(btrim(coalesce(i.final_text, i.idea)), E'\n', 1), 200), p.published_at,
    left(nullif(i.body->'pillar'->>'id', ''), 80), left(nullif(i.body->'pillar'->>'name', ''), 120),
    left(nullif(i.body->>'format', ''), 60), m.reach, m.measured_at
  from public.published_on_channels(p_user, p_until - interval '35 days') p
  join public.content_items i on i.id = p.item_id and i.department = 'post'
  left join lateral (
    select greatest(m.views, m.impressions) as reach, m.measured_at
    from public.post_metrics m
    where m.item_id = p.item_id and coalesce(m.platform, public.slot_platform_of(i.platform)) = p.platform
      and m.measured_at >= p.published_at + interval '48 hours' and m.measured_at < p_until
      and greatest(m.views, m.impressions) is not null
      and (p.platform <> 'x' or greatest(m.views, m.impressions) > 0)
    order by m.measured_at limit 1
  ) m on true
  where p.published_at < p_until
  order by p.published_at desc
  limit 1000
$$;

create table public.weekly_reviews (
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Monday of the week reviewed.
  week date not null check (extract(isodow from week) = 1),
  run_id uuid references public.cmo_runs(id) on delete set null,
  body jsonb not null check (jsonb_typeof(body) = 'object' and pg_column_size(body) <= 65536),
  created_at timestamptz not null default now(),
  primary key (user_id, week)
);
create index weekly_reviews_run_id_idx on public.weekly_reviews (run_id);
alter table public.weekly_reviews enable row level security;
create policy "read own weekly reviews" on public.weekly_reviews
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.weekly_reviews from anon, authenticated;
grant select on public.weekly_reviews to authenticated;

create or replace function public.cmo_save_weekly_review(p_user uuid, p_run uuid, p_week date, p_body jsonb)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_week is null or extract(isodow from p_week) <> 1 then
    raise exception 'The week must start on a Monday.' using errcode = '22023';
  end if;
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    raise exception 'This review is not valid.' using errcode = '22023';
  end if;
  insert into public.weekly_reviews (user_id, week, run_id, body) values (p_user, p_week, p_run, p_body)
  on conflict (user_id, week) do update set body = excluded.body, run_id = excluded.run_id, created_at = now();
  -- As the lessons: a year is kept.
  delete from public.weekly_reviews where user_id = p_user and week < p_week - 364;
end;
$$;

create or replace function public.post_history_wipe(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_items uuid[];
  v_deliverables uuid[];
  v_slots uuid[];
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into v_items
    from public.content_items
   where user_id = p_user and department = 'post';
  if cardinality(v_items) = 0 then
    return 0;
  end if;
  -- A deliverable names its subject by (ref_kind, ref_id), with no foreign key to the item, so neither it nor the
  -- schedule slot that hangs off it cascades. Left behind, a slot of a deleted post still has a time and can publish.
  select coalesce(array_agg(id), '{}'::uuid[]) into v_deliverables
    from public.deliverables
   where user_id = p_user and ref_kind = 'content_item' and ref_id = any(v_items);
  select coalesce(array_agg(id), '{}'::uuid[]) into v_slots
    from public.schedule_slots
   where user_id = p_user and deliverable_id = any(v_deliverables);
  -- An approval names its subject the same way, and the delete trigger on an item only closes its card
  -- (`approvals_sync` -> `approval_close`), so the rows have to go from here.
  delete from public.approvals
   where user_id = p_user
     and ((ref_kind = 'content_item' and ref_id = any(v_items))
       or (ref_kind = 'schedule_slot' and ref_id = any(v_slots)));
  delete from public.schedule_slots where id = any(v_slots);
  delete from public.deliverables where id = any(v_deliverables);
  -- post_metrics, post_variants and cmo_draft_ratings do have a foreign key to the item, and cascade.
  delete from public.content_items where id = any(v_items);
  -- A review names those posts.
  delete from public.weekly_reviews where user_id = p_user;
  return cardinality(v_items);
end;
$$;

revoke all on function public.item_channel(uuid) from public, anon, authenticated;
revoke all on function public.published_on_channels(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.cmo_review_posts(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.cmo_save_weekly_review(uuid, uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.cmo_review_posts(uuid, timestamptz) to service_role;
grant execute on function public.cmo_save_weekly_review(uuid, uuid, date, jsonb) to service_role;
