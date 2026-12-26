-- 20270222060000: numbers and learning (cold outreach spec 07). The Email agent's Numbers tab shows, per zone, what came
-- of the first emails sent in a window; the radar gives a zone more turns when its people write back, and fewer when
-- nobody does or the founder keeps saying Not a fit. Code only, no model; no zone is ever switched off by Ferreto.

begin;

-- One founder's results per zone. A cohort: the people whose first email went out since `p_since`, and what came of
-- them so far. Not a fit counts the picks made since then. A zone removed since is one row with a null zone.
create or replace function public.outreach_zone_results(p_user uuid, p_since timestamptz)
returns table (zone_id uuid, found integer, sent integer, replied integer, said_no integer, bounced integer,
  not_fit integer, wrong_kind integer, too_big integer, wrong_place integer, other integer,
  sure_sent integer, sure_bounced integer, unclear_sent integer, unclear_bounced integer)
language sql stable security definer set search_path to 'public'
as $$
  with firsts as (
    select p.zone_id, p.state, p.replied_at, p.email_label
    from public.outreach_messages m
    join public.outreach_people p on p.id = m.person_id
    where m.user_id = p_user and m.kind = 'first' and m.status = 'sent' and m.sent_at >= p_since
  ), sent as (
    select f.zone_id, count(*)::int as sent,
      count(*) filter (where f.replied_at is not null)::int as replied,
      count(*) filter (where f.state = 'declined')::int as said_no,
      count(*) filter (where f.state = 'bounced')::int as bounced,
      count(*) filter (where f.email_label = 'sure')::int as sure_sent,
      count(*) filter (where f.email_label = 'sure' and f.state = 'bounced')::int as sure_bounced,
      count(*) filter (where f.email_label is distinct from 'sure')::int as unclear_sent,
      count(*) filter (where f.email_label is distinct from 'sure' and f.state = 'bounced')::int as unclear_bounced
    from firsts f group by f.zone_id
  ), picked as (
    select p.zone_id,
      count(*) filter (where p.email is not null and p.state <> 'dropped' and p.created_at >= p_since)::int as found,
      count(*) filter (where p.state = 'not_fit' and p.updated_at >= p_since)::int as not_fit,
      count(*) filter (where p.state = 'not_fit' and p.updated_at >= p_since and p.not_fit_reason = 'wrong_kind')::int as wrong_kind,
      count(*) filter (where p.state = 'not_fit' and p.updated_at >= p_since and p.not_fit_reason = 'too_big')::int as too_big,
      count(*) filter (where p.state = 'not_fit' and p.updated_at >= p_since and p.not_fit_reason = 'wrong_place')::int as wrong_place,
      count(*) filter (where p.state = 'not_fit' and p.updated_at >= p_since
        and coalesce(p.not_fit_reason, 'other') = 'other')::int as other
    from public.outreach_people p where p.user_id = p_user group by p.zone_id
  ), keys as (
    select sent.zone_id from sent union select picked.zone_id from picked
  )
  select keys.zone_id, coalesce(k.found, 0), coalesce(s.sent, 0), coalesce(s.replied, 0),
    coalesce(s.said_no, 0), coalesce(s.bounced, 0), coalesce(k.not_fit, 0), coalesce(k.wrong_kind, 0),
    coalesce(k.too_big, 0), coalesce(k.wrong_place, 0), coalesce(k.other, 0), coalesce(s.sure_sent, 0),
    coalesce(s.sure_bounced, 0), coalesce(s.unclear_sent, 0), coalesce(s.unclear_bounced, 0)
  from keys
  left join sent s on s.zone_id is not distinct from keys.zone_id
  left join picked k on k.zone_id is not distinct from keys.zone_id
$$;
revoke all on function public.outreach_zone_results(uuid, timestamptz) from public, anon, authenticated;

-- How many turns each zone gets in a radar run, from the last 60 days (spec 07 §3). 2 is the default; 1 when the founder
-- keeps saying Not a fit (10 or more, half of what they decided on) or 30 emails got no reply; 3 when 20 or more emails
-- got 2 or more replies at one and a half times the founder's own rate. Never 0: a quiet zone still gets looked at.
create or replace function public.outreach_zone_weights(p_user uuid)
returns table (zone_id uuid, weight integer)
language sql stable security definer set search_path to 'public'
as $$
  with r as (
    select * from public.outreach_zone_results(p_user, now() - interval '60 days')
  ), t as (
    select sum(r.sent) as sent, sum(r.replied) as replied from r
  )
  select z.id, case
    when coalesce(r.not_fit, 0) >= 10 and coalesce(r.not_fit, 0) * 2 >= coalesce(r.sent, 0) + coalesce(r.not_fit, 0) then 1
    when coalesce(r.sent, 0) >= 30 and coalesce(r.replied, 0) = 0 then 1
    when coalesce(r.sent, 0) >= 20 and coalesce(r.replied, 0) >= 2 and t.replied > 0
      and r.replied::numeric / r.sent >= 1.5 * t.replied / t.sent then 3
    else 2 end
  from public.outreach_zones z
  cross join t
  left join r on r.zone_id = z.id
  where z.user_id = p_user
$$;
revoke all on function public.outreach_zone_weights(uuid) from public, anon, authenticated;
grant execute on function public.outreach_zone_weights(uuid) to service_role;

-- The Numbers tab, for the signed-in founder: the last `p_days` days (30), or every email ever sent (0).
create or replace function public.outreach_numbers(p_days integer)
returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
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

  return jsonb_build_object('days', p_days, 'zones', v_zones, 'total', v_total);
end;
$$;
revoke all on function public.outreach_numbers(integer) from public, anon;
grant execute on function public.outreach_numbers(integer) to authenticated;

commit;
