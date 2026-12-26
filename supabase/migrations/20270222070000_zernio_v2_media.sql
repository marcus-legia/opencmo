-- Zernio API v2 (2026-12-24): a presigned upload is confirmed with its upload id (`POST /v2/media/uploads/{id}/complete`)
-- before a post names the file. The id rides in the `publish_media` task's payload, and the slot read returns it.
-- An upload queued before this has none: the job then posts without confirming, as under v1.

begin;

drop function if exists public.publish_media_queue(uuid, uuid, uuid, text, text, text);

create or replace function public.publish_media_queue(p_slot uuid, p_user uuid, p_order uuid, p_object text, p_upload_url text,
  p_public_url text, p_upload_id text default null) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_slot public.schedule_slots := public.publish_slot_guard(p_slot, p_user, p_order);
  v_task uuid;
begin
  if v_slot.status <> 'publishing' then
    raise exception 'This post is not being published.' using errcode = 'P0001';
  end if;
  if p_object is null or p_object !~ ('^' || p_user::text || '/[0-9a-f-]{36}/[0-9a-f-]{36}(\.mp4|-[0-9]{2}\.png)$') then
    raise exception 'That export is not this founder''s.' using errcode = '22023';
  end if;
  if p_upload_url !~ '^https://' or char_length(p_upload_url) > 2048
     or p_public_url !~ '^https://' or char_length(p_public_url) > 2048
     or (p_upload_id is not null and p_upload_id !~ '^[A-Za-z0-9_-]{1,200}$') then
    raise exception 'The upload address is not valid.' using errcode = '22023';
  end if;
  insert into public.tasks (user_id, kind, clip_id, payload, request_id, status)
  values (p_user, 'publish_media', coalesce(public.approval_snapshot('schedule_slot', p_slot)->>'clip_id',
      public.approval_snapshot('schedule_slot', p_slot)->'image'->>'clip_id')::uuid,
    jsonb_build_object('bucket', 'exports', 'object', p_object, 'upload_url', p_upload_url, 'public_url', p_public_url,
      'content_type', case when p_object like '%.png' then 'image/png' else 'video/mp4' end, 'slot_id', p_slot)
      || case when p_upload_id is null then '{}'::jsonb else jsonb_build_object('upload_id', p_upload_id) end,
    gen_random_uuid(), 'queued')
  returning id into v_task;
  update public.schedule_slots set media_task_id = v_task, updated_at = now() where id = p_slot;
  return v_task;
end;
$_$;

revoke all on function public.publish_media_queue(uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.publish_media_queue(uuid, uuid, uuid, text, text, text, text) to service_role;

create or replace function public.publish_slot_read(p_slot uuid, p_user uuid, p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots := public.publish_slot_guard(p_slot, p_user, p_order);
  v_account public.social_accounts;
  v_approval public.approvals;
  v_current jsonb := public.schedule_content(v_slot.deliverable_id, v_slot.platform);
  v_export jsonb;
  v_task public.tasks;
  v_media jsonb := '{"state": "none"}'::jsonb;
begin
  select * into v_account from public.social_accounts where id = v_slot.account_id;
  select * into v_approval from public.approvals where id = v_slot.approval_id;
  if v_current->>'clip_id' is not null then
    select jsonb_build_object('object', t.output_path, 'bytes', t.bytes, 'contentType', 'video/mp4') into v_export
    from public.tasks t join public.editor_projects p on p.clip_id = t.clip_id
    where t.clip_id = (v_current->>'clip_id')::uuid and t.kind = 'render_document' and t.status = 'done'
      and t.settings_hash = public.editor_document_hash(p.document) and t.output_path is not null
    order by t.finished_at desc nulls last limit 1;
  elsif v_current->'image'->>'object' is not null then
    v_export := jsonb_build_object('object', v_current->'image'->>'object', 'bytes', v_current->'image'->'bytes', 'contentType', 'image/png');
  end if;
  select * into v_task from public.tasks where id = v_slot.media_task_id;
  if v_task.id is not null then
    v_media := case v_task.status
      when 'done' then jsonb_build_object('state', 'done', 'publicUrl', v_task.payload->>'public_url', 'uploadId', v_task.payload->>'upload_id',
        'contentType', coalesce(v_task.payload->>'content_type', 'video/mp4'))
      when 'failed' then jsonb_build_object('state', 'failed', 'error', coalesce(v_task.error, 'The video could not be uploaded.'))
      when 'cancelled' then jsonb_build_object('state', 'failed', 'error', 'The video upload was cancelled.')
      else jsonb_build_object('state', 'running', 'startedAt', to_jsonb(coalesce(v_task.started_at, v_task.created_at))) end;
  end if;
  return jsonb_build_object('id', v_slot.id, 'status', v_slot.status, 'platform', v_slot.platform, 'mode', v_slot.mode,
    'accountId', v_slot.account_id, 'zernioAccountId', v_account.zernio_account_id, 'accountStatus', v_account.status,
    'publishAt', to_jsonb(v_slot.publish_at), 'windowEndsAt', to_jsonb(v_slot.window_ends_at), 'options', v_slot.options,
    -- One key per attempt: a re-run inside an attempt repeats safely; a Retry is a new post, not Zernio's cached answer.
    'idempotencyKey', v_slot.idempotency_key || ':' || v_slot.attempts, 'approvalStatus', v_approval.status, 'snapshot', v_approval.snapshot,
    'current', v_current, 'export', v_export, 'media', v_media);
end;
$$;

commit;
