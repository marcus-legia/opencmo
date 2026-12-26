-- 20270223080000: one email, once (review of the Email agent, 2026-12-25). Two ways the same person could get two first
-- emails are closed: two websites that print the same address, and a send Zernio never answered that is clicked again
-- after Zernio has forgotten its idempotency key (it keeps one for 24 hours).

begin;

-- A send Zernio never answered, too old to resume: the same key would now send a second email. An hour short of the 24,
-- so a retry on the edge is never late. The web app uses the same 23 hours (`SEND_RESUMES_HOURS` in lib/outreach/view.ts).
create or replace function public.outreach_send_unanswered(p_status text, p_created_at timestamptz) returns boolean
  language sql stable set search_path to 'public'
as $$
  select p_status = 'sending' and p_created_at <= now() - interval '23 hours'
$$;
revoke all on function public.outreach_send_unanswered(text, timestamptz) from public, anon, authenticated;

-- Rebuilt from 20270222040000 (its newest definition); new: an unanswered send is asked about, never sent again on its
-- own, and an address already written to for another website is refused.
create or replace function public.outreach_send_begin(p_person uuid, p_subject text, p_body text)
returns jsonb language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_person public.outreach_people;
  v_box public.outreach_mailboxes;
  v_msg public.outreach_messages;
  v_sig text;
  v_domain text;
  v_other text;
begin
  if char_length(coalesce(btrim(p_subject), '')) not between 1 and 150 then
    raise exception 'The subject must be 1 to 150 characters.' using errcode = '22023';
  end if;
  if char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':outreach_send', 1713));
  if not public.cmo_paid(v_user) then
    raise exception 'Pick a plan to send emails.' using errcode = 'P0001';
  end if;
  select * into v_person from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if v_person.state = 'sent' then
    raise exception 'You already wrote to them.' using errcode = '22023';
  end if;
  if v_person.state <> 'waiting' or v_person.email is null then
    raise exception 'This address is still being checked. Try again after the next search.' using errcode = '22023';
  end if;
  select * into v_box from public.outreach_mailboxes where user_id = v_user;
  if not found then
    raise exception 'Connect your Gmail first.' using errcode = 'P0001';
  end if;
  if v_box.disconnected_at is not null then
    raise exception 'Your Gmail lost its connection. Connect it again in Settings.' using errcode = 'P0001';
  end if;
  v_domain := split_part(v_person.email, '@', 2);
  if exists (select 1 from public.outreach_blocks where user_id = v_user and value in (v_person.email, v_domain)) then
    raise exception 'You blocked this address.' using errcode = '22023';
  end if;
  if exists (select 1 from public.email_invalid_addresses where email = v_person.email) then
    raise exception 'That address does not exist: mail to it comes back.' using errcode = '22023';
  end if;

  select * into v_msg from public.outreach_messages where person_id = p_person and kind = 'first' and status = 'sending';
  if found then
    if public.outreach_send_unanswered(v_msg.status, v_msg.created_at) then
      raise exception 'Gmail never confirmed your last email to them. Look in your Sent folder, then say if it is there.'
        using errcode = 'P0001';
    end if;
    if v_msg.zernio_account_id = v_box.zernio_account_id and v_msg.to_email = v_person.email then
      return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
        'subject', v_msg.subject, 'body', v_msg.body, 'from', v_box.address);
    end if;
    if v_msg.created_at > now() - interval '10 minutes' then
      raise exception 'An earlier email to them is still going out. Try again in a few minutes.' using errcode = 'P0001';
    end if;
    update public.outreach_messages set status = 'unknown', error = 'no answer, replaced' where id = v_msg.id;
  end if;

  -- One first email per address too: two websites can print the same one.
  select coalesce(nullif(p.name, ''), p.site) into v_other from public.outreach_messages m
    join public.outreach_people p on p.id = m.person_id
  where m.user_id = v_user and m.to_email = v_person.email and m.person_id <> p_person
    and m.status in ('sending', 'sent', 'unknown')
  order by m.created_at limit 1;
  if v_other is not null then
    raise exception 'You already wrote to this address, for %.', v_other using errcode = '22023';
  end if;

  if public.outreach_sent_today(v_user) >= public.outreach_send_cap(v_user) then
    raise exception 'That is today''s % emails. The rest wait for tomorrow.', public.outreach_send_cap(v_user)
      using errcode = 'P0001';
  end if;
  select signature into v_sig from public.outreach_settings where user_id = v_user;
  insert into public.outreach_messages (user_id, person_id, zernio_account_id, to_email, subject, body)
  values (v_user, p_person, v_box.zernio_account_id, v_person.email, btrim(p_subject),
    btrim(p_body) || coalesce(E'\n\n' || v_sig, '') || E'\n\n' || 'If this isn''t relevant, just reply "no" and I won''t write again.')
  returning * into v_msg;
  -- The card keeps what was sent (an edit made just before Send counts as an edit), so Sent shows the real email.
  update public.outreach_people set draft_subject = btrim(p_subject), draft_body = btrim(p_body),
    draft_at = coalesce(draft_at, now()),
    draft_edited_at = case when draft_subject is distinct from btrim(p_subject) or draft_body is distinct from btrim(p_body)
      then now() else draft_edited_at end
  where id = p_person;
  return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
    'subject', v_msg.subject, 'body', v_msg.body, 'from', v_box.address);
end;
$$;
revoke all on function public.outreach_send_begin(uuid, text, text) from public, anon;
grant execute on function public.outreach_send_begin(uuid, text, text) to authenticated;

-- Rebuilt from 20270222050000 (its newest definition); new: an unanswered send is asked about.
create or replace function public.outreach_reply_begin(p_person uuid, p_kind text, p_body text,
  p_seen_reply uuid default null)
returns jsonb language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_person public.outreach_people;
  v_box public.outreach_mailboxes;
  v_first public.outreach_messages;
  v_msg public.outreach_messages;
  v_reply_to text;
  v_to text;
  v_seen uuid;
  v_step smallint;
  v_sig text;
begin
  if p_kind not in ('follow_up', 'answer') then
    raise exception 'Unknown kind of email.' using errcode = '22023';
  end if;
  if char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':outreach_send', 1713));
  if not public.cmo_paid(v_user) then
    raise exception 'Pick a plan to send emails.' using errcode = 'P0001';
  end if;
  select * into v_person from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if p_kind = 'follow_up' and v_person.state <> 'sent' then
    raise exception 'They are no longer waiting for a follow-up.' using errcode = '22023';
  end if;
  if p_kind = 'answer' and v_person.state <> 'replied' then
    raise exception 'They have not written back.' using errcode = '22023';
  end if;
  select * into v_first from public.outreach_messages
  where person_id = p_person and kind = 'first' and status = 'sent' and thread_id is not null;
  if not found then
    raise exception 'The first email has not gone out yet.' using errcode = '22023';
  end if;
  select * into v_box from public.outreach_mailboxes where user_id = v_user;
  if not found then
    raise exception 'Connect your Gmail first.' using errcode = 'P0001';
  end if;
  if v_box.disconnected_at is not null then
    raise exception 'Your Gmail lost its connection. Connect it again in Settings.' using errcode = 'P0001';
  end if;
  if v_box.zernio_account_id <> v_first.zernio_account_id then
    raise exception 'You connected another Gmail since the first email. Write to them from that one instead.'
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.outreach_blocks where user_id = v_user
    and value in (v_first.to_email, split_part(v_first.to_email, '@', 2))) then
    raise exception 'You blocked this address.' using errcode = '22023';
  end if;
  if exists (select 1 from public.email_invalid_addresses where email = v_first.to_email) then
    raise exception 'That address does not exist: mail to it comes back.' using errcode = '22023';
  end if;

  if p_kind = 'follow_up' then
    -- Mail from them that is not sorted yet: it may be a "no", so nothing goes until it is.
    if exists (select 1 from public.outreach_inbox where person_id = p_person and event = 'reply' and status = 'failed') then
      raise exception 'They wrote back, but Ferreto could not read it. Open the thread in Gmail.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.outreach_inbox where person_id = p_person and event = 'reply' and status = 'pending') then
      raise exception 'Ferreto is still reading a reply from them. Try again in a few minutes.' using errcode = 'P0001';
    end if;
    if v_person.followups >= 2 then
      raise exception 'Two follow-ups is the most Ferreto sends.' using errcode = '22023';
    end if;
    if v_person.next_followup_at is null or v_person.next_followup_at > now() then
      raise exception 'The next follow-up is not due yet.' using errcode = '22023';
    end if;
    v_step := v_person.followups + 1;
    v_to := v_first.to_email;
    select provider_message_id into v_reply_to from public.outreach_messages
    where person_id = p_person and kind in ('first', 'follow_up') and status = 'sent' and provider_message_id is not null
    order by sent_at desc limit 1;
  else
    -- The answer goes to whoever wrote the reply (a colleague, another address), checked like the first address.
    select id, provider_message_id, from_email into v_seen, v_reply_to, v_to from public.outreach_inbox
    where person_id = p_person and event = 'reply' and status = 'done' and kind = 'reply'
    order by received_at desc limit 1;
    if v_reply_to is null or v_to is null then
      raise exception 'They have not written back.' using errcode = '22023';
    end if;
    -- The answer goes to the reply the founder read: a newer one (maybe from someone else) means read it first, and so
    -- does one still being read or that could not be read.
    if p_seen_reply is distinct from v_seen then
      raise exception 'They wrote again. Refresh to read it before you answer.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.outreach_inbox where person_id = p_person and event = 'reply' and status = 'pending') then
      raise exception 'Ferreto is still reading a reply from them. Try again in a few minutes.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.outreach_inbox i where i.person_id = p_person and i.event = 'reply' and i.status = 'failed'
      and i.created_at > (select created_at from public.outreach_inbox where id = v_seen)) then
      raise exception 'They wrote again, but Ferreto could not read it. Open the thread in Gmail.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.outreach_blocks where user_id = v_user
      and value in (v_to, split_part(v_to, '@', 2))) then
      raise exception 'You blocked this address.' using errcode = '22023';
    end if;
    if exists (select 1 from public.email_invalid_addresses where email = v_to) then
      raise exception 'That address does not exist: mail to it comes back.' using errcode = '22023';
    end if;
  end if;

  select * into v_msg from public.outreach_messages
  where person_id = p_person and kind = p_kind and status = 'sending' and step is not distinct from v_step;
  if found then
    if public.outreach_send_unanswered(v_msg.status, v_msg.created_at) then
      raise exception 'Gmail never confirmed your last email to them. Look in your Sent folder, then say if it is there.'
        using errcode = 'P0001';
    end if;
    if v_msg.zernio_account_id = v_box.zernio_account_id and v_msg.to_email = v_to
      and v_msg.reply_to is not distinct from v_reply_to then
      return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
        'body', v_msg.body, 'replyTo', v_msg.reply_to, 'thread', v_first.thread_id, 'from', v_box.address,
        'kind', v_msg.kind);
    end if;
    if v_msg.created_at > now() - interval '10 minutes' then
      raise exception 'An earlier email to them is still going out. Try again in a few minutes.' using errcode = 'P0001';
    end if;
    update public.outreach_messages set status = 'unknown', error = 'no answer, replaced' where id = v_msg.id;
  end if;

  if public.outreach_sent_today(v_user) >= public.outreach_send_cap(v_user) then
    raise exception 'That is today''s % emails. The rest wait for tomorrow.', public.outreach_send_cap(v_user)
      using errcode = 'P0001';
  end if;
  select signature into v_sig from public.outreach_settings where user_id = v_user;
  insert into public.outreach_messages (user_id, person_id, kind, step, reply_to, zernio_account_id, to_email, subject, body,
    thread_id)
  values (v_user, p_person, p_kind, v_step, v_reply_to, v_box.zernio_account_id, v_to, v_first.subject,
    btrim(p_body) || coalesce(E'\n\n' || v_sig, '')
      || case when p_kind = 'follow_up'
        then E'\n\n' || 'If this isn''t relevant, just reply "no" and I won''t write again.' else '' end,
    v_first.thread_id)
  returning * into v_msg;
  return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
    'body', v_msg.body, 'replyTo', v_msg.reply_to, 'thread', v_first.thread_id, 'from', v_box.address, 'kind', v_msg.kind);
end;
$$;
revoke all on function public.outreach_reply_begin(uuid, text, text, uuid) from public, anon;
grant execute on function public.outreach_reply_begin(uuid, text, text, uuid) to authenticated;

-- The founder looked in their Sent folder. There: the email counts as sent on the day it was tried. Not there: it
-- failed, and Send makes a new one. A first email confirmed this way has no thread at Zernio, so no follow-up is
-- offered and replies to it are read in Gmail.
create or replace function public.outreach_send_settle(p_person uuid, p_went_out boolean)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_msg public.outreach_messages;
begin
  if p_went_out is null then
    raise exception 'Say if the email is in your Sent folder.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':outreach_send', 1713));
  select * into v_msg from public.outreach_messages m
  where m.person_id = p_person and m.user_id = v_user and public.outreach_send_unanswered(m.status, m.created_at)
  order by m.created_at limit 1 for update;
  if not found then
    raise exception 'There is no email to them to confirm. Refresh the page.' using errcode = 'P0002';
  end if;
  if not p_went_out then
    update public.outreach_messages set status = 'failed', error = 'not in the Sent folder' where id = v_msg.id;
    return;
  end if;
  perform public.outreach_send_done(v_msg.id, null, null);
  update public.outreach_messages set sent_at = created_at where id = v_msg.id;
  if v_msg.kind = 'first' then
    update public.outreach_people set next_followup_at = null where id = p_person;
  end if;
end;
$$;
revoke all on function public.outreach_send_settle(uuid, boolean) from public, anon;
grant execute on function public.outreach_send_settle(uuid, boolean) to authenticated;

-- Rebuilt from 20270222050000 (its newest definition); new: someone whose address is already on the list for another
-- website is dropped, so no email is written for them.
create or replace function public.outreach_person_save(p_task uuid, p_person jsonb)
returns uuid language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_task public.tasks;
  v_id uuid;
  v_same text;
  v_zone uuid := nullif(p_person->>'zone_id', '')::uuid;
begin
  select * into v_task from public.tasks where id = p_task and kind = 'outreach_radar' and status = 'running';
  if not found then
    raise exception 'That radar run is no longer running.' using errcode = 'P0002';
  end if;
  if v_zone is not null and not exists (select 1 from public.outreach_zones where id = v_zone and user_id = v_task.user_id) then
    v_zone := null;
  end if;
  if p_person->>'state' in ('waiting', 'unchecked') then
    select o.site into v_same from public.outreach_people o
    where o.user_id = v_task.user_id and o.email = lower(p_person->>'email') and o.site <> lower(p_person->>'site')
      and o.state in ('waiting', 'unchecked', 'sent', 'replied', 'declined', 'bounced', 'done')
    order by o.created_at limit 1;
    if v_same is not null then
      p_person := p_person || jsonb_build_object('state', 'dropped', 'email', null, 'email_label', null, 'verify', null,
        'backups', '[]'::jsonb, 'drop_reason', left('same address as ' || v_same, 120));
    end if;
  end if;
  insert into public.outreach_people as p (user_id, zone_id, task_id, source, site, name, source_url, signal, person_name,
    email, email_label, email_source, verify, backups, checked_at, state, drop_reason)
  values (v_task.user_id, v_zone, p_task, p_person->>'source', lower(p_person->>'site'), coalesce(p_person->>'name', ''),
    p_person->>'source_url', coalesce(p_person->>'signal', ''), p_person->>'person_name',
    lower(p_person->>'email'), p_person->>'email_label', coalesce(p_person->>'email_source', ''), nullif(p_person->'verify', 'null'::jsonb),
    coalesce(nullif(p_person->'backups', 'null'::jsonb), '[]'::jsonb), (p_person->>'checked_at')::timestamptz, p_person->>'state',
    p_person->>'drop_reason')
  on conflict (user_id, site) do update set zone_id = coalesce(excluded.zone_id, p.zone_id), task_id = excluded.task_id,
    name = excluded.name, source_url = excluded.source_url, signal = excluded.signal, person_name = excluded.person_name,
    email = excluded.email, email_label = excluded.email_label, email_source = excluded.email_source,
    verify = excluded.verify, backups = excluded.backups, checked_at = excluded.checked_at, state = excluded.state,
    drop_reason = excluded.drop_reason, updated_at = now()
  where p.state not in ('sent', 'skipped', 'not_fit', 'replied', 'declined', 'bounced', 'done')
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.outreach_people where user_id = v_task.user_id and site = lower(p_person->>'site');
  end if;
  update public.outreach_settings
  set status_detail = status_detail || jsonb_build_object('found',
    (select count(*) from public.outreach_people where task_id = p_task and state in ('waiting', 'unchecked'))),
    updated_at = now()
  where user_id = v_task.user_id;
  return v_id;
end;
$$;
revoke all on function public.outreach_person_save(uuid, jsonb) from public, anon, authenticated;

-- Rebuilt from 20270222050000 (its newest definition); new: an "unsubscribe" to a send Zernio never answered counts.
create or replace function public.outreach_unsubscribe_note(p_account text, p_message text, p_from text)
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid;
  v_from text := lower(btrim(coalesce(p_from, '')));
  v_person uuid;
  v_id uuid;
begin
  select user_id into v_user from public.outreach_mailboxes where zernio_account_id = p_account;
  if v_user is null or v_from = '' or coalesce(p_message, '') = '' then
    return false;
  end if;
  select person_id into v_person from public.outreach_messages
  where user_id = v_user and to_email = v_from and status in ('sending', 'sent', 'unknown')
  order by created_at desc limit 1;
  if v_person is null then
    return false;
  end if;
  insert into public.outreach_inbox (user_id, person_id, event, zernio_account_id, provider_message_id, status, kind,
    from_email, subject, received_at, processed_at)
  values (v_user, v_person, 'unsubscribe', p_account, left(p_message, 200), 'done', 'no', v_from, 'unsubscribe', now(), now())
  on conflict on constraint outreach_inbox_once do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  perform public.outreach_block_add(v_user, v_from);
  update public.outreach_people set state = 'declined', closed_at = now(), next_followup_at = null, updated_at = now()
  where id = v_person and state in ('sent', 'replied', 'done');
  return true;
end;
$$;
revoke all on function public.outreach_unsubscribe_note(text, text, text) from public, anon, authenticated;
grant execute on function public.outreach_unsubscribe_note(text, text, text) to service_role;

commit;
