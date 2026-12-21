-- An edited post went out as the draft it replaced (owner, 2026-12-21: "mấy bài mình edit nó không chạy vào database
-- mà gửi thẳng bài chưa edit tới zernio"). `cmo_decide_post` keeps the founder's words in `final_text`, but
-- `schedule_content`, which is what the slot's approval covers and what the publish job sends, read `body.text` only.
-- It now reads `final_text` first. The alternate a founder picked on the card had the same fault and is fixed with it.
-- A second path lost the edit too: "Open in Composer" (below).
--
-- Slots approved before this change hold a hash of the draft's words: under the new `schedule_content` they would be
-- refused at their time. The founder approved their own words on the card, so each slot whose approval held before the
-- change is given the snapshot it holds after it. Nothing else moves: a slot that did not hold stays refused.

-- The live slots of edited posts whose approval holds now, under the old reading.
create temp table edited_post_slots on commit drop as
  select s.id
  from public.schedule_slots s
  join public.deliverables d on d.id = s.deliverable_id and d.ref_kind = 'content_item'
  join public.content_items c on c.id = d.ref_id
  where s.status in ('waiting', 'due', 'reminded', 'failed')
    and nullif(btrim(c.final_text), '') is not null and c.final_text is distinct from c.body->>'text'
    and public.schedule_approval_holds(s);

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
    -- The words the founder approved: an edit, or the alternate they picked, is `final_text`. Read from `body` alone,
    -- an edited post went out as the draft it replaced (owner, 2026-12-21). A thread or chain is approved as written,
    -- so words that differ from the draft leave it behind.
    select coalesce(nullif(btrim(final_text), ''), body->>'text', ''),
      case when final_text is not null and final_text is distinct from body->>'text' then null
      when public.thread_valid(body) then body->'thread'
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

-- "Open in Composer" opened a draft's words, but scheduling them there made a second post and left the draft where it
-- was: with Autopilot on, or once approved, the draft went out unedited beside the edit. The Composer now names the
-- draft it replaces, and the draft and its slots are taken off the calendar in the same transaction.
create or replace function public.composer_replace_draft(p_user uuid, p_item uuid) returns void
  language plpgsql security definer
  set search_path to 'public'
as $$
declare
  v_row public.content_items;
begin
  select * into v_row from public.content_items
  where id = p_item and user_id = p_user and department = 'post'
  for update;
  if not found then
    raise exception 'The draft you opened is gone. Open it again from Drafts.' using errcode = 'P0002';
  end if;
  if v_row.status = 'published' then
    raise exception 'That draft already went out. Clear the Composer to schedule this as a new post.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
             where d.ref_kind = 'content_item' and d.ref_id = p_item and s.status = 'publishing') then
    raise exception 'That draft is going out right now. Try again in a minute.' using errcode = 'P0001';
  end if;
  update public.approvals a set status = 'cancelled', decided_at = now()
  from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
  where a.ref_kind = 'schedule_slot' and a.ref_id = s.id and a.status in ('waiting', 'held')
    and d.ref_kind = 'content_item' and d.ref_id = p_item and s.status in ('proposed', 'waiting', 'due', 'reminded', 'failed');
  update public.schedule_slots s set status = 'cancelled', updated_at = now()
  from public.deliverables d
  where d.id = s.deliverable_id and d.ref_kind = 'content_item' and d.ref_id = p_item
    and s.status in ('proposed', 'waiting', 'due', 'reminded', 'failed');
  -- Skipped closes its card, if one still waits. Marked, so it does not read as a draft the founder turned down.
  update public.content_items
  set status = 'skipped', decided_at = coalesce(decided_at, now()), updated_at = now(),
    body = body || jsonb_build_object('replaced_in_composer', true)
  where id = p_item and status <> 'skipped';
end;
$$;

revoke all on function public.composer_replace_draft(uuid, uuid) from public, anon, authenticated;

drop function if exists public.composer_schedule(text, text, jsonb, timestamptz);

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

revoke all on function public.composer_schedule(text, text, jsonb, timestamptz, uuid) from public;
grant execute on function public.composer_schedule(text, text, jsonb, timestamptz, uuid) to authenticated;


-- The approvals of `p_slots`, given the snapshot their slot has now. Called once by this migration; not the app's.
create or replace function public.schedule_approval_resnapshot(p_slots uuid[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots;
  v_snapshot jsonb;
  v_count integer := 0;
begin
  for v_slot in select * from public.schedule_slots where id = any(p_slots) and approval_id is not null loop
    v_snapshot := public.approval_snapshot('schedule_slot', v_slot.id);
    continue when v_snapshot is null;
    update public.approvals set snapshot = v_snapshot, content_hash = public.approval_hash(v_snapshot)
    where id = v_slot.approval_id and ref_kind = 'schedule_slot' and ref_id = v_slot.id and status in ('approved', 'edited')
      and content_hash is distinct from public.approval_hash(v_snapshot);
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.schedule_approval_resnapshot(uuid[]) from public, anon, authenticated;

select public.schedule_approval_resnapshot(array(select id from edited_post_slots));
