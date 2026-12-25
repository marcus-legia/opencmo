-- 20270224010000: six places the Email agent lost customers (owner, 2026-12-25; opencmo-internal
-- docs/cmo/2026-12-25-plan-giu-khach-agent-email.md).
--   1. The radar starts when the plan does, not when the founder opens the Email page; one free look at three people
--      before the paywall.
--   2. Ferreto says when someone's website shows they are not a fit, and sets them aside (never deleted).
--   3. Each person comes with what they do and why them, from their own website.
--   4. No cold email leaves without the founder's signature and postal address (CAN-SPAM, B2B too).
--   5. A real reply is told to the founder at once, and is counted for the Feed and the morning email.
--   6. "Not now" with a date the person comes back on, and "Won".

begin;

alter table public.outreach_settings
  add column postal_address text check (postal_address is null or char_length(postal_address) between 10 and 300),
  add column reply_alerts boolean not null default true,
  -- When the free look before the paywall finished: one per account, ever.
  add column preview_at timestamptz;

alter table public.outreach_people
  add column about text check (about is null or char_length(about) between 1 and 200),
  add column why text check (why is null or char_length(why) between 1 and 200),
  -- Ferreto's one check of their website; null: not checked, or the website could not be read.
  add column fit text check (fit in ('yes', 'no')),
  add column fit_reason text check (fit_reason is null or char_length(fit_reason) between 1 and 200),
  add column return_at timestamptz,
  add column won_at timestamptz;
alter table public.outreach_people drop constraint outreach_people_state_check;
alter table public.outreach_people add constraint outreach_people_state_check check (state in
  ('unchecked', 'waiting', 'set_aside', 'dropped', 'sent', 'skipped', 'not_fit', 'replied', 'not_now', 'won', 'declined',
   'bounced', 'done'));
alter table public.outreach_people add constraint outreach_people_not_now_has_date
  check ((state = 'not_now') = (return_at is not null));

alter table public.outreach_inbox add column alerted_at timestamptz;
create index outreach_inbox_alert_idx on public.outreach_inbox (received_at)
  where event = 'reply' and kind = 'reply' and alerted_at is null;

-- What a founder without a plan may read ---------------------------------------------------------------------------

-- The free look saves real people and addresses, and row security lets a founder read their own rows directly. Without
-- a plan they read none; the paywall gets its one email from `outreach_preview`.
create or replace function public.outreach_open() returns boolean
  language sql stable security definer set search_path to 'public'
as $$ select public.cmo_paid(auth.uid()) $$;
revoke all on function public.outreach_open() from public, anon;
grant execute on function public.outreach_open() to authenticated, service_role;

drop policy "read own outreach people" on public.outreach_people;
create policy "read own outreach people" on public.outreach_people for select to authenticated
  using (user_id = (select auth.uid()) and (select public.outreach_open()));

-- 4. Signature and postal address ------------------------------------------------------------------------------------

create or replace function public.outreach_sender_missing(p_signature text, p_address text) returns text
  language sql immutable set search_path to 'public'
as $$
  select 'Add your ' || case when p_signature is null and p_address is null then 'signature and postal address'
    when p_signature is null then 'signature' else 'postal address' end
    || ' in Settings first. Every first email and follow-up needs both.'
$$;
revoke all on function public.outreach_sender_missing(text, text) from public, anon, authenticated;

create or replace function public.outreach_address_set(p_address text) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_address text := nullif(btrim(regexp_replace(coalesce(p_address, ''), '\s+', ' ', 'g')), '');
begin
  if v_address is not null and (char_length(v_address) not between 10 and 300 or v_address !~ '[[:alpha:]]') then
    raise exception 'Write the full postal address: street or PO box, city and country.' using errcode = '22023';
  end if;
  insert into public.outreach_settings as s (user_id, postal_address) values (v_user, v_address)
  on conflict (user_id) do update set postal_address = excluded.postal_address, updated_at = now();
end;
$$;
revoke all on function public.outreach_address_set(text) from public, anon;
grant execute on function public.outreach_address_set(text) to authenticated;

-- Rebuilt from 20270223080000; new: the signature and address are required, and the address goes under the signature.
create or replace function public.outreach_send_begin(p_person uuid, p_subject text, p_body text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_person public.outreach_people;
  v_box public.outreach_mailboxes;
  v_msg public.outreach_messages;
  v_set public.outreach_settings;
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

  select * into v_set from public.outreach_settings where user_id = v_user;
  if v_set.signature is null or v_set.postal_address is null then
    raise exception '%', public.outreach_sender_missing(v_set.signature, v_set.postal_address) using errcode = 'P0001';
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
  insert into public.outreach_messages (user_id, person_id, zernio_account_id, to_email, subject, body)
  values (v_user, p_person, v_box.zernio_account_id, v_person.email, btrim(p_subject),
    btrim(p_body) || E'\n\n' || v_set.signature || E'\n' || v_set.postal_address || E'\n\n' || 'If this isn''t relevant, just reply "no" and I won''t write again.')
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

-- Rebuilt from 20270223080000; new: a follow-up needs both too, and someone who said "not now" can be written to again.
create or replace function public.outreach_reply_begin(p_person uuid, p_kind text, p_body text, p_seen_reply uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
  v_set public.outreach_settings;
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
  if p_kind = 'answer' and v_person.state not in ('replied', 'not_now') then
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

  select * into v_set from public.outreach_settings where user_id = v_user;
  -- An answer inside a conversation they joined goes without the address; a follow-up is still a cold email.
  if p_kind = 'follow_up' and (v_set.signature is null or v_set.postal_address is null) then
    raise exception '%', public.outreach_sender_missing(v_set.signature, v_set.postal_address) using errcode = 'P0001';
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
  insert into public.outreach_messages (user_id, person_id, kind, step, reply_to, zernio_account_id, to_email, subject, body,
    thread_id)
  values (v_user, p_person, p_kind, v_step, v_reply_to, v_box.zernio_account_id, v_to, v_first.subject,
    btrim(p_body) || coalesce(E'\n\n' || v_set.signature, '')
      || case when p_kind = 'follow_up'
        then E'\n' || v_set.postal_address || E'\n\n' || 'If this isn''t relevant, just reply "no" and I won''t write again.' else '' end,
    v_first.thread_id)
  returning * into v_msg;
  return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
    'body', v_msg.body, 'replyTo', v_msg.reply_to, 'thread', v_first.thread_id, 'from', v_box.address, 'kind', v_msg.kind);
end;
$$;

-- 2 and 3. The fit check, and who they are ---------------------------------------------------------------------------

drop function public.outreach_draft_save(uuid, uuid, text, text);
create or replace function public.outreach_draft_save(p_user uuid, p_person uuid, p_subject text, p_body text,
  p_about text default null, p_why text default null, p_fit text default null, p_fit_reason text default null)
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  if char_length(coalesce(btrim(p_subject), '')) not between 1 and 150
     or char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'A draft needs a subject and a body.' using errcode = '22023';
  end if;
  if p_fit is not null and p_fit not in ('yes', 'no') then
    raise exception 'A fit is yes or no.' using errcode = '22023';
  end if;
  -- The fit is decided once: a person the founder put back, or asked a new email for, is never set aside again.
  update public.outreach_people
  set draft_subject = btrim(p_subject), draft_body = btrim(p_body), draft_at = now(), updated_at = now(),
    about = coalesce(nullif(left(btrim(p_about), 200), ''), about),
    why = coalesce(nullif(left(btrim(p_why), 200), ''), why),
    state = case when fit is null and p_fit = 'no' then 'set_aside' else state end,
    fit_reason = case when fit is null and p_fit = 'no' then nullif(left(btrim(p_fit_reason), 200), '') else fit_reason end,
    fit = coalesce(fit, p_fit)
  where id = p_person and user_id = p_user and state in ('waiting', 'unchecked') and draft_edited_at is null;
  return found;
end;
$$;
revoke all on function public.outreach_draft_save(uuid, uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.outreach_draft_save(uuid, uuid, text, text, text, text, text, text) to service_role;

-- Rebuilt from 20270222020000; new: someone set aside can be put back, skipped or confirmed as not a fit.
create or replace function public.outreach_person_decide(p_person uuid, p_choice text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.outreach_people;
begin
  if p_choice is null or p_choice not in ('skip', 'not_fit', 'back') then
    raise exception 'Choose skip, not a fit or back.' using errcode = '22023';
  end if;
  if p_reason is not null and (p_choice <> 'not_fit' or p_reason not in ('wrong_kind', 'too_big', 'wrong_place', 'other')) then
    raise exception 'That reason is not one of the choices.' using errcode = '22023';
  end if;
  select * into v_row from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if p_choice = 'back' then
    if v_row.state not in ('skipped', 'not_fit', 'set_aside') then
      raise exception 'That person is already on your list.' using errcode = '22023';
    end if;
    -- Back where the radar left them: checked by the mail server or not yet.
    update public.outreach_people
    set state = case when checked_at is null then 'unchecked' else 'waiting' end, not_fit_reason = null,
      -- The founder overrules Ferreto's check: it is not asked again for this person.
      fit = 'yes', fit_reason = null, decided_at = null, updated_at = now()
    where id = p_person;
  else
    if v_row.state not in ('waiting', 'unchecked', 'set_aside') then
      raise exception 'Only people waiting for you can be skipped or marked not a fit.' using errcode = '22023';
    end if;
    update public.outreach_people
    set state = case when p_choice = 'skip' then 'skipped' else 'not_fit' end,
      not_fit_reason = case when p_choice = 'not_fit' then p_reason end, decided_at = now(), updated_at = now()
    where id = p_person;
  end if;
end;
$$;

-- Rebuilt from 20270222030000; new: a plan is needed (the free look writes each email once).
create or replace function public.outreach_draft_redo(p_person uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if not public.cmo_paid(v_user) then
    raise exception 'Pick a plan to have emails written.' using errcode = 'P0001';
  end if;
  update public.outreach_people
  set draft_subject = null, draft_body = null, draft_at = null, draft_edited_at = null,
    -- Asked for by the founder: the new email never sets the person aside.
    fit = coalesce(fit, 'yes'), updated_at = now()
  where id = p_person and user_id = v_user and state in ('waiting', 'unchecked');
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  perform public.cmo_enqueue(v_user, 'outreach_draft', jsonb_build_object('person', p_person));
end;
$$;

-- 6. Not now, and Won ------------------------------------------------------------------------------------------------

/* They said later: they come back on the day the founder picks, at eight in the founder's morning. */
create or replace function public.outreach_person_later(p_person uuid, p_on date) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_local timestamp := public.outreach_local_now(v_user);
  v_row public.outreach_people;
begin
  if p_on is null or p_on <= v_local::date or p_on > v_local::date + 730 then
    raise exception 'Pick a day from tomorrow to two years from now.' using errcode = '22023';
  end if;
  select * into v_row from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if v_row.state not in ('replied', 'not_now') then
    raise exception 'Only someone who wrote back can be kept for later.' using errcode = '22023';
  end if;
  -- `v_local - now() at UTC` is the founder's offset, so an unknown time zone counts as UTC here too.
  update public.outreach_people set state = 'not_now', updated_at = now(),
    return_at = ((p_on + time '08:00') - (v_local - (now() at time zone 'UTC'))) at time zone 'UTC'
  where id = p_person;
end;
$$;
revoke all on function public.outreach_person_later(uuid, date) from public, anon;
grant execute on function public.outreach_person_later(uuid, date) to authenticated;

create or replace function public.outreach_person_won(p_person uuid) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  update public.outreach_people set state = 'won', won_at = now(), closed_at = now(), next_followup_at = null,
    return_at = null, updated_at = now()
  where id = p_person and user_id = v_user and state in ('sent', 'replied', 'not_now', 'done');
  if not found then
    raise exception 'That person is not in a conversation with you.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.outreach_person_won(uuid) from public, anon;
grant execute on function public.outreach_person_won(uuid) to authenticated;

/* Undo for Won, Done and Not now. No follow-up is planned again: the founder writes when they want to. */
create or replace function public.outreach_person_reopen(p_person uuid) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  update public.outreach_people set state = case when replied_at is null then 'sent' else 'replied' end, won_at = null,
    closed_at = null, return_at = null, next_followup_at = null, updated_at = now()
  where id = p_person and user_id = v_user and state in ('won', 'done', 'not_now');
  if not found then
    raise exception 'That conversation is already open.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.outreach_person_reopen(uuid) from public, anon;
grant execute on function public.outreach_person_reopen(uuid) to authenticated;

-- Rebuilt from 20270222050000: the new states close, open and are kept like the old ones.
create or replace function public.outreach_person_close(p_person uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.outreach_people;
begin
  select * into v_row from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if v_row.state not in ('sent', 'replied', 'not_now') then
    raise exception 'That conversation is already closed.' using errcode = '22023';
  end if;
  update public.outreach_people set state = 'done', closed_at = now(), next_followup_at = null, return_at = null, updated_at = now()
  where id = p_person;
end;
$$;

create or replace function public.outreach_inbox_apply(p_id uuid, p_from text, p_subject text, p_body text, p_kind text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.outreach_inbox;
  v_box text;
  v_person public.outreach_people;
  v_from text := lower(btrim(coalesce(p_from, '')));
begin
  if p_kind not in ('reply', 'no', 'auto') then
    raise exception 'Unknown kind of reply.' using errcode = '22023';
  end if;
  select * into v_row from public.outreach_inbox where id = p_id and status = 'pending' and event = 'reply' for update;
  if not found then
    return null;
  end if;
  select address into v_box from public.outreach_mailboxes where zernio_account_id = v_row.zernio_account_id;
  if v_from = '' or v_from = v_box or v_from ~ '^(mailer-daemon|postmaster)@' then
    update public.outreach_inbox set status = 'ignored', from_email = left(v_from, 254), processed_at = now() where id = p_id;
    return 'ignored';
  end if;
  update public.outreach_inbox set status = 'done', kind = p_kind, from_email = left(v_from, 254),
    subject = left(p_subject, 300), body = left(p_body, 20000), received_at = now(), processed_at = now()
  where id = p_id;
  select * into v_person from public.outreach_people where id = v_row.person_id for update;
  if not found or p_kind = 'auto' then
    return p_kind;
  end if;
  if p_kind = 'no' then
    perform public.outreach_block_add(v_row.user_id, v_person.email);
    perform public.outreach_block_add(v_row.user_id, v_from);
    update public.outreach_people set state = 'declined', closed_at = now(), next_followup_at = null, return_at = null, updated_at = now()
    where id = v_person.id and state in ('sent', 'replied', 'done', 'not_now', 'won');
  else
    -- A thread closed for silence opens again when they write.
    update public.outreach_people set state = 'replied', replied_at = now(), next_followup_at = null, closed_at = null, return_at = null,
      updated_at = now()
    where id = v_person.id and state in ('sent', 'replied', 'done', 'not_now', 'won');
  end if;
  return p_kind;
end;
$$;

create or replace function public.outreach_unsubscribe_note(p_account text, p_message text, p_from text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
  update public.outreach_people set state = 'declined', closed_at = now(), next_followup_at = null, return_at = null, updated_at = now()
  where id = v_person and state in ('sent', 'replied', 'done', 'not_now', 'won');
  return true;
end;
$$;

create or replace function public.outreach_person_save(p_task uuid, p_person jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
      and o.state in ('waiting', 'unchecked', 'set_aside', 'sent', 'replied', 'not_now', 'won', 'declined', 'bounced', 'done')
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
  where p.state not in ('sent', 'skipped', 'not_fit', 'set_aside', 'replied', 'not_now', 'won', 'declined', 'bounced', 'done')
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

create or replace function public.outreach_send_done(p_message uuid, p_provider text, p_thread text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_msg public.outreach_messages;
begin
  update public.outreach_messages set status = 'sent', sent_at = now(), provider_message_id = left(p_provider, 200),
    thread_id = coalesce(left(p_thread, 200), thread_id), error = null
  where id = p_message and status in ('sending', 'unknown') returning * into v_msg;
  if not found then
    return;
  end if;
  if v_msg.kind = 'first' then
    update public.outreach_people set state = 'sent', decided_at = now(), followups = 0,
      next_followup_at = now() + interval '3 days', updated_at = now()
    where id = v_msg.person_id;
  elsif v_msg.kind = 'follow_up' then
    update public.outreach_people set followups = greatest(followups, v_msg.step),
      next_followup_at = now() + case when v_msg.step = 1 then interval '4 days' else interval '7 days' end,
      updated_at = now()
    where id = v_msg.person_id and state = 'sent';
  else
    -- Written to again: the date they were to come back on is done with.
    update public.outreach_people set state = 'replied', return_at = null, closed_at = null, updated_at = now()
    where id = v_msg.person_id and state = 'not_now';
  end if;
end;
$$;

-- Rebuilt from 20270222060000; new: how many were won.
create or replace function public.outreach_numbers(p_days integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_since timestamptz;
  v_zones jsonb;
  v_total jsonb;
begin
  if p_days is null or p_days not in (0, 30) then
    raise exception 'Numbers cover the last 30 days or all time.' using errcode = '22023';
  end if;
  v_since := case when p_days = 0 then '-infinity'::timestamptz else now() - make_interval(days => p_days) end;

  with r as (select * from public.outreach_zone_results(v_user, v_since)),
  w as (select * from public.outreach_zone_weights(v_user)),
  rows as (
    select z.id, z.who, z.enabled, z.position, coalesce(w.weight, 2) as weight, r.*
    from public.outreach_zones z
    left join r on r.zone_id = z.id
    left join w on w.zone_id = z.id
    where z.user_id = v_user
    union all
    select null, null, false, 32000::smallint, null, r.* from r
    where r.zone_id is null and (r.sent > 0 or r.found > 0 or r.not_fit > 0)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'who', x.who, 'enabled', x.enabled, 'weight', x.weight,
      'found', coalesce(x.found, 0), 'sent', coalesce(x.sent, 0), 'replied', coalesce(x.replied, 0),
      'saidNo', coalesce(x.said_no, 0), 'bounced', coalesce(x.bounced, 0), 'notFit', coalesce(x.not_fit, 0))
      order by x.position), '[]'::jsonb)
  into v_zones from rows x;

  select jsonb_build_object(
      'found', coalesce(sum(t.found), 0), 'sent', coalesce(sum(t.sent), 0), 'replied', coalesce(sum(t.replied), 0),
      'saidNo', coalesce(sum(t.said_no), 0), 'bounced', coalesce(sum(t.bounced), 0), 'notFit', coalesce(sum(t.not_fit), 0),
      'reasons', jsonb_build_object('wrong_kind', coalesce(sum(t.wrong_kind), 0), 'too_big', coalesce(sum(t.too_big), 0),
        'wrong_place', coalesce(sum(t.wrong_place), 0), 'other', coalesce(sum(t.other), 0)),
      'sure', jsonb_build_object('sent', coalesce(sum(t.sure_sent), 0), 'bounced', coalesce(sum(t.sure_bounced), 0)),
      'unclear', jsonb_build_object('sent', coalesce(sum(t.unclear_sent), 0), 'bounced', coalesce(sum(t.unclear_bounced), 0)))
  into v_total from public.outreach_zone_results(v_user, v_since) t;

  -- Won counts the day the founder said so, whenever the first email went out.
  v_total := v_total || jsonb_build_object('won', (select count(*) from public.outreach_people
    where user_id = v_user and won_at >= v_since));
  return jsonb_build_object('days', p_days, 'zones', v_zones, 'total', v_total);
end;
$$;

-- 5. Replies reach the founder ---------------------------------------------------------------------------------------

create or replace function public.outreach_reply_alerts_set(p_on boolean) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  if p_on is null then
    raise exception 'Turn the emails on or off.' using errcode = '22023';
  end if;
  insert into public.outreach_settings as s (user_id, reply_alerts) values (v_user, p_on)
  on conflict (user_id) do update set reply_alerts = excluded.reply_alerts, updated_at = now();
end;
$$;
revoke all on function public.outreach_reply_alerts_set(boolean) from public, anon;
grant execute on function public.outreach_reply_alerts_set(boolean) to authenticated;

/* Real replies nobody was told about yet, taken once each. A failed send gives its row back (`_release`) for the hourly
   schedule, for a day; after that the morning email has said it. */
create or replace function public.outreach_reply_alerts_claim(p_limit integer default 20)
returns table (inbox_id uuid, user_id uuid, email text, name text, person_name text, from_email text, body text,
  wants_email boolean, wants_push boolean)
language sql volatile security definer set search_path to 'public'
as $$
  with due as (
    select i.id from public.outreach_inbox i
    join public.outreach_people p on p.id = i.person_id and p.state = 'replied'
    where i.event = 'reply' and i.kind = 'reply' and i.status = 'done' and i.alerted_at is null
      and i.received_at > now() - interval '1 day' and public.cmo_paid(i.user_id)
    order by i.received_at limit greatest(1, least(coalesce(p_limit, 20), 200))
    for update of i skip locked
  ), taken as (
    update public.outreach_inbox i set alerted_at = now() from due where i.id = due.id returning i.*
  )
  select t.id, t.user_id, f.email, coalesce(nullif(p.name, ''), p.site), p.person_name, t.from_email, t.body,
    coalesce(s.reply_alerts, true) and coalesce(n.email_digest, true), coalesce(n.push, true)
  from taken t
  join public.outreach_people p on p.id = t.person_id
  join public.profiles f on f.id = t.user_id
  left join public.outreach_settings s on s.user_id = t.user_id
  left join public.notify_settings n on n.user_id = t.user_id
$$;
revoke all on function public.outreach_reply_alerts_claim(integer) from public, anon, authenticated;
grant execute on function public.outreach_reply_alerts_claim(integer) to service_role;

create or replace function public.outreach_reply_alert_release(p_id uuid) returns void
  language sql volatile security definer set search_path to 'public'
as $$ update public.outreach_inbox set alerted_at = null where id = p_id $$;
revoke all on function public.outreach_reply_alert_release(uuid) from public, anon, authenticated;
grant execute on function public.outreach_reply_alert_release(uuid) to service_role;

/* What waits on the founder in the Email agent: people to answer (a reply newer than their last answer), people whose
   day has come, follow-ups due, and emails ready to send (`fresh`: written since `p_since`). One place, so the Feed, the
   morning email and the Replies tab count alike. */
create or replace function public.outreach_todo_for(p_user uuid, p_since timestamptz default null) returns jsonb
  language sql stable security definer set search_path to 'public'
as $$
  with talk as (
    select p.id, coalesce(nullif(p.name, ''), p.site) as name, p.person_name, p.state, p.return_at, r.id as reply_id,
      r.received_at, r.body
    from public.outreach_people p
    left join lateral (select i.id, i.received_at, i.body from public.outreach_inbox i
      where i.person_id = p.id and i.event = 'reply' and i.status = 'done' and i.kind = 'reply'
      order by i.received_at desc limit 1) r on true
    where p.user_id = p_user and (
      (p.state = 'replied' and r.received_at > coalesce((select max(m.created_at) from public.outreach_messages m
        where m.person_id = p.id and m.kind = 'answer' and m.status in ('sending', 'sent', 'unknown')), '-infinity'))
      or (p.state = 'not_now' and p.return_at <= now()))
  ), ready as (
    select p.draft_at from public.outreach_people p
    where p.user_id = p_user and p.state = 'waiting' and p.draft_at is not null
  )
  select jsonb_build_object(
    'replies', (select count(*) from talk where state = 'replied'),
    'back', (select count(*) from talk where state = 'not_now'),
    'followUps', public.outreach_followups_due(p_user),
    'ready', (select count(*) from ready),
    'fresh', (select count(*) from ready where draft_at > coalesce(p_since, '-infinity')),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'person', x.person_name,
        'kind', case when x.state = 'replied' then 'reply' else 'back' end, 'replyId', x.reply_id,
        'text', left(coalesce(x.body, ''), 300), 'at', coalesce(x.return_at, x.received_at)) order by x.state desc, x.received_at desc)
      from (select * from talk order by state desc, received_at desc limit 5) x), '[]'::jsonb))
$$;
revoke all on function public.outreach_todo_for(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.outreach_todo_for(uuid, timestamptz) to service_role;

create or replace function public.outreach_todo() returns jsonb
  language plpgsql stable security definer set search_path to 'public'
as $$
begin
  return public.outreach_todo_for(public.require_user(), null);
end;
$$;
revoke all on function public.outreach_todo() from public, anon;
grant execute on function public.outreach_todo() to authenticated;

-- 1. The radar starts on its own, and one free look -------------------------------------------------------------------

/* The task of an account's free look, while it runs or after it finished. */
create or replace function public.outreach_preview_task(p_user uuid) returns uuid
  language sql stable security definer set search_path to 'public'
as $$
  select id from public.tasks where user_id = p_user and kind = 'outreach_radar' and payload->>'preview' = 'true'
  order by created_at desc limit 1
$$;
revoke all on function public.outreach_preview_task(uuid) from public, anon, authenticated;
grant execute on function public.outreach_preview_task(uuid) to service_role;

/* Three people for a founder without a plan, once per account: what the paywall shows. A look that failed (no key on
   this server, a source down) does not count. It holds no credits, and leaves today's real search to the plan. */
create or replace function public.outreach_radar_preview(p_user uuid) returns uuid
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_settings public.outreach_settings;
  v_task uuid;
begin
  select * into v_settings from public.outreach_settings where user_id = p_user for update;
  if not found or not v_settings.enabled or v_settings.preview_at is not null or v_settings.last_run_on is not null
    or public.cmo_paid(p_user) or public.cmo_paused(p_user)
    or not exists (select 1 from public.outreach_zones where user_id = p_user and enabled)
    or exists (select 1 from public.tasks where user_id = p_user and kind = 'outreach_radar' and status in ('queued', 'running'))
  then
    return null;
  end if;
  insert into public.tasks (user_id, kind, payload, status, request_id)
  values (p_user, 'outreach_radar', jsonb_build_object('need', 3, 'held', 0, 'preview', true), 'queued', gen_random_uuid())
  returning id into v_task;
  update public.outreach_settings set status = 'running', status_detail = jsonb_build_object('need', 3, 'found', 0),
    updated_at = now()
  where user_id = p_user;
  return v_task;
end;
$$;
revoke all on function public.outreach_radar_preview(uuid) from public, anon, authenticated;
grant execute on function public.outreach_radar_preview(uuid) to service_role;

create or replace function public.outreach_radar_finish(p_task uuid, p_status text, p_detail jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_task public.tasks;
  v_found int;
begin
  if p_status not in ('enough', 'short') then
    raise exception 'A radar run ends enough or short.' using errcode = '22023';
  end if;
  select * into v_task from public.tasks where id = p_task and kind = 'outreach_radar';
  if not found then
    raise exception 'That radar run is no longer running.' using errcode = 'P0002';
  end if;
  select count(*) into v_found from public.outreach_people where task_id = p_task and email is not null
    and state in ('waiting', 'unchecked');
  -- The free look before the paywall held nothing.
  if coalesce(v_task.payload->>'preview', '') <> 'true' then
    perform public.credit_settle(v_task.user_id, 'outreach_radar', p_task, v_found * public.outreach_radar_price(),
      'Outreach radar');
  end if;
  update public.outreach_settings
  set status = p_status, updated_at = now(),
    preview_at = case when v_task.payload->>'preview' = 'true' then now() else preview_at end,
    status_detail = coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('found', v_found)
  where user_id = v_task.user_id and status <> 'off';
  perform public.outreach_drafts_start(v_task.user_id, '{}'::jsonb);
end;
$$;

create or replace function public.outreach_drafts_start(p_user uuid, p_input jsonb DEFAULT '{}'::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not exists (select 1 from public.outreach_people where user_id = p_user and draft_at is null
      and state in ('waiting', 'unchecked')) then
    return false;
  end if;
  if public.cmo_paused(p_user) then
    return false;
  end if;
  -- Without a plan, only the people of the free look are written to (on the paywall; nothing can be sent).
  if not public.cmo_paid(p_user) and not exists (select 1 from public.outreach_people p
      where p.user_id = p_user and p.draft_at is null and p.state in ('waiting', 'unchecked')
        and p.task_id = public.outreach_preview_task(p_user)) then
    return false;
  end if;
  perform public.cmo_enqueue(p_user, 'outreach_draft', coalesce(p_input, '{}'::jsonb));
  return true;
exception when sqlstate 'P0001' then
  return false;
end;
$$;

create or replace function public.outreach_radar_enqueue_due(p_limit integer DEFAULT 50) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  v_started int := 0;
begin
  for v_user in
    select s.user_id from public.outreach_settings s
    where s.enabled and (s.last_run_on is null or s.last_run_on < (now() at time zone 'UTC')::date + 1)
      -- Only founders who can run today: the limit is never spent on accounts `outreach_radar_start` refuses.
      and public.cmo_paid(s.user_id) and not public.cmo_paused(s.user_id)
      and exists (select 1 from public.outreach_zones z where z.user_id = s.user_id and z.enabled)
    order by s.last_run_on nulls first, s.user_id
    limit greatest(1, least(coalesce(p_limit, 50), 500)) * 4
  loop
    exit when v_started >= least(coalesce(p_limit, 50), 500);
    -- A founder's first search does not wait for their morning.
    if public.outreach_radar_start(v_user,
      (select last_run_on is null from public.outreach_settings where user_id = v_user)) is not null then
      v_started := v_started + 1;
    end if;
  end loop;
  return v_started;
end;
$$;

/* What the paywall shows of the free look: one person and their email in full, a line about each of the others. Never an
   address: those open with the plan. */
create or replace function public.outreach_preview() returns jsonb
  language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_task uuid := public.outreach_preview_task(v_user);
  v_running boolean;
  v_rows jsonb;
begin
  -- Work older than 30 minutes is not coming while they look at the page.
  v_running := exists (select 1 from public.tasks where id = v_task and status in ('queued', 'running')
      and created_at > now() - interval '30 minutes')
    or exists (select 1 from public.cmo_runs where user_id = v_user and kind in ('outreach_zones', 'outreach_draft')
      and status in ('queued', 'running') and created_at > now() - interval '30 minutes');
  select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(nullif(p.name, ''), p.site), 'about', p.about, 'why', p.why,
      'subject', p.draft_subject, 'body', p.draft_body) order by (p.why is null), p.created_at), '[]'::jsonb) into v_rows
  from public.outreach_people p
  where p.user_id = v_user and p.task_id = v_task and p.state in ('waiting', 'unchecked') and p.draft_at is not null;
  return jsonb_build_object('running', v_running, 'total', jsonb_array_length(v_rows), 'shown', v_rows->0,
    'locked', coalesce((select jsonb_agg(x.r->'about' order by x.n) from jsonb_array_elements(v_rows) with ordinality x(r, n)
      where x.n > 1), '[]'::jsonb));
end;
$$;
revoke all on function public.outreach_preview() from public, anon;
grant execute on function public.outreach_preview() to authenticated;

/* A plan was just turned on: the first search starts now. The zones come from onboarding; without them the website is
   read first, and that job starts the search itself. */
create or replace function public.outreach_first_run(p_user uuid) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  if exists (select 1 from public.outreach_zones where user_id = p_user and enabled) then
    perform public.outreach_radar_start(p_user, true);
  elsif not exists (select 1 from public.outreach_settings where user_id = p_user and (zones_edited_at is not null or not enabled))
    and exists (select 1 from public.cmo_runs where user_id = p_user and kind = 'onboard'
      and coalesce(btrim(input->>'site'), '') <> '') then
    perform public.cmo_enqueue(p_user, 'outreach_zones', jsonb_build_object('source', 'plan'));
  end if;
end;
$$;
revoke all on function public.outreach_first_run(uuid) from public, anon, authenticated;

create or replace function public.profiles_outreach_first_run() returns trigger
  language plpgsql security definer set search_path to 'public'
as $$
begin
  begin
    perform public.outreach_first_run(new.id);
  exception when others then
    -- A payment is never undone by a search that could not start: the hourly schedule and the Email page try again.
    raise warning 'outreach first run for % did not start: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.profiles_outreach_first_run() from public, anon, authenticated;
create trigger profiles_outreach_first_run after update of plan on public.profiles for each row
  when (new.plan in ('starter', 'creator') and old.plan is distinct from new.plan and old.plan not in ('starter', 'creator'))
  execute function public.profiles_outreach_first_run();

commit;
