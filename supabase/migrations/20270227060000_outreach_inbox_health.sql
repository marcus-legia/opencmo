-- 20270227060000: keep a founder's cold email out of Spam (2026-12-26).
--   1. A mailbox's cold emails a day grow with the days it has really sent: 10 at first, 50 at most. Before, the only
--      limit was the founder's own number, up to 200 on the first day. Never doubled at once (Google's sender guidelines).
--   2. Cold sending stops for three days when mail bounces, when servers refuse the sender, or when people press
--      Unsubscribe. The founder may start again sooner; either way the mailbox starts again from 10. Nobody outside
--      Gmail sees "Report spam", so the unsubscribe button is the nearest sign of it we get.
--   3. A server refusing the sender says nothing about the address: it no longer goes on the shared list of dead ones.
--   4. What the mailbox's domain says in DNS (SPF, DKIM, DMARC) is kept beside it. With neither SPF nor DKIM found, the
--      mailbox stays at 10.
--   5. Answers to people who wrote back are not cold email: they go out whatever the limit or the stop says.
-- It is all kept per address, not per connection: disconnecting and connecting again does not clear a mailbox's record.

begin;

create table public.outreach_senders (
  user_id uuid not null references auth.users (id) on delete cascade,
  address text not null check (char_length(address) between 3 and 254 and address = lower(address)),
  -- The record counts from here: moved to the day of a stop.
  counts_from timestamptz not null default '-infinity',
  paused_until timestamptz,
  pause_reason text check (pause_reason in ('bounces', 'refused', 'unsubscribes')),
  pause_count integer,
  pause_sent integer,
  -- `lib/outreach/domain.ts` writes and reads this; SQL only needs `domain_weak`.
  domain jsonb check (domain is null or (jsonb_typeof(domain) = 'object' and octet_length(domain::text) <= 2048)),
  domain_weak boolean not null default false,
  domain_checked_at timestamptz,
  primary key (user_id, address)
);
alter table public.outreach_senders enable row level security;
revoke all on public.outreach_senders from public, anon, authenticated;
grant select, insert, update, delete on public.outreach_senders to service_role;

alter table public.outreach_messages add column from_email text check (from_email is null or char_length(from_email) <= 254);
update public.outreach_messages m set from_email = b.address
from public.outreach_mailboxes b where b.zernio_account_id = m.zernio_account_id and b.user_id = m.user_id;
insert into public.outreach_senders (user_id, address) select user_id, address from public.outreach_mailboxes;
create index outreach_messages_sender on public.outreach_messages (user_id, from_email, sent_at desc)
  where status = 'sent' and kind in ('first', 'follow_up');

-- The receiving server refused the sender (reputation, SPF, DKIM, DMARC), not the address.
alter table public.outreach_inbox add column bounce_refused boolean not null default false;

-- The daily limit -----------------------------------------------------------------------------------------------------

/** Cold emails a day after this many days of sending. The web says the same steps (`lib/outreach/health.ts`). */
create function public.outreach_ramp_step(p_days integer) returns integer
language sql immutable set search_path to '' as $$
  select case when p_days < 3 then 10 when p_days < 6 then 15 when p_days < 10 then 20 when p_days < 14 then 30
    when p_days < 21 then 40 else 50 end
$$;
revoke all on function public.outreach_ramp_step(integer) from public, anon, authenticated;

/** What this mailbox may send today. Days older than 60 no longer count: a mailbox left alone starts over. */
create function public.outreach_ramp(p_user uuid, p_address text) returns integer
language sql stable security definer set search_path to 'public' as $$
  select case when s.domain_weak then public.outreach_ramp_step(0) else public.outreach_ramp_step((
    select count(distinct d.day)::int from (
      select (m.sent_at at time zone coalesce((select nullif(timezone, '') from public.profiles where id = p_user), 'UTC'))::date as day
      from public.outreach_messages m
      where m.user_id = p_user and m.from_email = p_address and m.status = 'sent' and m.kind in ('first', 'follow_up')
        and m.sent_at >= greatest(s.counts_from, now() - interval '60 days')) d
    where d.day < public.outreach_local_now(p_user)::date)) end
  from public.outreach_senders s where s.user_id = p_user and s.address = p_address
$$;
revoke all on function public.outreach_ramp(uuid, text) from public, anon, authenticated;

-- The founder's own number, never above what the mailbox may send. The radar looks for no more people than that either.
create or replace function public.outreach_send_cap(p_user uuid) returns integer
language sql stable security definer set search_path to 'public' as $$
  select least(
    coalesce((select per_day from public.outreach_settings where user_id = p_user), public.outreach_per_day_default()),
    coalesce((select public.outreach_ramp(p_user, b.address) from public.outreach_mailboxes b where b.user_id = p_user),
      public.outreach_ramp_step(1000)))
$$;

create or replace function public.outreach_radar_need(p_user uuid) returns integer
language sql stable security definer set search_path to 'public' as $$
  select greatest(0, public.outreach_send_cap(p_user)
    - (select count(*)::int from public.outreach_people p where p.user_id = p_user and p.state in ('waiting', 'unchecked'))
    - public.outreach_followups_due(p_user))
$$;

-- Cold emails only: an answer to someone who wrote back takes nobody's place.
create or replace function public.outreach_sent_today(p_user uuid) returns integer
language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.outreach_messages m
  where m.user_id = p_user and m.kind <> 'answer' and m.status in ('sending', 'sent', 'unknown')
    and (m.created_at at time zone coalesce((select nullif(timezone, '') from public.profiles where id = p_user), 'UTC'))::date
      = public.outreach_local_now(p_user)::date
$$;

create or replace function public.outreach_send_today() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('sent', public.outreach_sent_today(u.id), 'cap', public.outreach_send_cap(u.id),
    'ramp', public.outreach_ramp(u.id, b.address),
    'pause', case when s.paused_until > now() then jsonb_build_object('reason', s.pause_reason, 'count', s.pause_count,
      'sent', s.pause_sent, 'until', s.paused_until) end,
    'domain', s.domain, 'domainCheckedAt', s.domain_checked_at)
  from (select public.require_user() as id) u
  left join public.outreach_mailboxes b on b.user_id = u.id
  left join public.outreach_senders s on s.user_id = u.id and s.address = b.address
$$;

/** A first email or a follow-up may go now, or the reason it may not. */
create function public.outreach_cold_check(p_user uuid) returns void
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_reason text;
begin
  select s.pause_reason into v_reason from public.outreach_mailboxes b
  join public.outreach_senders s on s.user_id = b.user_id and s.address = b.address
  where b.user_id = p_user and s.paused_until > now();
  if found then
    raise exception '%', case v_reason
      when 'bounces' then 'New emails are paused: too many came back. See Settings.'
      when 'refused' then 'New emails are paused: mail servers are refusing them. See Settings.'
      else 'New emails are paused: too many people unsubscribed. See Settings.' end using errcode = 'P0001';
  end if;
  if public.outreach_sent_today(p_user) >= public.outreach_send_cap(p_user) then
    raise exception 'That is today''s % emails. The rest wait for tomorrow.', public.outreach_send_cap(p_user)
      using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public.outreach_cold_check(uuid) from public, anon, authenticated;

create function pg_temp.patch(p_name text, p_from text, p_to text) returns void
language plpgsql as $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(oid) into strict v_def from pg_proc
  where pronamespace = 'public'::regnamespace and proname = p_name;
  v_new := replace(v_def, p_from, p_to);
  if v_new = v_def then
    raise exception 'patch: % has no %', p_name, p_from;
  end if;
  execute v_new;
end;
$$;

select pg_temp.patch('outreach_send_begin', $p$  if public.outreach_sent_today(v_user) >= public.outreach_send_cap(v_user) then
    raise exception 'That is today''s % emails. The rest wait for tomorrow.', public.outreach_send_cap(v_user)
      using errcode = 'P0001';
  end if;$p$, $p$  perform public.outreach_cold_check(v_user);$p$);
select pg_temp.patch('outreach_send_begin',
  'zernio_account_id, to_email, subject, body)
  values (v_user, p_person, v_box.zernio_account_id,',
  'zernio_account_id, from_email, to_email, subject, body)
  values (v_user, p_person, v_box.zernio_account_id, v_box.address,');
select pg_temp.patch('outreach_reply_begin', $p$  if public.outreach_sent_today(v_user) >= public.outreach_send_cap(v_user) then
    raise exception 'That is today''s % emails. The rest wait for tomorrow.', public.outreach_send_cap(v_user)
      using errcode = 'P0001';
  end if;$p$, $p$  -- An answer goes to someone who wrote back: no cold limit or stop holds it (Gmail's own limit is Zernio's to say).
  if p_kind = 'follow_up' then
    perform public.outreach_cold_check(v_user);
  end if;$p$);
select pg_temp.patch('outreach_reply_begin',
  'zernio_account_id, to_email, subject, body,
    thread_id)
  values (v_user, p_person, p_kind, v_step, v_reply_to, v_box.zernio_account_id,',
  'zernio_account_id, from_email, to_email, subject, body,
    thread_id)
  values (v_user, p_person, p_kind, v_step, v_reply_to, v_box.zernio_account_id, v_box.address,');
select pg_temp.patch('outreach_mailbox_save', $p$  perform public.account_fee_take($p$,
  $p$  insert into public.outreach_senders (user_id, address) values (p_user, lower(btrim(p_address))) on conflict do nothing;
  perform public.account_fee_take($p$);

-- The stop ------------------------------------------------------------------------------------------------------------

/**
 * After a bounce or an unsubscribe: looks at the last 100 cold emails of the last 30 days and stops cold sending for three
 * days when three servers refused the sender, or when three or more and at least 5% bounced or unsubscribed. The count
 * starts over at the stop, so an old email that bounces late does not stop the mailbox twice.
 */
create function public.outreach_sender_judge(p_user uuid, p_address text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  v_sender public.outreach_senders;
  v_sent int;
  v_bounced int;
  v_refused int;
  v_left int;
  v_reason text;
begin
  select * into v_sender from public.outreach_senders where user_id = p_user and address = p_address for update;
  if not found or v_sender.paused_until > now() then
    return;
  end if;
  with lately as (
    select m.person_id from public.outreach_messages m
    where m.user_id = p_user and m.from_email = p_address and m.status = 'sent' and m.kind in ('first', 'follow_up')
      and m.sent_at >= greatest(v_sender.counts_from, now() - interval '30 days')
    order by m.sent_at desc limit 100
  ), signs as (
    select i.person_id, bool_or(i.event = 'bounce' and i.bounce_type = 'hard' and not i.bounce_refused) as bounced,
      bool_or(i.bounce_refused) as refused, bool_or(i.event = 'unsubscribe') as gone
    from public.outreach_inbox i
    where i.user_id = p_user and i.event in ('bounce', 'unsubscribe') and i.person_id in (select person_id from lately)
      and i.created_at >= v_sender.counts_from
    group by i.person_id
  )
  select (select count(*) from lately), count(*) filter (where bounced), count(*) filter (where refused),
    count(*) filter (where gone)
  into v_sent, v_bounced, v_refused, v_left from signs;
  v_reason := case
    when v_refused >= 3 then 'refused'
    when v_bounced >= 3 and v_bounced >= v_sent * 0.05 then 'bounces'
    when v_left >= 3 and v_left >= v_sent * 0.05 then 'unsubscribes' end;
  if v_reason is null then
    return;
  end if;
  update public.outreach_senders set paused_until = now() + interval '3 days', counts_from = now(), pause_reason = v_reason,
    pause_count = case v_reason when 'refused' then v_refused when 'bounces' then v_bounced else v_left end, pause_sent = v_sent
  where user_id = p_user and address = p_address;
end;
$$;
revoke all on function public.outreach_sender_judge(uuid, text) from public, anon, authenticated;

/** The founder starts again before the three days are over. The mailbox still starts from 10 a day. */
create function public.outreach_sending_resume() returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
begin
  update public.outreach_senders s set paused_until = null
  from public.outreach_mailboxes b
  where b.user_id = v_user and s.user_id = v_user and s.address = b.address and s.paused_until > now();
end;
$$;
revoke all on function public.outreach_sending_resume() from public, anon;
grant execute on function public.outreach_sending_resume() to authenticated;

-- A bounce now says why. A new argument is a new function, so the old one goes; a web still on the old code calls it
-- without the status and gets the default.
drop function public.outreach_inbox_note(text, text, text, text, text, text, text, text);
create function public.outreach_inbox_note(p_event text, p_account text, p_message text, p_thread text, p_sent_message text,
  p_recipient text, p_bounce_type text, p_bounce_action text, p_bounce_status text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare
  v_msg public.outreach_messages;
  v_id uuid;
  v_type text := case when p_bounce_type in ('hard', 'soft', 'undetermined') then p_bounce_type else 'undetermined' end;
  -- Zernio's own word for it, or the enhanced status x.7.x: security or policy, about the sender (RFC 3463).
  v_refused boolean := coalesce(p_bounce_action = 'fix_configuration', false) or coalesce(p_bounce_status ~ '^[45]\.7\.[0-9]+$', false);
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
    from_email, bounce_type, bounce_refused, received_at, processed_at)
  values (v_msg.user_id, v_msg.person_id, 'bounce', p_account, left(p_message, 200), v_msg.thread_id, 'done',
    v_msg.to_email, v_type, v_refused, now(), now())
  on conflict on constraint outreach_inbox_once do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;
  -- Only a hard bounce, never Zernio's advice alone, and never a refusal of the sender: the address is alive, and the
  -- shared list would take it from every other founder. The founder's own block list takes a dead one too.
  if v_type = 'hard' then
    if not v_refused then
      perform public.outreach_block_add(v_msg.user_id, v_msg.to_email);
      insert into public.email_invalid_addresses (email, reason) values (v_msg.to_email, 'bounced')
      on conflict (email) do update set reason = 'bounced', seen_at = now();
    end if;
    update public.outreach_people set state = 'bounced', closed_at = now(), next_followup_at = null, updated_at = now()
    where id = v_msg.person_id and state = 'sent';
  end if;
  perform public.outreach_sender_judge(v_msg.user_id, v_msg.from_email);
  return null;
end;
$$;
revoke all on function public.outreach_inbox_note(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.outreach_inbox_note(text, text, text, text, text, text, text, text, text) to service_role;

select pg_temp.patch('outreach_unsubscribe_note', $p$  return true;
end;$p$, $p$  perform public.outreach_sender_judge(v_user, (select address from public.outreach_mailboxes where zernio_account_id = p_account));
  return true;
end;$p$);

-- The domain ------------------------------------------------------------------------------------------------------------

/** Connected mailboxes whose DNS was not read for a week, or for a day when something was wrong with it. */
create function public.outreach_domains_due(p_limit integer default 50) returns table (user_id uuid, address text)
language sql stable security definer set search_path to 'public' as $$
  select s.user_id, s.address from public.outreach_mailboxes b
  join public.outreach_senders s on s.user_id = b.user_id and s.address = b.address
  where b.disconnected_at is null and (s.domain_checked_at is null
    or s.domain_checked_at < now() - case when coalesce((s.domain ->> 'ok')::boolean, false) then interval '7 days' else interval '1 day' end)
  order by s.domain_checked_at nulls first limit greatest(1, least(coalesce(p_limit, 50), 500))
$$;
create function public.outreach_domain_save(p_user uuid, p_address text, p_domain jsonb, p_weak boolean) returns void
language sql security definer set search_path to 'public' as $$
  update public.outreach_senders set domain = p_domain, domain_weak = coalesce(p_weak, false), domain_checked_at = now()
  where user_id = p_user and address = p_address
$$;
revoke all on function public.outreach_domains_due(integer) from public, anon, authenticated;
revoke all on function public.outreach_domain_save(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.outreach_domains_due(integer) to service_role;
grant execute on function public.outreach_domain_save(uuid, text, jsonb, boolean) to service_role;

commit;
