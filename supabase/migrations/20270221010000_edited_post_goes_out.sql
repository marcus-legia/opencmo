-- An edited post went out as the draft it replaced (owner, 2026-12-21: "mấy bài mình edit nó không chạy vào database
-- mà gửi thẳng bài chưa edit tới zernio"). `cmo_decide_post` keeps the founder's words in `final_text`, but
-- `schedule_content`, which is what the slot's approval covers and what the publish job sends, read `body.text` only.
-- It now reads `final_text` first. The alternate a founder picked on the card had the same fault and is fixed with it.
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
