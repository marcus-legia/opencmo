-- A follow-up was one fixed sentence for everybody. Each one is now written ahead for the person it goes to, with one
-- new thing from their website, and waits on the Follow-ups tab for the founder to read and send. When there is nothing
-- new to say the short sentence stays.
--
-- Written by the same free job as the first email (`outreach_draft`, `{"follow_ups": true}`): no credits.

alter table public.outreach_people
  -- The follow-up `followup_draft` was written for. Set with an empty draft when there was nothing new to say, so the
  -- same website is not read again every hour.
  add column followup_draft_step smallint,
  add column followup_draft text,
  add constraint outreach_people_followup_draft_step_check check (followup_draft_step between 1 and 2),
  add constraint outreach_people_followup_draft_check check (char_length(followup_draft) between 1 and 5000),
  add constraint outreach_people_followup_draft_whole check (followup_draft is null or followup_draft_step is not null);

-- Whose follow-up is written now: due within two hours, or due already and not sent. After a week it is left alone.
create function public.outreach_followup_targets(p_user uuid default null, p_limit integer default 10)
returns table (user_id uuid, person_id uuid, name text, site text, person_name text, zone text, step smallint)
    language sql stable security definer
    set search_path to 'public'
    as $$
  select p.user_id, p.id, p.name, p.site, p.person_name, z.who, (p.followups + 1)::smallint
  from public.outreach_people p
  left join public.outreach_zones z on z.id = p.zone_id
  where p.state = 'sent' and p.followups < 2
    and p.next_followup_at between now() - interval '7 days' and now() + interval '2 hours'
    and p.followup_draft_step is distinct from p.followups + 1
    and (p_user is null or p.user_id = p_user)
    -- Nothing can be sent without a mailbox, and nothing goes to someone whose reply is not sorted yet.
    and exists (select 1 from public.outreach_mailboxes m where m.user_id = p.user_id and m.disconnected_at is null)
    and not exists (select 1 from public.outreach_inbox i where i.person_id = p.id and i.event = 'reply'
      and i.status in ('pending', 'failed'))
  order by p.next_followup_at, p.id
  limit greatest(1, least(coalesce(p_limit, 10), 1000));
$$;
revoke all on function public.outreach_followup_targets(uuid, integer) from public, anon, authenticated;
grant execute on function public.outreach_followup_targets(uuid, integer) to service_role;

-- Every hour: one run for each founder with a follow-up to write. Returns how many were queued.
create function public.outreach_followups_start() returns integer
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare
  v_user uuid;
  v_started integer := 0;
begin
  for v_user in select distinct t.user_id from public.outreach_followup_targets(null, 1000) t loop
    continue when not public.cmo_paid(v_user) or public.cmo_paused(v_user);
    begin
      perform public.cmo_enqueue(v_user, 'outreach_draft', '{"follow_ups": true}'::jsonb);
      v_started := v_started + 1;
    exception when sqlstate 'P0001' then
      null; -- Today's limit: the next hour or day writes them, and the short sentence is there meanwhile.
    end;
  end loop;
  return v_started;
end;
$$;
revoke all on function public.outreach_followups_start() from public, anon, authenticated;
grant execute on function public.outreach_followups_start() to service_role;

-- An empty body says there was nothing new. False when they wrote back or the follow-up went out meanwhile.
create function public.outreach_followup_save(p_user uuid, p_person uuid, p_step integer, p_body text) returns boolean
    language plpgsql security definer
    set search_path to 'public'
    as $$
begin
  if char_length(btrim(p_body)) > 5000 then
    raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;
  update public.outreach_people
  set followup_draft_step = p_step, followup_draft = nullif(btrim(p_body), '')
  where id = p_person and user_id = p_user and state = 'sent' and followups + 1 = p_step;
  return found;
end;
$$;
revoke all on function public.outreach_followup_save(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.outreach_followup_save(uuid, uuid, integer, text) to service_role;
