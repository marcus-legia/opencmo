-- Composer posts through Zernio (owner, 2026-12-20: "composer vẫn dùng zernio nhưng có quyền chọn ngày giờ đăng riêng
-- hoặc nút schedule automation"). Before this the Composer only copied the text and opened the platform.
--
-- `composer_schedule` turns what the founder wrote into an approved post with one slot: at the time they picked, or
-- (no time) at the next free time Ferreto would pick. It rides the existing path instead of a new one: the post's
-- `body.proposed` carries the time, the deliverable is inserted `decided`, and `schedule_follow_deliverable` →
-- `schedule_propose` → `schedule_take_proposal` makes the waiting slot and its approved schedule approval, with every
-- rule those already hold (gap, daily cap, the account being connected, `schedule_ready_check`).
--
-- A Threads chain written box by box is `body.chain`: 2–25 posts, each 1–500 characters, `text` being the posts
-- joined by a blank line. `schedule_content` sends it as the slot's `thread`, so each box goes out as one post and
-- the next replies to it (Zernio `threadItems`), instead of being cut again by character count.

create or replace function public.chain_valid(p_body jsonb) returns boolean
  language sql immutable
  set search_path to 'public'
as $$
  select jsonb_typeof(p_body->'chain') = 'array'
    and jsonb_array_length(p_body->'chain') between 2 and 25
    and not exists (select 1 from jsonb_array_elements(p_body->'chain') p
                    where jsonb_typeof(p) <> 'string' or char_length(btrim(p #>> '{}')) not between 1 and 500)
    and p_body->>'text' = (select string_agg(p #>> '{}', E'\n\n' order by o) from jsonb_array_elements(p_body->'chain') with ordinality as u(p, o));
$$;

create or replace function public.schedule_content(p_deliverable uuid, p_platform text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_d public.deliverables;
  v_text text;
  v_title text;
  v_doc text;
  v_image_clip uuid;
  v_image jsonb;
  v_thread jsonb;
  v_variant text;
  v_photos text[];
begin
  select * into v_d from public.deliverables where id = p_deliverable;
  if not found then
    return null;
  end if;
  if v_d.ref_kind = 'content_item' then
    select coalesce(body->>'text', ''), case when public.thread_valid(body) then body->'thread'
      -- A Threads chain written box by box in the Composer (owner, 2026-12-20): each box is one post of the chain.
      when p_platform = 'threads' and public.chain_valid(body) then body->'chain' end, photos
    into v_text, v_thread, v_photos from public.content_items where id = v_d.ref_id;
    -- The founder had the post rewritten for this platform: its slot there carries the rewrite, the others the core.
    v_variant := public.post_variant_text(v_d.ref_id, p_platform);
    if v_variant is not null then
      v_text := v_variant;
      v_thread := null;
    end if;
    -- The post's newest image (P5 B4), as its cover still of the image's document as it is now. Only a post with an
    -- image carries the key, so the hash of a post without one is what it was before P5.
    select i.ref_id into v_image_clip from public.deliverables i
    where i.post_id = v_d.ref_id and i.kind = 'image' order by i.created_at desc limit 1;
    if v_image_clip is not null then
      select jsonb_build_object('clip_id', v_image_clip,
          'object', t.output->'stills'->coalesce((t.output->>'cover_index')::integer, 0)->>'object',
          'bytes', t.output->'stills'->coalesce((t.output->>'cover_index')::integer, 0)->'bytes')
        into v_image
      from public.tasks t join public.editor_projects p on p.clip_id = t.clip_id
      where t.clip_id = v_image_clip and t.kind = 'render_stills' and t.status = 'done'
        and t.settings_hash = public.editor_document_hash(p.document)
      order by t.finished_at desc nulls last limit 1;
      if v_image->>'object' is null then
        v_image := null;
      end if;
    end if;
    -- The founder's own photos (owner, 2026-11-13) go out with the post on every platform of its slot, in their order,
    -- in place of a generated image. The publish job posts `photos` as it does a photo post's.
    if cardinality(v_photos) > 0 then
      v_image := null;
    end if;
    return jsonb_build_object('clip_id', null, 'text', v_text, 'title', null,
      'content_hash', public.approval_hash(jsonb_build_object('text', v_text)
        || case when v_image is not null then jsonb_build_object('image', v_image->>'object') else '{}'::jsonb end
        || case when cardinality(v_photos) > 0 then jsonb_build_object('photos', to_jsonb(v_photos)) else '{}'::jsonb end
        || case when v_thread is not null then jsonb_build_object('thread', v_thread) else '{}'::jsonb end))
      || case when v_image is not null then jsonb_build_object('image', v_image) else '{}'::jsonb end
      || case when cardinality(v_photos) > 0 then jsonb_build_object('photos', to_jsonb(v_photos)) else '{}'::jsonb end
      || case when v_thread is not null then jsonb_build_object('thread', v_thread) else '{}'::jsonb end;
  elsif v_d.ref_kind = 'photo_post' then
    -- The caption and the photos in the founder's order; both are in the hash, so a change after approval refuses it.
    return (select jsonb_build_object('clip_id', null, 'text', p.caption, 'title', null, 'photos', to_jsonb(p.photos),
        'content_hash', public.approval_hash(jsonb_build_object('text', p.caption, 'photos', to_jsonb(p.photos))))
      from public.photo_posts p where p.id = v_d.ref_id);
  elsif v_d.ref_kind = 'clip' then
    select public.editor_document_hash(document) into v_doc from public.editor_projects where clip_id = v_d.ref_id;
    select body->>'text', body->>'title' into v_text, v_title
    from public.content_items
    where clip_id = v_d.ref_id and department = 'video' and platform = public.platform_profile_id(p_platform)
      and status in ('in_review', 'approved', 'published');
    return jsonb_build_object('clip_id', v_d.ref_id, 'text', v_text, 'title', v_title,
      'content_hash', public.approval_hash(jsonb_strip_nulls(jsonb_build_object('document_hash', v_doc, 'text', v_text,
        'title', v_title))));
  end if;
  return null;
end;
$$;


create or replace function public.composer_schedule(p_platform text, p_text text, p_chain jsonb default null,
  p_at timestamptz default null) returns jsonb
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
    jsonb_build_object('text', v_text, 'targets', jsonb_build_array(v_platform), 'source', 'composer',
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

revoke all on function public.composer_schedule(text, text, jsonb, timestamptz) from public;
grant execute on function public.composer_schedule(text, text, jsonb, timestamptz) to authenticated;
revoke all on function public.chain_valid(jsonb) from public, anon, authenticated;
