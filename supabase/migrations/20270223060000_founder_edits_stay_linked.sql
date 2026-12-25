-- What the founder changes by hand stays part of the plan (owner, 2026-12-24).
--
-- 1. A draft rewritten in the Composer became a new post with no topic, idea or format, so the weekly review could not
--    count it and the next plan did not know the topic had been posted. It keeps them now.
-- 2. The hourly clean-up dropped the founder's own idea two days after its day, while the schedule kept it waiting for a
--    paused agent or a full review queue. It waits 30 days.

create or replace function public.composer_schedule(p_platform text, p_text text, p_chain jsonb default null,
  p_at timestamptz default null, p_replaces uuid default null) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_platform text := lower(btrim(coalesce(p_platform, '')));
  v_label text;
  v_limit integer;
  v_text text := btrim(coalesce(p_text, ''));
  v_chain jsonb;
  v_account public.social_accounts;
  v_at timestamptz;
  v_root public.work_orders;
  v_order public.work_orders;
  v_item uuid;
  v_deliverable uuid;
  v_slot public.schedule_slots;
  v_kept jsonb := '{}'::jsonb;
begin
  if v_platform not in ('x', 'threads', 'linkedin', 'facebook') then
    raise exception 'The Composer posts to X, Threads, LinkedIn or a Facebook Page.' using errcode = '22023';
  end if;
  v_label := public.schedule_platform_label(v_platform);
  select * into v_account from public.social_accounts
  where user_id = v_user and platform = v_platform and status = 'connected' order by connected_at, id limit 1;  -- the same account `post_proposal` picks
  if not found then
    raise exception 'Connect your % account first.', v_label using errcode = 'P0001';
  end if;

  if p_chain is not null and jsonb_typeof(p_chain) = 'array' and jsonb_array_length(p_chain) > 1 then
    if v_platform <> 'threads' then
      raise exception 'Only a Threads post goes out as a chain.' using errcode = '22023';
    end if;
    select jsonb_agg(to_jsonb(btrim(p #>> '{}')) order by o) into v_chain
    from jsonb_array_elements(p_chain) with ordinality as u(p, o);
    v_text := (select string_agg(p #>> '{}', E'\n\n' order by o) from jsonb_array_elements(v_chain) with ordinality as u(p, o));
    if not public.chain_valid(jsonb_build_object('chain', v_chain, 'text', v_text)) then
      raise exception 'A Threads chain is 2 to 25 posts, each 1 to 500 characters.' using errcode = '22023';
    end if;
  else
    v_limit := coalesce((public.platform_profile(v_platform)->>'limit')::integer, 3000);
    if char_length(v_text) not between 1 and v_limit then
      raise exception 'A % post is 1 to % characters.', v_label, v_limit using errcode = '22023';
    end if;
  end if;

  -- A draft opened with "Open in Composer" is replaced by what the founder wrote, before a time is picked, so its time is
  -- free again for auto-schedule.
  if p_replaces is not null then
    perform public.composer_replace_draft(v_user, p_replaces);
    -- What it is about stays: the review and the next plan read the topic, the idea and the format off the post.
    select coalesce(jsonb_object_agg(k.key, k.value), '{}'::jsonb) into v_kept
    from public.content_items c, jsonb_each(c.body) k
    where c.id = p_replaces and c.user_id = v_user and k.key in ('pillar', 'from', 'format', 'again');
  end if;

  if p_at is not null then
    if p_at < now() + interval '1 minute' then
      raise exception 'Pick a time that has not passed yet.' using errcode = '22023';
    end if;
    v_at := p_at;
  else
    v_at := public.schedule_pick_time(v_user, v_platform, null::uuid, null::uuid);
    if v_at is null then
      raise exception 'Your calendar has no free time on % in the next two weeks. Pick a time.', v_label using errcode = 'P0001';
    end if;
  end if;

  v_root := public.work_order_week_root(v_user);
  v_order := public.work_order_create(v_user, v_root.week, v_root.id, 'compose_post',
    left('Your ' || v_label || ' post from the Composer', 200),
    jsonb_build_object('objective', 'Post what the founder wrote in the Composer.'), 0, null, '{}', 'founder', null, 'publish');

  insert into public.content_items (user_id, department, platform, day, idea, reason, status, body, decided_at)
  values (v_user, 'post', left(coalesce(public.platform_profile(v_platform)->>'label', v_label), 20),
    (v_at at time zone public.schedule_timezone(v_user))::date,
    left(coalesce(nullif(split_part(v_text, E'\n', 1), ''), v_text), 300), 'Written by you in the Composer.', 'approved',
    v_kept || jsonb_build_object('text', v_text, 'targets', jsonb_build_array(v_platform), 'source', 'composer',
      'proposed', jsonb_build_object('platform', v_platform, 'at', to_char(v_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'account_id', v_account.id,
        'handle', left(v_account.handle, 100), 'mode', 'publish', 'picked', case when p_at is null then 'ferreto' else 'founder' end))
      || case when v_chain is not null then jsonb_build_object('chain', v_chain) else '{}'::jsonb end,
    now())
  returning id into v_item;

  -- `decided` fires `schedule_follow_deliverable`, which takes the proposed time (`schedule_take_proposal`).
  insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
  values (v_user, v_order.id, 'post', 'content_item', v_item, 'decided')
  returning id into v_deliverable;
  -- An order goes queued → running → done; done needs the deliverable, which it now has.
  perform public.work_order_move(v_order.id, 'running');
  perform public.work_order_move(v_order.id, 'done', 'Scheduled from the Composer');

  select * into v_slot from public.schedule_slots where deliverable_id = v_deliverable and platform = v_platform
  order by created_at desc limit 1;
  if not found then
    raise exception 'That time could not be booked on %. Pick another time.', v_label using errcode = 'P0001';
  end if;
  return jsonb_build_object('item_id', v_item, 'slot_id', v_slot.id, 'platform', v_platform, 'publish_at', v_slot.publish_at,
    'status', v_slot.status, 'note', v_slot.error->>'message');
end;
$$;

create or replace function public.cmo_expire_planned(p_days integer default 2)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item record;
  v_order record;
  v_count integer := 0;
begin
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'Invalid number of days.' using errcode = '22023';
  end if;
  for v_item in
    select c.id from public.content_items c
    where c.status = 'planned' and c.department in ('post', 'sales') and c.day < current_date - case
        -- The founder's own idea waits while its agent is paused or their drafts pile up.
        when c.body->>'source' = 'founder' then greatest(p_days, 30) else p_days end
      -- A run already named this item: it drafts it, or finds it gone and gives the credit back.
      and not exists (
        select 1 from public.cmo_runs r
        where r.user_id = c.user_id and r.status in ('queued', 'running') and r.input->>'item_id' = c.id::text)
    order by c.day, c.id
    for update of c skip locked
  loop
    for v_order in
      select o.id from public.work_orders o where o.item_id = v_item.id and o.status in ('queued', 'deferred')
    loop
      perform public.work_order_move(v_order.id, 'cancelled', 'Its day passed before it was drafted');
    end loop;
    delete from public.content_items where id = v_item.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
