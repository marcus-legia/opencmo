-- The people book (2026-12-26): everyone the founder deals with in one list, whoever found them, for the People tab and
-- for the founder's own Claude (packages/mcp-server, group `customers`).
--
--   1. A business the founder adds: a website or an address. Ferreto finds the address, checks it and writes the first email.
--   2. A search the founder asks for, beside the radar's own morning.
--   3. The book: the list, what comes next with each person, and "may I write to this address?".
--
-- Nothing here sends an email or lifts a block.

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

-- 1. A business the founder adds -------------------------------------------------------------------------------------------

-- `checking`: added by the founder, the address not found or not checked yet. A state of its own, so the morning's search,
-- the first emails and the Drafts tab leave them alone until there is an address to write to.
alter table public.outreach_people drop constraint outreach_people_state_check;
alter table public.outreach_people add constraint outreach_people_state_check check (state in ('unchecked', 'waiting',
  'set_aside', 'dropped', 'sent', 'skipped', 'not_fit', 'replied', 'not_now', 'won', 'declined', 'bounced', 'done', 'checking'));
-- `founder` is not a way of searching, so it stays out of `outreach_sources()` and no zone can use it.
alter table public.outreach_people drop constraint outreach_people_source_check;
alter table public.outreach_people add constraint outreach_people_source_check
  check (source = 'founder' or public.outreach_source_ok(source));
create index outreach_people_checking_idx on public.outreach_people (user_id, created_at) where state = 'checking';

-- One address found and checked, and a first email written. No price label: it is quoted before every add.
insert into public.work_prices (kind, price, label, unit, sort, provisional) values ('outreach_added', 50, null, null, null, true)
on conflict (kind) do nothing;
-- The list a database without prices is filled with.
select pg_temp.patch('credits_to_units', $p$('outreach_reply', 0, null, null, null, false);$p$,
  $p$('outreach_reply', 0, null, null, null, false),
    ('outreach_added', 50, null, null, null, true);$p$);

/** Mailbox providers anyone can use: two people on one of these have nothing to do with each other. */
create function public.outreach_free_mail(p_domain text) returns boolean
language sql immutable set search_path to '' as $$
  select p_domain ~ '^((gmail|googlemail|outlook|hotmail|live|msn|proton|protonmail|icloud|me|mac|yahoo|ymail|aol|fastmail|hey|pm|duck|gmx|btinternet|comcast|verizon|sky|virginmedia|talktalk)\.(com|net|me|ch|de|fr|co\.uk|uk)|hotmail\.[a-z.]+|yahoo\.[a-z.]+|outlook\.[a-z.]+)$'
$$;
revoke all on function public.outreach_free_mail(text) from public, anon, authenticated;
grant execute on function public.outreach_free_mail(text) to service_role;

/** "https://www.Acme.com/about?x=1" → "acme.com"; null when it is not a website. */
create function public.outreach_site_clean(p_text text) returns text
language sql immutable set search_path to '' as $$
  select case when s ~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' and char_length(s) <= 253 then s end
  from (select regexp_replace(regexp_replace(lower(btrim(coalesce(p_text, ''))), '^(https?://)?(www\.)?', ''), '[/?#:].*$', '') as s) x
$$;
revoke all on function public.outreach_site_clean(text) from public, anon, authenticated;
grant execute on function public.outreach_site_clean(text) to service_role;

/** Queue the check of everyone added and not in a run yet; null when there is nobody. Raises when the credits are short. */
create function public.outreach_added_start(p_user uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare
  v_task uuid := gen_random_uuid();
  v_ids uuid[];
  v_hold int;
begin
  -- The account's lock first (as every other flow that moves credits), so two adds at once never hold twice for one person.
  perform public.lock_credit_owner(p_user);
  if public.cmo_paused(p_user) then return null; end if;
  select array_agg(id) into v_ids from (
    select id from public.outreach_people where user_id = p_user and state = 'checking' and task_id is null
    order by created_at limit 50 for update) x;
  if v_ids is null then return null; end if;
  v_hold := public.credit_hold(p_user, 'outreach_radar', v_task, cardinality(v_ids) * public.work_price('outreach_added'),
    'People you added');
  insert into public.tasks (id, user_id, kind, payload, status, request_id)
  values (v_task, p_user, 'outreach_radar',
    jsonb_build_object('mode', 'added', 'need', cardinality(v_ids), 'held', v_hold), 'queued', gen_random_uuid());
  update public.outreach_people set task_id = v_task where id = any (v_ids);
  return v_task;
end;
$$;
revoke all on function public.outreach_added_start(uuid) from public, anon, authenticated;
grant execute on function public.outreach_added_start(uuid) to service_role;

/**
 * Up to 50 businesses, each `{website, email, name, person, note}` with a website or an address on their own domain. Says what
 * became of each: added, already (with what they are to the founder now), blocked, bad_address, needs_website or invalid.
 */
create function public.outreach_people_add(p_people jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
  v_item jsonb;
  v_site text;
  v_email text;
  v_domain text;
  v_status text;
  v_same public.outreach_people;
  v_id uuid;
  v_today int;
  v_added int := 0;
  v_out jsonb := '[]'::jsonb;
  v_task uuid;
begin
  if not public.cmo_paid(v_user) then
    perform public.cmo_plan_required();
  end if;
  if jsonb_typeof(p_people) is distinct from 'array' or jsonb_array_length(p_people) not between 1 and 50 then
    raise exception 'Add 1 to 50 businesses at a time.' using errcode = '22023';
  end if;
  perform public.lock_credit_owner(v_user);
  select count(*) into v_today from public.outreach_people
  where user_id = v_user and source = 'founder' and created_at > now() - interval '1 day';

  for v_item in select value from jsonb_array_elements(p_people) loop
    v_email := nullif(lower(btrim(coalesce(v_item->>'email', ''))), '');
    v_site := public.outreach_site_clean(v_item->>'website');
    v_domain := split_part(v_email, '@', 2);
    v_same := null;
    v_id := null;
    v_status := null;
    if v_email is not null and (v_email !~ '^[a-z0-9._%+''-]+@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' or char_length(v_email) > 254) then
      v_status := 'invalid';
    elsif nullif(btrim(coalesce(v_item->>'website', '')), '') is not null and v_site is null then
      v_status := 'invalid';
    elsif v_site is null and v_email is null then
      v_status := 'invalid';
    elsif v_site is null and public.outreach_free_mail(v_domain) then
      v_status := 'needs_website';
    else
      v_site := coalesce(v_site, public.outreach_site_clean(v_domain));
      if exists (select 1 from public.outreach_blocks where user_id = v_user and value in (v_site, v_email, v_domain)) then
        v_status := 'blocked';
      else
        -- The same business, or the same address under another website. Someone without an address that works is not kept
        -- from trying again.
        select * into v_same from public.outreach_people
        where user_id = v_user and (site in (v_site, 'www.' || v_site) or (email = v_email and state <> 'dropped'))
        order by (state = 'dropped'), created_at limit 1;
        if v_same.id is not null and v_same.state <> 'dropped' then
          v_status := 'already';
        elsif v_email is not null and exists (select 1 from public.email_invalid_addresses where email = v_email) then
          v_status := 'bad_address';
        elsif v_today + v_added >= 200 then
          v_status := 'later';
        else
          insert into public.outreach_people as p (user_id, source, site, name, person_name, signal, email, email_label, email_source, state, fit)
          values (v_user, 'founder', coalesce(v_same.site, v_site), left(btrim(coalesce(v_item->>'name', '')), 200),
            nullif(left(btrim(coalesce(v_item->>'person', '')), 120), ''), left(btrim(coalesce(v_item->>'note', '')), 300),
            v_email, case when v_email is not null then 'unclear' end, case when v_email is not null then 'you added it' else '' end,
            -- The founder picked them: Ferreto's own check of the fit never sets them aside.
            'checking', 'yes')
          on conflict (user_id, site) do update set source = 'founder', zone_id = null, task_id = null,
            name = coalesce(nullif(excluded.name, ''), p.name), person_name = coalesce(excluded.person_name, p.person_name),
            signal = excluded.signal, source_url = null, email = excluded.email, email_label = excluded.email_label,
            email_source = excluded.email_source, verify = null, backups = '[]'::jsonb, checked_at = null, state = 'checking',
            drop_reason = null, fit = 'yes', fit_reason = null, updated_at = now()
          returning id into v_id;
          v_added := v_added + 1;
          v_status := 'added';
        end if;
      end if;
    end if;
    v_out := v_out || jsonb_build_object('input', left(coalesce(nullif(btrim(v_item->>'website'), ''), v_item->>'email', ''), 254),
      'site', v_site, 'status', v_status, 'id', coalesce(v_id, v_same.id), 'state', v_same.state);
  end loop;
  if v_added > 0 then
    v_task := public.outreach_added_start(v_user);
  end if;
  return jsonb_build_object('people', v_out, 'added', v_added, 'task', v_task);
end;
$$;
revoke all on function public.outreach_people_add(jsonb) from public, anon;
grant execute on function public.outreach_people_add(jsonb) to authenticated, service_role;

/** The hourly clock: people whose check never started (a pause, no credits) or was given back start again, for a week. */
create function public.outreach_added_sweep(p_limit integer default 50) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare
  v_user uuid;
  v_started int := 0;
begin
  update public.outreach_people set state = 'dropped', email = null, email_label = null, updated_at = now(),
    drop_reason = 'could not be checked'
  where state = 'checking' and task_id is null and updated_at < now() - interval '7 days';
  for v_user in
    select p.user_id from public.outreach_people p
    where p.state = 'checking' and p.task_id is null and public.cmo_paid(p.user_id) and not public.cmo_paused(p.user_id)
    group by p.user_id order by min(p.created_at) limit greatest(1, least(coalesce(p_limit, 50), 500))
  loop
    begin
      if public.outreach_added_start(v_user) is not null then v_started := v_started + 1; end if;
    exception when sqlstate 'P0402' then
      null; -- they wait for the next top-up
    end;
  end loop;
  return v_started;
end;
$$;
revoke all on function public.outreach_added_sweep(integer) from public, anon, authenticated;
grant execute on function public.outreach_added_sweep(integer) to service_role;
select pg_temp.patch('outreach_radar_enqueue_due', E'  return v_started;\n', E'  perform public.outreach_added_sweep(p_limit);\n  return v_started;\n');

-- 2. A search the founder asks for -------------------------------------------------------------------------------------------

/** What a search and an added business can cost at most, in thousandths of a credit. */
create function public.outreach_book_prices() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('search', public.outreach_radar_price(), 'add', public.work_price('outreach_added'))
$$;
revoke all on function public.outreach_book_prices() from public, anon;
grant execute on function public.outreach_book_prices() to authenticated, service_role;

/** The same search as every morning's, now. The morning's own still runs. */
create function public.outreach_search_now(p_need integer) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
  v_settings public.outreach_settings;
  v_task uuid := gen_random_uuid();
  v_hold int;
begin
  if not public.cmo_paid(v_user) then
    perform public.cmo_plan_required();
  end if;
  if p_need is null or p_need not between 1 and 25 then
    raise exception 'Search for 1 to 25 businesses at a time.' using errcode = '22023';
  end if;
  select * into v_settings from public.outreach_settings where user_id = v_user for update;
  if not found or not exists (select 1 from public.outreach_zones where user_id = v_user and enabled) then
    raise exception 'Choose who to look for on the Radar tab first.' using errcode = 'P0001';
  end if;
  if public.cmo_paused(v_user) then
    raise exception 'Ferreto is paused. Start it again in Settings, then search.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.tasks where user_id = v_user and kind = 'outreach_radar' and status in ('queued', 'running')
      and coalesce(payload->>'mode', '') <> 'added') then
    raise exception 'A search is already running. It can take up to half an hour.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.tasks where user_id = v_user and kind = 'outreach_radar' and payload->>'mode' = 'now'
      and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Five extra searches a day is the most. The next one starts on its own tomorrow morning.' using errcode = 'P0001';
  end if;
  v_hold := public.credit_hold(v_user, 'outreach_radar', v_task, p_need * public.outreach_radar_price(), 'Outreach radar');
  insert into public.tasks (id, user_id, kind, payload, status, request_id)
  values (v_task, v_user, 'outreach_radar', jsonb_build_object('mode', 'now', 'need', p_need, 'held', v_hold), 'queued', gen_random_uuid());
  -- A radar switched off stays off: this one search runs, the mornings do not.
  update public.outreach_settings set status = 'running', status_detail = jsonb_build_object('need', p_need, 'found', 0), updated_at = now()
  where user_id = v_user and enabled;
  return v_task;
end;
$$;
revoke all on function public.outreach_search_now(integer) from public, anon;
grant execute on function public.outreach_search_now(integer) to authenticated, service_role;

-- The check of added people is a radar run that searches nothing: its price is its own, and the radar's status line is not its to
-- change.
select pg_temp.patch('outreach_radar_finish', 'v_billed * public.outreach_radar_price()',
  $p$v_billed * case when v_task.payload->>'mode' = 'added' then public.work_price('outreach_added') else public.outreach_radar_price() end$p$);
-- Someone still `checking` has only the address the founder typed: nothing was done for them yet.
select pg_temp.patch('outreach_radar_finish', $p$state <> 'dropped' and billed_task is null$p$,
  $p$state not in ('dropped', 'checking') and billed_task is null$p$);
select pg_temp.patch('outreach_radar_finish', $p$  where user_id = v_task.user_id and status <> 'off';$p$,
  $p$  where user_id = v_task.user_id and status <> 'off' and coalesce(v_task.payload->>'mode', '') <> 'added';
  -- Added people this run could not check (the checker was down) wait for the next one.
  update public.outreach_people set task_id = null where task_id = p_task and state = 'checking';$p$);
select pg_temp.patch('outreach_person_save', E'    updated_at = now()\n  where user_id = v_task.user_id;',
  E'    updated_at = now()\n  where user_id = v_task.user_id and coalesce(v_task.payload->>''mode'', '''') <> ''added'';');
select pg_temp.patch('tasks_outreach_radar_end', $p$where user_id = new.user_id and status = 'running';$p$,
  $p$where user_id = new.user_id and status = 'running' and coalesce(new.payload->>'mode', '') <> 'added';
    update public.outreach_people set task_id = null where task_id = new.id and state = 'checking';$p$);

-- 3. The book ------------------------------------------------------------------------------------------------------------------

-- The book looks up each person's messages; the indexes there were for one kind of message or one mailbox.
create index outreach_messages_person_idx on public.outreach_messages (person_id, created_at);

/**
 * Everyone, each with the one thing that comes next (`stage`), the founder's work first. How the radar found someone is never
 * in it (owner, 2026-12-22): only `added`, which says the founder put them there.
 */
create function public.outreach_book_rows(p_user uuid) returns table (
  id uuid, name text, site text, person text, email text, stage text, turn integer, next_on timestamptz, last_at timestamptz,
  last_by text, said text, about text, why text, subject text, note text, added boolean, won_cents bigint, won_currency text, sort_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  with base as (
    select p.*, m.at as wrote_at, m.answered_at, r.received_at as heard_at, r.body as heard
    from public.outreach_people p
    left join lateral (select max(coalesce(x.sent_at, x.created_at)) as at,
        max(x.created_at) filter (where x.kind = 'answer') as answered_at
      from public.outreach_messages x where x.person_id = p.id and x.status in ('sending', 'sent', 'unknown')) m on true
    left join lateral (select i.received_at, i.body from public.outreach_inbox i
      where i.person_id = p.id and i.event = 'reply' and i.status = 'done' and i.kind in ('reply', 'no')
      order by i.received_at desc limit 1) r on true
    -- Websites the radar read and found no address on are not people; one the founder added is, so they see what happened.
    where p.user_id = p_user and (p.state <> 'dropped' or p.source = 'founder')
  ), staged as (
    select b.*, case
      when b.state = 'replied' and b.heard_at > coalesce(b.answered_at, '-infinity') then 'answer'
      when b.state = 'replied' then 'talking'
      when b.state = 'not_now' and b.return_at <= now() then 'back'
      when b.state = 'not_now' then 'later'
      when b.state = 'sent' and b.followups < 2 and b.next_followup_at <= now() then 'follow_up'
      when b.state = 'waiting' and b.draft_at is not null then 'ready'
      when b.state = 'waiting' then 'writing'
      when b.state in ('unchecked', 'checking') then 'checking'
      when b.state = 'dropped' then 'no_address'
      when b.state = 'done' then 'closed'
      else b.state end as stage
    from base b
  )
  select s.id, coalesce(nullif(s.name, ''), s.site), s.site, s.person_name, s.email, s.stage,
    case s.stage when 'answer' then 1 when 'back' then 2 when 'follow_up' then 3 when 'ready' then 4 end,
    case s.stage when 'back' then s.return_at when 'later' then s.return_at when 'follow_up' then s.next_followup_at when 'sent' then s.next_followup_at end,
    greatest(s.wrote_at, s.heard_at), case when s.heard_at is not null and s.heard_at >= coalesce(s.wrote_at, '-infinity') then 'them'
      when s.wrote_at is not null then 'you' end,
    left(s.heard, 300), s.about, s.why, s.draft_subject, case when s.source = 'founder' then nullif(s.signal, '') end, s.source = 'founder',
    s.won_cents, s.won_currency, coalesce(greatest(s.wrote_at, s.heard_at), s.created_at)
  from staged s
$$;
revoke all on function public.outreach_book_rows(uuid) from public, anon, authenticated;
grant execute on function public.outreach_book_rows(uuid) to service_role;

/**
 * One page of the book. `p_view`: todo (the founder's turn), open (in touch, or on the way), won, closed, or all. `open` false is
 * demo mode: the list is behind the first top-up, not empty.
 */
create function public.outreach_book(p_view text default 'all', p_query text default null, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
  v_like text;
  v_out jsonb;
begin
  if p_view is null or p_view not in ('all', 'todo', 'open', 'won', 'closed') then
    raise exception 'Choose all, todo, open, won or closed.' using errcode = '22023';
  end if;
  if not public.cmo_paid(v_user) then
    return jsonb_build_object('open', false, 'people', '[]'::jsonb, 'total', 0, 'counts', '{}'::jsonb, 'searching', false);
  end if;
  if nullif(btrim(coalesce(p_query, '')), '') is not null then
    v_like := '%' || replace(replace(replace(left(btrim(p_query), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  with book as materialized (
    select b.*, case when b.turn is not null then 'todo' when b.stage in ('sent', 'talking', 'later', 'writing', 'checking') then 'open'
      when b.stage = 'won' then 'won' else 'closed' end as part
    from public.outreach_book_rows(v_user) b
    where v_like is null or b.name ilike v_like or b.site ilike v_like or b.email ilike v_like or b.person ilike v_like
  ), page as (
    select * from book where p_view = 'all' or part = p_view
    order by turn nulls last, case when turn is null then case part when 'open' then 1 when 'won' then 2 else 3 end end, sort_at desc, id
    limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, least(coalesce(p_offset, 0), 100000))
  )
  select jsonb_build_object('open', true,
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'sort_at' - 'part'
      order by p.turn nulls last, case when p.turn is null then case p.part when 'open' then 1 when 'won' then 2 else 3 end end, p.sort_at desc, p.id) from page p), '[]'::jsonb),
    'total', (select count(*) from book where p_view = 'all' or part = p_view),
    'counts', (select jsonb_build_object('all', count(*), 'todo', count(*) filter (where part = 'todo'), 'open', count(*) filter (where part = 'open'),
      'won', count(*) filter (where part = 'won'), 'closed', count(*) filter (where part = 'closed')) from book),
    'searching', exists (select 1 from public.tasks where user_id = v_user and kind = 'outreach_radar' and status in ('queued', 'running')
      and coalesce(payload->>'mode', '') <> 'added'))
  into v_out;
  return v_out;
end;
$$;
revoke all on function public.outreach_book(text, text, integer, integer) from public, anon;
grant execute on function public.outreach_book(text, text, integer, integer) to authenticated, service_role;

/** One person: their row of the book, the draft, and everything said both ways, oldest first. `p_who`: an id, a website or an address. */
create function public.outreach_book_person(p_who text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
  v_who text := lower(btrim(coalesce(p_who, '')));
  v_site text := public.outreach_site_clean(p_who);
  v_id uuid;
begin
  if not public.cmo_paid(v_user) then
    perform public.cmo_plan_required();
  end if;
  select p.id into v_id from public.outreach_people p
  where p.user_id = v_user and (p.state <> 'dropped' or p.source = 'founder')
    and (p.id::text = v_who or p.email = v_who or p.site in (v_site, 'www.' || v_site))
  order by p.created_at limit 1;
  if v_id is null then return null; end if;
  return (select to_jsonb(b) - 'sort_at' from public.outreach_book_rows(v_user) b where b.id = v_id)
    || (select jsonb_build_object('draft', case when p.draft_subject is not null and p.state in ('waiting', 'unchecked')
        then jsonb_build_object('subject', p.draft_subject, 'body', p.draft_body) end) from public.outreach_people p where p.id = v_id)
    || jsonb_build_object('history', coalesce((select jsonb_agg(jsonb_build_object('at', h.at, 'by', h.by, 'kind', h.kind, 'text', h.text) order by h.at)
      from (
        select coalesce(m.sent_at, m.created_at) as at, 'you' as by, m.kind, m.body as text from public.outreach_messages m
        where m.person_id = v_id and m.status in ('sending', 'sent', 'unknown')
        union all
        select i.received_at, 'them', case i.event when 'reply' then coalesce(i.kind, 'reply') else i.event end, i.body from public.outreach_inbox i
        where i.person_id = v_id and i.status = 'done' and i.received_at is not null
        union all
        select p.created_at, 'ferreto', case when p.source = 'founder' then 'added' else 'found' end, null from public.outreach_people p where p.id = v_id
        union all
        select p.won_at, 'you', 'won', null from public.outreach_people p where p.id = v_id and p.won_at is not null
      ) h), '[]'::jsonb));
end;
$$;
revoke all on function public.outreach_book_person(text) from public, anon;
grant execute on function public.outreach_book_person(text) to authenticated, service_role;

/**
 * May the founder write to this address (or anyone at this website)? The first reason that holds wins, the hard ones first.
 * Someone Ferreto does not know is `unknown`, never `ok`. A colleague of someone who said no counts too: the no was the business's.
 */
create function public.outreach_contact_check(p_value text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
  v_value text := lower(btrim(coalesce(p_value, '')));
  v_email text;
  v_domain text;
  v_hit record;
  v_reason text;
begin
  if not public.cmo_paid(v_user) then
    perform public.cmo_plan_required();
  end if;
  if position('@' in v_value) > 0 then
    v_email := v_value;
    v_domain := public.outreach_site_clean(split_part(v_value, '@', 2));
  else
    v_domain := public.outreach_site_clean(v_value);
  end if;
  if v_domain is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'Give an email address or a website, like name@acme.com or acme.com.' using errcode = '22023';
  end if;
  select b.*, case b.stage when 'declined' then 2 when 'bounced' then 3 when 'later' then 4 when 'won' then 5
      when 'sent' then 6 when 'follow_up' then 6 when 'closed' then 6 when 'answer' then 7 when 'talking' then 7 when 'back' then 8 else 9 end as rank
  into v_hit from public.outreach_book_rows(v_user) b
  where ((v_email is not null and (b.email = v_email or exists (select 1 from public.outreach_messages m where m.person_id = b.id and m.to_email = v_email)))
      or (not public.outreach_free_mail(v_domain) and (regexp_replace(b.site, '^www\.', '') = v_domain or split_part(b.email, '@', 2) = v_domain)))
    -- A dead address says nothing about a colleague's.
    and (b.stage <> 'bounced' or v_email is null or b.email = v_email)
  order by rank, b.last_at desc nulls last limit 1;
  v_reason := case
    when exists (select 1 from public.outreach_blocks where user_id = v_user and value in (v_email, v_domain)) then 'blocked'
    when v_hit.rank = 2 then 'declined'
    when v_hit.rank = 3 or exists (select 1 from public.email_invalid_addresses where email = v_email) then 'bounced'
    when v_hit.rank = 4 then 'asked_to_wait'
    when v_hit.rank = 5 then 'customer'
    when v_hit.rank = 6 then 'contacted_recently'
    when v_hit.rank = 7 then 'in_conversation'
    when v_hit.id is not null then 'ok'
    else 'unknown' end;
  return jsonb_build_object('allowed', case when v_reason in ('ok', 'in_conversation') then true when v_reason = 'unknown' then null else false end,
    'reason', v_reason, 'come_back_on', case when v_reason = 'asked_to_wait' then v_hit.next_on end, 'last_contact', v_hit.last_at,
    'id', v_hit.id, 'name', v_hit.name);
end;
$$;
revoke all on function public.outreach_contact_check(text) from public, anon;
grant execute on function public.outreach_contact_check(text) to authenticated, service_role;

drop function pg_temp.patch(text, text, text);
