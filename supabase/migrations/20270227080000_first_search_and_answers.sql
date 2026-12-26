-- Two gaps found by walking the whole product as a new customer (2026-12-26).
--
-- 1. The free first search of an account that never paid ran once from onboarding. When it failed (a source down for a
--    minute), nothing ever started it again: the account stayed empty while the app said the search tries again.
-- 2. An address that bounced for another founder is on a shared list. Someone who writes back from it could not be
--    answered: "That address does not exist".
--
-- `outreach_reply_begin` is patched from the live definition, not copied, so it keeps whatever an earlier migration
-- changed in it.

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

  -- A first free search that failed runs again: an hour after each of the first two failures, then once a day. Seven
  -- tries in all, because nobody paid for them. `outreach_radar_preview` still gives one finished look per account.
  for v_user in
    select s.user_id from public.outreach_settings s
    cross join lateral (
      select count(*) as tries, max(coalesce(t.finished_at, t.created_at)) as last_at from public.tasks t
      where t.user_id = s.user_id and t.kind = 'outreach_radar' and t.payload ->> 'preview' = 'true'
    ) past
    where s.enabled and s.status = 'failed' and s.preview_at is null and s.last_run_on is null
      and past.tries between 1 and 6
      and past.last_at < now() - case when past.tries < 3 then interval '1 hour' else interval '1 day' end
      and not public.cmo_paid(s.user_id) and not public.cmo_paused(s.user_id)
    order by past.last_at, s.user_id
    limit greatest(0, least(coalesce(p_limit, 50), 500) - v_started)
  loop
    if public.outreach_radar_preview(v_user) is not null then
      v_started := v_started + 1;
    end if;
  end loop;
  return v_started;
end;
$$;
revoke all on function public.outreach_radar_enqueue_due(integer) from public, anon, authenticated;
grant execute on function public.outreach_radar_enqueue_due(integer) to service_role;

create or replace function pg_temp.patch(p_name text, p_from text, p_to text) returns void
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

-- A follow-up is still a cold email: never to a dead address.
select pg_temp.patch('outreach_reply_begin',
  'if exists (select 1 from public.email_invalid_addresses where email = v_first.to_email) then',
  $p$if p_kind = 'follow_up' and exists (select 1 from public.email_invalid_addresses where email = v_first.to_email) then$p$);
-- An answer goes to the address they just wrote from: that mail proves the address works, whatever the list says.
select pg_temp.patch('outreach_reply_begin',
  $p$    if exists (select 1 from public.email_invalid_addresses where email = v_to) then
      raise exception 'That address does not exist: mail to it comes back.' using errcode = '22023';
    end if;
$p$, '');

drop function pg_temp.patch(text, text, text);
