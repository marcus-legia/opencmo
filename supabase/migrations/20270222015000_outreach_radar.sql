-- 20270222015000: the outreach radar (cold outreach specs 01 and 02, owner 2026-12-22).
--
-- Every user's radar is their own: Ferreto reads the founder's business once and writes the kinds of customers it
-- sells to as zones; each day a worker task (`outreach_radar`) looks for that many new people in those zones, reads the
-- email on their website and checks it. What it finds is the founder's alone. The one shared table is
-- `email_invalid_addresses`: an address that does not exist is a fact, not anyone's list, and sharing it keeps every
-- founder's Gmail from bouncing on it (owner, 2026-12-22). It holds addresses only, never who found them.
--
-- The radar asks for no confirmation and shows no quote (owner, 2026-12-21): this is the agreed exception to "charge
-- before running". Credits still move only through credit_hold / credit_settle / credit_refund. The price per person
-- is not decided yet (pricing week), so `outreach_radar_price()` answers 0 until then.

begin;

-- Kinds ---------------------------------------------------------------------------------------------------------------

alter table public.tasks drop constraint tasks_kind_check;
alter table public.tasks add constraint tasks_kind_check check (kind in ('probe_media', 'generate', 'render_document',
  'render_stills', 'transcribe_media', 'transcribe_asset', 'capture_page', 'publish_media', 'look_check',
  'outreach_radar'));

-- `refresh_ingredients` (20270223030000) is here because production ran that migration first and may hold such runs.
alter table public.cmo_runs drop constraint cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind in ('onboard', 'plan_week', 'post_draft',
  'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory', 'review_week', 'write_caption',
  'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research', 'distill_ratings', 'repurpose_post',
  'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft', 'reddit_scan', 'refresh_ingredients',
  'outreach_zones'));

alter table public.credit_ledger drop constraint credit_ledger_ref_kind_check;
alter table public.credit_ledger add constraint credit_ledger_ref_kind_check check (ref_kind in ('job', 'job_fee',
  'generation', 'captions', 'caption_translation', 'agent_turn', 'cmo_run', 'work_order', 'credit_order',
  'outreach_radar'));

-- Rebuilt from 20270218020000 (their newest definitions); only `outreach_zones` is new. Reading the business to write
-- the zones is free: the founder never asked for it, so it cannot cost them.
create or replace function public.cmo_job_price(p_kind text) returns integer
  language sql immutable set search_path to ''
as $$
  select case p_kind when 'plan_week' then 1 when 'post_draft' then 1 when 'sales_scan' then 5
    when 'competitor_research' then 2 when 'pull_metrics' then 0 when 'summarize_memory' then 0 when 'review_week' then 0
    when 'write_caption' then 1 when 'write_video_brief' then 1 when 'publish_post' then 0 when 'niche_video_research' then 2
    when 'repurpose_post' then 1
    when 'photo_caption' then 1
    -- Included in the plan (wave 2); `cmo_enqueue` keeps it paid-only.
    when 'sales_reply_drafts' then 0
    -- The Composer's AI check (2026-11-25).
    when 'compose_check' then 1
    -- A Reddit post costs what a post costs: one draft, one community's rules read from the shared library.
    when 'reddit_draft' then 1
    -- Reading a community (2026-12-18): one listing and one rules read.
    when 'reddit_scan' then 1
    -- Reading the founder's business into outreach zones (2026-12-22): free, Ferreto starts it on its own.
    when 'outreach_zones' then 0
    else 0 end
$$;

create or replace function public.cmo_job_daily_limit(p_kind text) returns integer
  language sql immutable set search_path to ''
as $$
  select case p_kind when 'plan_week' then 5 when 'post_draft' then 20 when 'sales_scan' then 3
    when 'competitor_research' then 2 when 'pull_metrics' then 2 when 'summarize_memory' then 1 when 'review_week' then 1
    when 'write_caption' then 20 when 'publish_post' then 100
    -- cmo-review-3 2.2: one rating round a day (`cmo_rate_drafts`), with room for a retry.
    when 'distill_ratings' then 2
    when 'repurpose_post' then 20
    when 'sales_reply_drafts' then 5
    when 'compose_check' then 30
    -- The same cap as a post draft: the founder reads these one at a time either way.
    when 'reddit_draft' then 20
    -- A community's rules are fresh for a week, so there is no reason to read many a day.
    when 'reddit_scan' then 10
    -- The zones change when the website does; three a day covers a retry and an edit.
    when 'outreach_zones' then 3
    else 0 end
$$;

-- Tables --------------------------------------------------------------------------------------------------------------

-- One row per founder who has a radar. `status` is the one line the Radar tab shows (spec 01 §1).
create table public.outreach_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  -- 30 to start, the founder's to change; not a ceiling (owner, 2026-12-21).
  per_day integer not null default 30 check (per_day between 1 and 500),
  location text check (location is null or char_length(location) between 1 and 120),
  -- Set when the founder edits a zone: from then on Ferreto never rewrites the zones on its own.
  zones_edited_at timestamptz,
  last_run_on date,
  status text not null default 'idle'
    check (status in ('idle', 'reading', 'running', 'enough', 'waiting_for_you', 'no_credits', 'short', 'failed', 'off')),
  status_detail jsonb not null default '{}'::jsonb
    check (jsonb_typeof(status_detail) = 'object' and octet_length(status_detail::text) <= 4096),
  updated_at timestamptz not null default now()
);

create table public.outreach_zones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  who text not null check (char_length(who) between 1 and 120),
  why text not null default '' check (char_length(why) <= 300),
  source text not null check (source in ('maps', 'launches', 'hiring')),
  query text not null check (char_length(query) between 1 and 200),
  -- Null: the founder's location from `outreach_settings`.
  location text check (location is null or char_length(location) between 1 and 120),
  enabled boolean not null default true,
  added_by text not null default 'ferreto' check (added_by in ('ferreto', 'founder')),
  position smallint not null default 0 check (position between 0 and 11),
  created_at timestamptz not null default now()
);
create index outreach_zones_user_idx on public.outreach_zones (user_id, position);

-- One row per business or person the radar looked at, kept even when dropped so the radar never reads the same site
-- twice for the same founder. `site` is the registered domain.
create table public.outreach_people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  zone_id uuid references public.outreach_zones(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  source text not null check (source in ('maps', 'launches', 'hiring')),
  site text not null check (char_length(site) between 3 and 253 and site ~ '^[a-z0-9.-]+$'),
  name text not null default '' check (char_length(name) <= 200),
  source_url text check (source_url is null or (char_length(source_url) <= 2048 and source_url ~ '^https?://')),
  -- Why the radar saw them: the launch post's title, the job's title, the kind of place on Maps.
  signal text not null default '' check (char_length(signal) <= 300),
  -- Only the hiring source finds a person's name; the others leave it to the drafting step (spec 04).
  person_name text check (person_name is null or char_length(person_name) between 1 and 120),
  email text check (email is null or (char_length(email) <= 254 and email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  email_label text check (email_label in ('sure', 'unclear')),
  -- Where the address came from, in the founder's words: "on venue.com/contact", "guessed first.last".
  email_source text not null default '' check (char_length(email_source) <= 300),
  verify jsonb check (verify is null or (jsonb_typeof(verify) = 'object' and octet_length(verify::text) <= 8192)),
  backups jsonb not null default '[]'::jsonb check (jsonb_typeof(backups) = 'array' and octet_length(backups::text) <= 4096),
  checked_at timestamptz,
  state text not null check (state in ('unchecked', 'waiting', 'dropped', 'sent', 'skipped', 'not_fit')),
  drop_reason text check (drop_reason is null or char_length(drop_reason) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_people_one_site unique (user_id, site),
  constraint outreach_people_email_has_label check ((email is null) = (email_label is null)),
  constraint outreach_people_waiting_has_email check (state not in ('waiting', 'sent') or email is not null)
);
create index outreach_people_state_idx on public.outreach_people (user_id, state, created_at desc);
create index outreach_people_zone_idx on public.outreach_people (zone_id);
create index outreach_people_task_idx on public.outreach_people (task_id);

-- Shared by every founder (spec 02 §11): the address only, never who found it.
create table public.email_invalid_addresses (
  email text primary key check (char_length(email) <= 254 and email = lower(email)),
  reason text not null check (reason in ('reoon_invalid', 'bounced')),
  seen_at timestamptz not null default now()
);

alter table public.outreach_settings enable row level security;
alter table public.outreach_zones enable row level security;
alter table public.outreach_people enable row level security;
alter table public.email_invalid_addresses enable row level security;

create policy "read own outreach settings" on public.outreach_settings for select to authenticated
  using (user_id = (select auth.uid()));
create policy "read own outreach zones" on public.outreach_zones for select to authenticated
  using (user_id = (select auth.uid()));
create policy "read own outreach people" on public.outreach_people for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.outreach_settings, public.outreach_zones, public.outreach_people, public.email_invalid_addresses
  from anon, authenticated;
grant select on public.outreach_settings, public.outreach_zones, public.outreach_people to authenticated;
grant select, insert, update, delete on public.outreach_settings, public.outreach_zones, public.outreach_people,
  public.email_invalid_addresses to service_role;

-- Price and need ------------------------------------------------------------------------------------------------------

-- Credits per person found with an address to send to. 0 until the pricing week decides it (owner, 2026-12-21).
create or replace function public.outreach_radar_price() returns integer
  language sql immutable set search_path to ''
as $$ select 0 $$;
revoke all on function public.outreach_radar_price() from public, anon, authenticated;

-- People to find today (spec 01 §3): the founder's emails a day, less the people still waiting for them. Follow-ups
-- due come off too once they exist (spec 06); until then there are none.
create or replace function public.outreach_radar_need(p_user uuid) returns integer
  language sql stable security definer set search_path to 'public'
as $$
  select greatest(0, coalesce((select s.per_day from public.outreach_settings s where s.user_id = p_user), 30)
    - (select count(*)::int from public.outreach_people p where p.user_id = p_user and p.state in ('waiting', 'unchecked')))
$$;
revoke all on function public.outreach_radar_need(uuid) from public, anon, authenticated;

-- The founder's local date and hour, with UTC for a time zone Postgres does not know.
create or replace function public.outreach_local_now(p_user uuid) returns timestamp
  language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_tz text := coalesce((select timezone from public.profiles where id = p_user), 'UTC');
begin
  return now() at time zone v_tz;
exception when invalid_parameter_value then
  return now() at time zone 'UTC';
end;
$$;
revoke all on function public.outreach_local_now(uuid) from public, anon, authenticated;

-- The founder's side -------------------------------------------------------------------------------------------------

create or replace function public.outreach_settings_set(p_enabled boolean, p_per_day integer, p_location text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_location text := nullif(btrim(coalesce(p_location, '')), '');
begin
  if p_enabled is null or p_per_day is null or p_per_day not between 1 and 500 then
    raise exception 'Emails a day must be between 1 and 500.' using errcode = '22023';
  end if;
  if char_length(v_location) > 120 then
    raise exception 'The location is too long.' using errcode = '22023';
  end if;
  insert into public.outreach_settings as s (user_id, enabled, per_day, location, status)
  values (v_user, p_enabled, p_per_day, v_location, case when p_enabled then 'idle' else 'off' end)
  on conflict (user_id) do update set enabled = excluded.enabled, per_day = excluded.per_day,
    location = excluded.location, updated_at = now(),
    status = case when not excluded.enabled then 'off' when s.status = 'off' then 'idle' else s.status end;
end;
$$;
revoke all on function public.outreach_settings_set(boolean, integer, text) from public, anon;
grant execute on function public.outreach_settings_set(boolean, integer, text) to authenticated;

-- Checks one zone of a list and returns it cleaned; raises the founder-readable reason otherwise.
create or replace function public.outreach_zone_clean(p_zone jsonb) returns jsonb
  language plpgsql immutable set search_path to ''
as $$
declare
  v_who text := btrim(coalesce(p_zone->>'who', ''));
  v_query text := btrim(coalesce(p_zone->>'query', ''));
  v_source text := coalesce(p_zone->>'source', '');
  v_location text := nullif(btrim(coalesce(p_zone->>'location', '')), '');
begin
  if jsonb_typeof(p_zone) is distinct from 'object' then
    raise exception 'Each zone needs who, source and a search.' using errcode = '22023';
  end if;
  if char_length(v_who) not between 1 and 120 then
    raise exception 'Say who the zone is for, in at most 120 characters.' using errcode = '22023';
  end if;
  if char_length(v_query) not between 1 and 200 then
    raise exception 'Each zone needs a search of at most 200 characters.' using errcode = '22023';
  end if;
  if v_source not in ('maps', 'launches', 'hiring') then
    raise exception 'A zone searches Google Maps, launches or job posts.' using errcode = '22023';
  end if;
  if char_length(v_location) > 120 or char_length(coalesce(p_zone->>'why', '')) > 300 then
    raise exception 'A zone''s place or reason is too long.' using errcode = '22023';
  end if;
  return jsonb_build_object('who', v_who, 'why', btrim(coalesce(p_zone->>'why', '')), 'source', v_source,
    'query', v_query, 'location', v_location,
    'enabled', coalesce((p_zone->>'enabled')::boolean, true));
end;
$$;
revoke all on function public.outreach_zone_clean(jsonb) from public, anon, authenticated;

-- Writes a whole list of zones for one founder. Zones that keep their id keep their people; a removed zone's people
-- stay with no zone.
create or replace function public.outreach_zones_write(p_user uuid, p_zones jsonb, p_by text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_zone jsonb;
  v_clean jsonb;
  v_pos int := 0;
  v_keep uuid[] := '{}';
  v_id uuid;
begin
  if p_zones is null or jsonb_typeof(p_zones) <> 'array' or jsonb_array_length(p_zones) > 12 then
    raise exception 'A radar has at most 12 zones.' using errcode = '22023';
  end if;
  for v_zone in select value from jsonb_array_elements(p_zones) loop
    v_clean := public.outreach_zone_clean(v_zone);
    v_id := null;
    if v_zone ? 'id' and (v_zone->>'id') ~ '^[0-9a-f-]{36}$' then
      update public.outreach_zones set who = v_clean->>'who', why = v_clean->>'why', source = v_clean->>'source',
        query = v_clean->>'query', location = v_clean->>'location', enabled = (v_clean->>'enabled')::boolean,
        position = v_pos
      where id = (v_zone->>'id')::uuid and user_id = p_user
      returning id into v_id;
    end if;
    if v_id is null then
      insert into public.outreach_zones (user_id, who, why, source, query, location, enabled, added_by, position)
      values (p_user, v_clean->>'who', v_clean->>'why', v_clean->>'source', v_clean->>'query', v_clean->>'location',
        (v_clean->>'enabled')::boolean, p_by, v_pos)
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
    v_pos := v_pos + 1;
  end loop;
  delete from public.outreach_zones where user_id = p_user and id <> all (v_keep);
end;
$$;
revoke all on function public.outreach_zones_write(uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.outreach_zones_save(p_zones jsonb)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  perform public.outreach_zones_write(v_user, p_zones, 'founder');
  insert into public.outreach_settings (user_id, zones_edited_at) values (v_user, now())
  on conflict (user_id) do update set zones_edited_at = now(), updated_at = now();
end;
$$;
revoke all on function public.outreach_zones_save(jsonb) from public, anon;
grant execute on function public.outreach_zones_save(jsonb) to authenticated;

-- Ferreto's side ------------------------------------------------------------------------------------------------------

-- The `outreach_zones` job writes what it read. Once the founder has edited a zone, the list is theirs: false, nothing
-- written.
create or replace function public.outreach_zones_from_ferreto(p_user uuid, p_zones jsonb, p_location text)
returns boolean language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_location text := nullif(btrim(coalesce(p_location, '')), '');
begin
  insert into public.outreach_settings (user_id) values (p_user) on conflict (user_id) do nothing;
  if (select zones_edited_at from public.outreach_settings where user_id = p_user for update) is not null then
    return false;
  end if;
  perform public.outreach_zones_write(p_user,
    (select coalesce(jsonb_agg(z - 'id'), '[]'::jsonb) from jsonb_array_elements(p_zones) z), 'ferreto');
  update public.outreach_settings
  set location = coalesce(location, left(v_location, 120)), updated_at = now(),
    status = case when status = 'reading' then 'idle' else status end
  where user_id = p_user;
  return true;
end;
$$;
revoke all on function public.outreach_zones_from_ferreto(uuid, jsonb, text) from public, anon, authenticated;

-- Starts one radar run for a founder if one is due. `p_any_hour` is the first run, right after the zones are written;
-- the daily run waits for 6:00 in the founder's time zone. Returns the task, or null with the reason in `status`.
create or replace function public.outreach_radar_start(p_user uuid, p_any_hour boolean)
returns uuid language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_settings public.outreach_settings;
  v_local timestamp := public.outreach_local_now(p_user);
  v_need int;
  v_task uuid;
  v_hold int;
begin
  select * into v_settings from public.outreach_settings where user_id = p_user for update;
  if not found or not v_settings.enabled then return null; end if;
  -- The radar spends Ferreto's money (Lurk, Reoon) at any price: a plan or credits first, and a paused CMO rests.
  if not public.cmo_paid(p_user) or public.cmo_paused(p_user) then
    update public.outreach_settings set status = 'no_credits', updated_at = now(),
      status_detail = jsonb_build_object('paid', false)
    where user_id = p_user and status is distinct from 'no_credits';
    return null;
  end if;
  if not exists (select 1 from public.outreach_zones where user_id = p_user and enabled) then return null; end if;
  if v_settings.last_run_on is not distinct from v_local::date then return null; end if;
  if not p_any_hour and extract(hour from v_local) < 6 then return null; end if;
  if exists (select 1 from public.tasks where user_id = p_user and kind = 'outreach_radar' and status in ('queued', 'running')) then
    return null;
  end if;

  v_need := public.outreach_radar_need(p_user);
  if v_need = 0 then
    -- The list is still full: the radar rests and spends nothing (spec 01 §3).
    update public.outreach_settings set status = 'waiting_for_you', last_run_on = v_local::date,
      status_detail = jsonb_build_object('waiting', v_settings.per_day), updated_at = now()
    where user_id = p_user;
    return null;
  end if;

  v_task := gen_random_uuid();
  begin
    v_hold := public.credit_hold(p_user, 'outreach_radar', v_task, v_need * public.outreach_radar_price(),
      'Outreach radar');
  exception when sqlstate 'P0001' then
    update public.outreach_settings set status = 'no_credits', updated_at = now(),
      status_detail = jsonb_build_object('need', v_need)
    where user_id = p_user;
    return null;
  end;
  insert into public.tasks (id, user_id, kind, payload, status, request_id)
  values (v_task, p_user, 'outreach_radar', jsonb_build_object('need', v_need, 'held', v_hold), 'queued', gen_random_uuid());
  update public.outreach_settings set status = 'running', last_run_on = v_local::date,
    status_detail = jsonb_build_object('need', v_need, 'found', 0), updated_at = now()
  where user_id = p_user;
  return v_task;
end;
$$;
revoke all on function public.outreach_radar_start(uuid, boolean) from public, anon, authenticated;

-- The hourly clock on Modal. Returns how many runs it started.
create or replace function public.outreach_radar_enqueue_due(p_limit integer default 50)
returns integer language plpgsql volatile security definer set search_path to 'public'
as $$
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
    if public.outreach_radar_start(v_user, false) is not null then
      v_started := v_started + 1;
    end if;
  end loop;
  return v_started;
end;
$$;
revoke all on function public.outreach_radar_enqueue_due(integer) from public, anon, authenticated;

-- One person, saved as soon as it is read, so a run cut short starts again without reading or paying for it twice.
-- A person the founder already sent to, skipped or marked not a fit is theirs: never rewritten.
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
  where p.state not in ('sent', 'skipped', 'not_fit')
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

-- The end of a run: credits settle to the people found, and the status line says how it went.
create or replace function public.outreach_radar_finish(p_task uuid, p_status text, p_detail jsonb)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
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
  perform public.credit_settle(v_task.user_id, 'outreach_radar', p_task, v_found * public.outreach_radar_price(),
    'Outreach radar');
  update public.outreach_settings
  set status = p_status, updated_at = now(),
    status_detail = coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('found', v_found)
  where user_id = v_task.user_id and status <> 'off';
end;
$$;
revoke all on function public.outreach_radar_finish(uuid, text, jsonb) from public, anon, authenticated;

-- A radar task that fails or is cancelled gives back what it held and says so on the status line.
create or replace function public.tasks_outreach_radar_end() returns trigger
  language plpgsql security definer set search_path to 'public'
as $$
begin
  if new.kind = 'outreach_radar' and new.status in ('failed', 'cancelled') and old.status is distinct from new.status then
    perform public.credit_refund(new.user_id, 'outreach_radar', new.id, 'Outreach radar did not finish');
    update public.outreach_settings set status = 'failed', updated_at = now(),
      status_detail = jsonb_build_object('error', left(coalesce(new.error, ''), 300))
    where user_id = new.user_id and status = 'running';
  end if;
  return new;
end;
$$;
revoke all on function public.tasks_outreach_radar_end() from public, anon, authenticated;
create trigger tasks_outreach_radar_end after update of status on public.tasks
  for each row when (new.kind = 'outreach_radar') execute function public.tasks_outreach_radar_end();

create or replace function public.email_invalid_add(p_email text, p_reason text)
returns void language sql volatile security definer set search_path to 'public'
as $$
  insert into public.email_invalid_addresses (email, reason) values (lower(btrim(p_email)), p_reason)
  on conflict (email) do update set seen_at = now();
$$;
revoke all on function public.email_invalid_add(text, text) from public, anon, authenticated;

commit;
