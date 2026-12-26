-- The emails Ferreto sends a founder, gone over before launch (owner, 2026-12-26).
--
--   1. A weekly report that failed to send held its day, so Monday's email was lost. It now frees it, as a morning
--      email does.
--   2. "Stop these emails" in one email stopped another: leaving the morning email also silenced "someone wrote back".
--      Each email now stops only itself.
--   3. New: Gmail or a posting account that lost its connection, and an account about to be deleted (30 and 7 days
--      before). Each is handed out once by `founder_notices_claim`.
--   4. The morning email names the first emails that are ready; the weekly report counts the Email agent's week.

create or replace function public.email_log_done(p_log uuid, p_provider_id text, p_error text) returns void
    language plpgsql security definer
    set search_path to 'public'
    as $$
begin
  if p_error is null then
    update public.email_log set status = 'sent', provider_id = left(p_provider_id, 100), sent_at = now() where id = p_log;
  else
    update public.email_log set status = 'failed', error = left(p_error, 500) where id = p_log;
    -- A failed morning email or weekly report frees its day; a failed welcome lets the next sign-in try again.
    delete from public.email_log where id = p_log and kind in ('digest', 'weekly', 'welcome');
  end if;
end;
$$;

-- An email already in an inbox carries no list, and means the morning email.
drop function public.email_unsubscribe(uuid);
create function public.email_unsubscribe(p_token uuid, p_list text default 'morning') returns boolean
    language plpgsql security definer
    set search_path to 'public'
    as $$
begin
  if p_list = 'replies' then
    insert into public.outreach_settings as s (user_id, reply_alerts)
    select n.user_id, false from public.notify_settings n where n.unsubscribe_token = p_token
    on conflict (user_id) do update set reply_alerts = false, updated_at = now();
  else
    update public.notify_settings
    set email_digest = false, unsubscribed_at = coalesce(unsubscribed_at, now()), updated_at = now()
    where unsubscribe_token = p_token;
  end if;
  return true;
end;
$$;
revoke all on function public.email_unsubscribe(uuid, text) from public;
grant execute on function public.email_unsubscribe(uuid, text) to anon, authenticated, service_role;

create or replace function public.outreach_reply_alerts_claim(p_limit integer default 20)
    returns table(inbox_id uuid, user_id uuid, email text, name text, person_name text, from_email text, body text, wants_email boolean, wants_push boolean)
    language sql security definer
    set search_path to 'public'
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
    coalesce(s.reply_alerts, true), coalesce(n.push, true)
  from taken t
  join public.outreach_people p on p.id = t.person_id
  join public.profiles f on f.id = t.user_id
  left join public.outreach_settings s on s.user_id = t.user_id
  left join public.notify_settings n on n.user_id = t.user_id
$$;

-- What a founder was told, so nobody is told twice ----------------------------------------------------------------------
create table public.founder_notices (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('mailbox_lost', 'account_lost', 'deletion_30', 'deletion_7')),
  -- Which connection or which deletion date.
  ref text not null check (char_length(ref) between 1 and 200),
  told_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
alter table public.founder_notices enable row level security;
grant select, insert, update, delete on public.founder_notices to service_role;

create function public.founder_notices_claim(p_limit integer default 50)
    returns table(user_id uuid, email text, kind text, ref text, detail text, happens_at timestamptz)
    language sql security definer
    set search_path to ''
    as $$
  with due as (
    -- Ten minutes: a connection that comes straight back is not worth an email.
    select m.user_id, 'mailbox_lost' as kind, m.zernio_account_id || ':' || floor(extract(epoch from m.disconnected_at))::bigint as ref,
      m.address as detail, null::timestamptz as happens_at
    from public.outreach_mailboxes m
    where m.disconnected_at between now() - interval '3 days' and now() - interval '10 minutes' and public.cmo_paid(m.user_id)
    union all
    select a.user_id, 'account_lost', a.id::text, a.platform || ' ' || a.handle, null
    from public.social_accounts a
    where a.released_at is null and a.status in ('disconnected', 'error')
      and a.updated_at between now() - interval '3 days' and now() - interval '10 minutes' and public.cmo_paid(a.user_id)
    union all
    -- The date `purge_unpaid_accounts` goes by.
    select p.id, case when p.retention_from + interval '12 months' <= now() + interval '7 days' then 'deletion_7' else 'deletion_30' end,
      to_char((p.retention_from + interval '12 months') at time zone 'UTC', 'YYYY-MM-DD'), null, p.retention_from + interval '12 months'
    from public.profiles p
    where p.retention_from + interval '12 months' between now() and now() + interval '30 days'
      and not public.account_is_paid(p.id)
      and not exists (select 1 from public.account_deletions d where d.user_id = p.id and d.done_at is null)
  ), taken as (
    insert into public.founder_notices as n (user_id, kind, ref)
    select d.user_id, d.kind, d.ref from due d
    join public.profiles f on f.id = d.user_id and f.email is not null
    where not exists (select 1 from public.founder_notices o where o.user_id = d.user_id and o.kind = d.kind and o.ref = d.ref
      and (d.kind <> 'account_lost' or o.told_at > now() - interval '3 days'))
    order by d.happens_at nulls first
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    -- A posting account keeps its id when it is connected again, so a later loss is told again.
    on conflict on constraint founder_notices_pkey do update set told_at = now()
      where n.kind = 'account_lost' and n.told_at <= now() - interval '3 days'
    returning n.user_id, n.kind, n.ref
  )
  select t.user_id, f.email, t.kind, t.ref, d.detail, d.happens_at
  from taken t
  join due d on d.user_id = t.user_id and d.kind = t.kind and d.ref = t.ref
  join public.profiles f on f.id = t.user_id
$$;
revoke all on function public.founder_notices_claim(integer) from public, anon, authenticated;
grant execute on function public.founder_notices_claim(integer) to service_role;

-- One that could not be sent is given back for the next hour.
create function public.founder_notice_release(p_user uuid, p_kind text, p_ref text) returns void
    language sql security definer
    set search_path to ''
    as $$
  delete from public.founder_notices where user_id = p_user and kind = p_kind and ref = p_ref
$$;
revoke all on function public.founder_notice_release(uuid, text, text) from public, anon, authenticated;
grant execute on function public.founder_notice_release(uuid, text, text) to service_role;

-- The morning email and the weekly report --------------------------------------------------------------------------------
create or replace function public.outreach_todo_for(p_user uuid, p_since timestamptz default null) returns jsonb
    language sql stable security definer
    set search_path to 'public'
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
    select p.draft_at, coalesce(nullif(p.name, ''), p.site) as name, p.person_name, p.draft_subject from public.outreach_people p
    where p.user_id = p_user and p.state = 'waiting' and p.draft_at is not null
  )
  select jsonb_build_object(
    'replies', (select count(*) from talk where state = 'replied'),
    'back', (select count(*) from talk where state = 'not_now'),
    'followUps', public.outreach_followups_due(p_user),
    'ready', (select count(*) from ready),
    'fresh', (select count(*) from ready where draft_at > coalesce(p_since, '-infinity')),
    -- The newest three, for the morning email.
    'drafts', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'person', x.person_name, 'subject', x.draft_subject) order by x.draft_at desc)
      from (select * from ready order by draft_at desc limit 3) x), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'person', x.person_name,
        'kind', case when x.state = 'replied' then 'reply' else 'back' end, 'replyId', x.reply_id,
        'text', left(coalesce(x.body, ''), 300), 'at', coalesce(x.return_at, x.received_at)) order by x.state desc, x.received_at desc)
      from (select * from talk order by state desc, received_at desc limit 5) x), '[]'::jsonb))
$$;

-- What the Email agent's week came to: first emails sent, people who wrote back, customers won and what the founder
-- said they are worth, one sum per currency.
create function public.outreach_week_for(p_user uuid, p_since timestamptz) returns jsonb
    language sql stable security definer
    set search_path to 'public'
    as $$
  select jsonb_build_object(
    'sent', (select count(*) from public.outreach_messages where user_id = p_user and kind = 'first' and status = 'sent' and sent_at > p_since),
    'replied', (select count(distinct i.person_id) from public.outreach_inbox i
      where i.user_id = p_user and i.event = 'reply' and i.kind = 'reply' and i.status = 'done' and i.received_at > p_since),
    'won', (select count(*) from public.outreach_people where user_id = p_user and won_at > p_since),
    'earned', (select coalesce(jsonb_agg(jsonb_build_object('currency', e.won_currency, 'cents', e.cents) order by e.cents desc), '[]'::jsonb)
      from (select won_currency, sum(won_cents)::bigint as cents from public.outreach_people
        where user_id = p_user and won_at > p_since and won_cents is not null group by won_currency) e))
$$;
revoke all on function public.outreach_week_for(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.outreach_week_for(uuid, timestamptz) to service_role;
