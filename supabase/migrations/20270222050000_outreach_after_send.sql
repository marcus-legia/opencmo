-- 20270222050000: after the first email (cold outreach spec 06). Zernio tells us of replies and bounces; the founder
-- reads replies, answers them, and sends up to two follow-ups Ferreto writes from a template. Ferreto never sends on its
-- own. A "no" or an unsubscribe blocks the address for good; a hard bounce puts it on the shared dead-address list.

begin;

-- People after the first email ------------------------------------------------------------------------------------------
alter table public.outreach_people drop constraint outreach_people_state_check;
alter table public.outreach_people add constraint outreach_people_state_check check (state in
  ('unchecked', 'waiting', 'dropped', 'sent', 'skipped', 'not_fit', 'replied', 'declined', 'bounced', 'done'));
alter table public.outreach_people
  -- Follow-ups sent so far, and when the next one is due (after the second: when a silent thread closes).
  add column followups smallint not null default 0 check (followups between 0 and 2),
  add column next_followup_at timestamptz,
  add column replied_at timestamptz,
  add column closed_at timestamptz;
create index outreach_people_followup_idx on public.outreach_people (next_followup_at) where state = 'sent';

-- Messages: follow-ups and the founder's answers go out in the first email's thread --------------------------------------
alter table public.outreach_messages drop constraint outreach_messages_kind_check;
alter table public.outreach_messages add constraint outreach_messages_kind_check
  check (kind in ('first', 'follow_up', 'answer'));
alter table public.outreach_messages
  add column step smallint check (step is null or step in (1, 2)),
  -- The message this one answers, at Zernio.
  add column reply_to text check (reply_to is null or char_length(reply_to) <= 200),
  add constraint outreach_messages_step_is_follow_up check ((kind = 'follow_up') = (step is not null));
create unique index outreach_messages_one_follow_up on public.outreach_messages (person_id, step)
  where kind = 'follow_up' and status in ('sending', 'sent');
create index outreach_messages_thread on public.outreach_messages (zernio_account_id, thread_id) where thread_id is not null;
create index outreach_messages_to on public.outreach_messages (user_id, to_email);

-- What came back: replies (read from Zernio after the webhook), bounces, unsubscribes ------------------------------------
create table public.outreach_inbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  person_id uuid references public.outreach_people(id) on delete cascade,
  event text not null check (event in ('reply', 'bounce', 'unsubscribe')),
  zernio_account_id text not null check (char_length(zernio_account_id) between 1 and 100),
  provider_message_id text not null check (char_length(provider_message_id) between 1 and 200),
  thread_id text check (thread_id is null or char_length(thread_id) <= 200),
  -- pending: the reply still has to be read from Zernio; failed: five reads failed.
  status text not null default 'pending' check (status in ('pending', 'done', 'ignored', 'failed')),
  tries smallint not null default 0,
  kind text check (kind is null or kind in ('reply', 'no', 'auto')),
  from_email text check (from_email is null or char_length(from_email) <= 254),
  subject text check (subject is null or char_length(subject) <= 300),
  body text check (body is null or char_length(body) <= 20000),
  bounce_type text check (bounce_type is null or bounce_type in ('hard', 'soft', 'undetermined')),
  received_at timestamptz,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint outreach_inbox_once unique (zernio_account_id, provider_message_id, event)
);
create index outreach_inbox_pending on public.outreach_inbox (created_at) where status = 'pending';
create index outreach_inbox_person on public.outreach_inbox (person_id, received_at desc);

alter table public.outreach_inbox enable row level security;
create policy "read own outreach inbox" on public.outreach_inbox for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.outreach_inbox from anon, authenticated;
grant select on public.outreach_inbox to authenticated;
grant select, insert, update, delete on public.outreach_inbox to service_role;

-- The hourly search for "unsubscribe" mail starts where the last one that worked left off, so a day without the
-- schedule loses nothing.
alter table public.outreach_mailboxes add column unsubscribes_checked_at timestamptz,
  -- The last try, worked or not: the mailbox tried longest ago goes first, so one that keeps failing starves no other.
  add column unsubscribes_tried_at timestamptz;

-- Follow-ups due now, for the radar's need and the Replies tab.
create or replace function public.outreach_followups_due(p_user uuid) returns integer
  language sql stable security definer set search_path to 'public'
as $$
  select count(*)::int from public.outreach_people
  where user_id = p_user and state = 'sent' and followups < 2 and next_followup_at <= now()
$$;
revoke all on function public.outreach_followups_due(uuid) from public, anon, authenticated;

-- Rebuilt from 20270222015000 (its newest definition); new: follow-ups due come off (spec 01 §3).
create or replace function public.outreach_radar_need(p_user uuid) returns integer
  language sql stable security definer set search_path to 'public'
as $$
  select greatest(0, coalesce((select s.per_day from public.outreach_settings s where s.user_id = p_user), 30)
    - (select count(*)::int from public.outreach_people p where p.user_id = p_user and p.state in ('waiting', 'unchecked'))
    - public.outreach_followups_due(p_user))
$$;
revoke all on function public.outreach_radar_need(uuid) from public, anon, authenticated;

-- Rebuilt from 20270222015000 (its newest definition); new: a person after the first email is never written over when
-- the radar sees their site again.
create or replace function public.outreach_person_save(p_task uuid, p_person jsonb)
returns uuid language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_task public.tasks;
  v_id uuid;
  v_zone uuid := nullif(p_person->>'zone_id', '')::uuid;
begin
  select * into v_task from public.tasks where id = p_task and kind = 'outreach_radar' and status = 'running';
  if not found then
    raise exception 'That radar run is no longer running.' using errcode = 'P0002';
  end if;
  if v_zone is not null and not exists (select 1 from public.outreach_zones where id = v_zone and user_id = v_task.user_id) then
    v_zone := null;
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

-- Rebuilt from 20270222040000 (its newest definition); new: the follow-up clock, and follow-ups and answers.
create or replace function public.outreach_send_done(p_message uuid, p_provider text, p_thread text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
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
  end if;
end;
$$;
revoke all on function public.outreach_send_done(uuid, text, text) from public, anon, authenticated;

-- Zernio's webhook, already verified (the web app checked the signature). Finds our own email by the mailbox and the
-- thread, so an event can only touch the founder who sent that email. A reply is kept to be read from Zernio (returns its
-- row); a bounce is applied here (returns null).
create or replace function public.outreach_inbox_note(p_event text, p_account text, p_message text, p_thread text,
  p_sent_message text, p_recipient text, p_bounce_type text, p_bounce_action text)
returns uuid language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_msg public.outreach_messages;
  v_id uuid;
  v_type text := case when p_bounce_type in ('hard', 'soft', 'undetermined') then p_bounce_type else 'undetermined' end;
begin
  if p_event not in ('reply', 'bounce') or coalesce(p_account, '') = '' or coalesce(p_message, '') = ''
    or (coalesce(p_thread, '') = '' and coalesce(p_sent_message, '') = '') then
    return null;
  end if;
  select * into v_msg from public.outreach_messages
  where zernio_account_id = p_account and status in ('sent', 'unknown')
    and ((coalesce(p_thread, '') <> '' and thread_id = p_thread)
      or (coalesce(p_sent_message, '') <> '' and provider_message_id = p_sent_message))
  order by created_at limit 1;
  if not found then
    return null;
  end if;

  if p_event = 'reply' then
    insert into public.outreach_inbox (user_id, person_id, event, zernio_account_id, provider_message_id, thread_id)
    values (v_msg.user_id, v_msg.person_id, 'reply', p_account, left(p_message, 200), coalesce(left(p_thread, 200), v_msg.thread_id))
    on conflict on constraint outreach_inbox_once do nothing
    returning id into v_id;
    return v_id;
  end if;

  -- A bounce counts only for the address we wrote to in that thread: nobody can push a stranger onto the shared list.
  if lower(btrim(coalesce(p_recipient, ''))) <> v_msg.to_email then
    return null;
  end if;
  insert into public.outreach_inbox (user_id, person_id, event, zernio_account_id, provider_message_id, thread_id, status,
    from_email, bounce_type, received_at, processed_at)
  values (v_msg.user_id, v_msg.person_id, 'bounce', p_account, left(p_message, 200), v_msg.thread_id, 'done',
    v_msg.to_email, v_type, now(), now())
  on conflict on constraint outreach_inbox_once do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;
  -- Only a hard bounce, never Zernio's advice alone: a soft or unclear bounce is often the server refusing the sender, and
  -- the shared list must not take a live address. The founder's own block list takes it too.
  if v_type = 'hard' then
    perform public.outreach_block_add(v_msg.user_id, v_msg.to_email);
    insert into public.email_invalid_addresses (email, reason) values (v_msg.to_email, 'bounced')
    on conflict (email) do update set reason = 'bounced', seen_at = now();
    update public.outreach_people set state = 'bounced', closed_at = now(), next_followup_at = null, updated_at = now()
    where id = v_msg.person_id and state = 'sent';
  end if;
  return null;
end;
$$;
revoke all on function public.outreach_inbox_note(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.outreach_inbox_note(text, text, text, text, text, text, text, text) to service_role;

-- Replies still to read: the webhook's own read failed or never ran. The hourly schedule takes them, five tries each.
create or replace function public.outreach_inbox_pending(p_limit integer default 50)
returns table (id uuid, zernio_account_id text, provider_message_id text)
language sql stable security definer set search_path to 'public'
as $$
  select i.id, i.zernio_account_id, i.provider_message_id from public.outreach_inbox i
  where i.status = 'pending' and i.created_at < now() - interval '2 minutes'
  order by i.created_at limit greatest(1, least(coalesce(p_limit, 50), 200))
$$;
revoke all on function public.outreach_inbox_pending(integer) from public, anon, authenticated;
grant execute on function public.outreach_inbox_pending(integer) to service_role;

create or replace function public.outreach_inbox_retry(p_id uuid)
returns void language sql volatile security definer set search_path to 'public'
as $$
  update public.outreach_inbox set tries = tries + 1,
    status = case when tries + 1 >= 5 then 'failed' else 'pending' end
  where id = p_id and status = 'pending'
$$;
revoke all on function public.outreach_inbox_retry(uuid) from public, anon, authenticated;
grant execute on function public.outreach_inbox_retry(uuid) to service_role;

-- Blocks an address for a founder, when it is one (a reply's From can be anything).
create or replace function public.outreach_block_add(p_user uuid, p_value text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_value text := lower(btrim(coalesce(p_value, '')));
begin
  if char_length(v_value) <= 254 and v_value ~ '^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$' then
    insert into public.outreach_blocks (user_id, value) values (p_user, v_value) on conflict do nothing;
  end if;
end;
$$;
revoke all on function public.outreach_block_add(uuid, text) from public, anon, authenticated;

-- The reply, read from Zernio and sorted by code (`lib/outreach/replies.ts`): a real reply, a "no", or an auto-reply.
-- Mail from the founder's own mailbox or a mail server is not theirs and changes nothing.
create or replace function public.outreach_inbox_apply(p_id uuid, p_from text, p_subject text, p_body text, p_kind text)
returns text language plpgsql volatile security definer set search_path to 'public'
as $$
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
    update public.outreach_people set state = 'declined', closed_at = now(), next_followup_at = null, updated_at = now()
    where id = v_person.id and state in ('sent', 'replied', 'done');
  else
    -- A thread closed for silence opens again when they write.
    update public.outreach_people set state = 'replied', replied_at = now(), next_followup_at = null, closed_at = null,
      updated_at = now()
    where id = v_person.id and state in ('sent', 'replied', 'done');
  end if;
  return p_kind;
end;
$$;
revoke all on function public.outreach_inbox_apply(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.outreach_inbox_apply(uuid, text, text, text, text) to service_role;

-- The hourly schedule found an "unsubscribe" mail in a mailbox (the List-Unsubscribe header opens a new one). Only an
-- address the founder wrote to counts; a stranger's "unsubscribe" changes nothing.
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
  where user_id = v_user and to_email = v_from and status in ('sent', 'unknown')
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

-- Mailboxes the hourly schedule looks through for "unsubscribe" mail: connected, and with an email sent in 60 days.
-- Each is searched from an hour before its last search that worked (or from when it was connected), never more than 60
-- days back; the one searched longest ago comes first.
create or replace function public.outreach_unsubscribe_boxes(p_limit integer default 200)
returns table (zernio_account_id text, since timestamptz)
language sql stable security definer set search_path to 'public'
as $$
  select b.zernio_account_id,
    greatest(coalesce(b.unsubscribes_checked_at - interval '1 hour', b.connected_at), now() - interval '60 days')
  from public.outreach_mailboxes b
  where b.disconnected_at is null and exists (select 1 from public.outreach_messages m
    where m.zernio_account_id = b.zernio_account_id and m.status = 'sent' and m.sent_at > now() - interval '60 days')
  order by b.unsubscribes_tried_at nulls first, b.connected_at limit greatest(1, least(coalesce(p_limit, 200), 1000))
$$;
revoke all on function public.outreach_unsubscribe_boxes(integer) from public, anon, authenticated;
grant execute on function public.outreach_unsubscribe_boxes(integer) to service_role;

-- A mailbox was searched. `p_done`: all of it was read, so the next search starts from when this one began; otherwise
-- only the try is recorded and the next search starts from the same place.
create or replace function public.outreach_unsubscribe_checked(p_account text, p_at timestamptz, p_done boolean default true)
returns void language sql volatile security definer set search_path to 'public'
as $$
  update public.outreach_mailboxes set unsubscribes_tried_at = now(),
    unsubscribes_checked_at = case
      when p_done and (unsubscribes_checked_at is null or unsubscribes_checked_at < least(p_at, now()))
        then least(p_at, now()) else unsubscribes_checked_at end
  where zernio_account_id = p_account
$$;
revoke all on function public.outreach_unsubscribe_checked(text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.outreach_unsubscribe_checked(text, timestamptz, boolean) to service_role;

-- Seven days after the second follow-up, a silent thread closes.
create or replace function public.outreach_close_silent()
returns integer language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_n integer;
begin
  update public.outreach_people set state = 'done', closed_at = now(), next_followup_at = null, updated_at = now()
  where state = 'sent' and followups = 2 and next_followup_at <= now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.outreach_close_silent() from public, anon, authenticated;
grant execute on function public.outreach_close_silent() to service_role;

-- Zernio says a mailbox lost its access (account.disconnected): the card asks the founder to connect it again.
create or replace function public.outreach_mailbox_lost(p_account text)
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  update public.outreach_mailboxes set disconnected_at = now()
  where zernio_account_id = p_account and disconnected_at is null;
  return found;
end;
$$;
revoke all on function public.outreach_mailbox_lost(text) from public, anon, authenticated;
grant execute on function public.outreach_mailbox_lost(text) to service_role;

-- The founder pressed Send on a follow-up or an answer. Both go out in the first email's thread, from the same mailbox:
-- a Gmail changed since cannot answer in that thread. The same rules as the first email (a plan, not blocked, not a
-- dead address, the day's cap), and the same in-flight rule: a retry resumes the same message under the same key.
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

-- Done (a reply dealt with) or Stop following up: the thread closes. Writing back opens it again.
create or replace function public.outreach_person_close(p_person uuid)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_row public.outreach_people;
begin
  select * into v_row from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if v_row.state not in ('sent', 'replied') then
    raise exception 'That conversation is already closed.' using errcode = '22023';
  end if;
  update public.outreach_people set state = 'done', closed_at = now(), next_followup_at = null, updated_at = now()
  where id = p_person;
end;
$$;
revoke all on function public.outreach_person_close(uuid) from public, anon;
grant execute on function public.outreach_person_close(uuid) to authenticated;

commit;
