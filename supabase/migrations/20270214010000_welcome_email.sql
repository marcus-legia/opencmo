-- The welcome email (owner, 2026-12-01): one email the first time a founder signs in, in the shared email layout.
-- It rides on `email_log` like every other email, so a second sign-in, a retry or two tabs racing never send it twice.
--
-- Only a new account gets it: the profile must be less than a day old. Founders who signed up before this shipped
-- never get a late "welcome" on their next sign-in. A failed send deletes its row, so the next sign-in that day retries.

alter table public.email_log drop constraint email_log_kind_check;
alter table public.email_log add constraint email_log_kind_check
  check (kind = any (array['digest', 'weekly', 'push', 'expiring', 'welcome']));

alter table public.email_log drop constraint email_log_approval_ids_check;
alter table public.email_log add constraint email_log_approval_ids_check
  check (cardinality(approval_ids) <= 50 and (cardinality(approval_ids) >= 1 or kind = any (array['digest', 'weekly', 'welcome'])));

create unique index if not exists email_log_one_welcome on public.email_log (user_id) where kind = 'welcome';

create or replace function public.email_log_claim(p_user uuid, p_kind text, p_approval_ids uuid[], p_subject text default null, p_summary jsonb default null)
returns table(log_id uuid, approval_ids uuid[])
language plpgsql security definer
set search_path to 'public'
as $$
declare
  v_day date := (now() at time zone public.schedule_timezone(p_user))::date;
  v_ids uuid[];
  v_id uuid;
begin
  if p_kind not in ('digest', 'weekly', 'push', 'expiring', 'welcome') then
    raise exception 'Unknown email kind.' using errcode = '22023';
  end if;
  -- The expiring-card email is gone (wave 2): an old caller gets nothing to send, not an error.
  if p_kind = 'expiring' then
    return;
  end if;
  if p_summary is not null and (jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 4096) then
    raise exception 'An email summary is a small object.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_log:' || p_user::text, 0));
  if p_kind = 'welcome' then
    -- A new account only; `email_log_one_welcome` makes it once.
    if not exists (select 1 from public.profiles p where p.id = p_user and p.created_at > now() - interval '1 day') then
      return;
    end if;
    insert into public.email_log (user_id, kind, day, approval_ids, subject, summary)
    values (p_user, 'welcome', v_day, '{}', left(nullif(btrim(coalesce(p_subject, '')), ''), 200), p_summary)
    on conflict do nothing
    returning id into v_id;
    if v_id is null then
      return;
    end if;
    return query select v_id, '{}'::uuid[];
    return;
  end if;
  if p_kind in ('digest', 'weekly') and (
    exists (select 1 from public.notify_settings n where n.user_id = p_user and not n.email_digest)
    or exists (select 1 from public.profiles p where p.id = p_user and p.digest_days = 'off')
  ) then
    return;
  end if;
  -- Only the founder's own cards that still wait.
  select coalesce(array_agg(a.id order by a.created_at), '{}') into v_ids
  from public.approvals a
  where a.id = any(coalesce(p_approval_ids, '{}')) and a.user_id = p_user and a.status = 'waiting';
  if p_kind = 'push' then
    -- One push per card.
    select coalesce(array_agg(i order by i), '{}') into v_ids from unnest(v_ids) i
    where not exists (select 1 from public.email_log l
                      where l.user_id = p_user and l.kind = 'push' and l.status <> 'failed' and i = any(l.approval_ids));
    if cardinality(v_ids) = 0 then
      return;
    end if;
  end if;
  v_ids := v_ids[1:50];
  insert into public.email_log (user_id, kind, day, approval_ids, subject, summary)
  values (p_user, p_kind, v_day, v_ids, left(nullif(btrim(coalesce(p_subject, '')), ''), 200), p_summary)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    return;
  end if;
  return query select v_id, v_ids;
end;
$$;

create or replace function public.email_log_done(p_log uuid, p_provider_id text, p_error text)
returns void
language plpgsql security definer
set search_path to 'public'
as $$
begin
  if p_error is null then
    update public.email_log set status = 'sent', provider_id = left(p_provider_id, 100), sent_at = now() where id = p_log;
  else
    update public.email_log set status = 'failed', error = left(p_error, 500) where id = p_log;
    -- A failed digest frees its day; a failed welcome lets the next sign-in try again.
    delete from public.email_log where id = p_log and kind in ('digest', 'welcome');
  end if;
end;
$$;
