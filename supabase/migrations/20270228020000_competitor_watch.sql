-- Competitor watch and customer memory (owner, 2026-12-27). Ferreto reads the public pages of the competitors a founder
-- keeps, once a week: what changed there, whom they show as customers, and what those customers' own websites say today.
-- It also notes which agency signs the website of a business already on the founder's list, so competitors are found
-- without a search. Notes on a person are the founder's own memory of them; Claude can add one over MCP.
--
-- Only public pages are read, by `lib/watch` in the web app. Nothing here writes to anyone, and nothing costs credits.
-- The reader writes through functions only `service_role` can call; the founder reads their rows under row security and
-- changes them through the functions at the end.

-- Tables ----------------------------------------------------------------------------------------------------------------

create table public.competitor_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  competitor_id uuid not null references public.competitors (id) on delete cascade,
  url text not null check (char_length(url) <= 1000 and url ~ '^https?://'),
  -- Every line the page has shown: [{"t": text, "m": day it went missing, "g": gone}]. Kept whole, so a quote that comes
  -- round again is not news.
  lines jsonb not null default '[]' check (jsonb_typeof(lines) = 'array' and octet_length(lines::text) <= 4000000),
  first_read_at timestamptz,
  last_read_at timestamptz,
  last_error text check (char_length(last_error) <= 200),
  next_read_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (competitor_id, url)
);
create index competitor_pages_due_idx on public.competitor_pages (next_read_at);
create index competitor_pages_user_idx on public.competitor_pages (user_id);

create table public.competitor_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  competitor_id uuid not null references public.competitors (id) on delete cascade,
  kind text not null check (kind in ('price', 'added', 'removed', 'rewritten', 'new_customer', 'credit_gone')),
  url text not null check (char_length(url) <= 1000 and url ~ '^https?://'),
  text text not null check (char_length(text) between 1 and 600),
  -- The customer it is about, for `new_customer` and `credit_gone`.
  site text check (char_length(site) <= 253),
  created_at timestamptz not null default now()
);
create index competitor_events_user_idx on public.competitor_events (user_id, created_at desc);
create index competitor_events_competitor_idx on public.competitor_events (competitor_id);

create table public.competitor_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  competitor_id uuid not null references public.competitors (id) on delete cascade,
  -- The site when it is known, else `story:<slug>` or `logo:<name>`.
  key text not null check (char_length(key) between 1 and 260),
  name text not null check (char_length(name) between 1 and 200),
  site text check (site ~ '^[a-z0-9.-]+$' and char_length(site) between 3 and 253),
  -- `credit`: their own website names the competitor. The rest is what the competitor's website shows.
  how text not null check (how in ('credit', 'linked', 'case_study', 'logo')),
  evidence text not null check (char_length(evidence) between 1 and 400),
  evidence_url text not null check (char_length(evidence_url) <= 1000 and evidence_url ~ '^https?://'),
  -- What their website shows today that an agency could fix (`SIGNALS` in lib/watch/page.ts).
  signals jsonb not null default '[]' check (jsonb_typeof(signals) = 'array' and octet_length(signals::text) <= 2000),
  -- An address their website prints. Never guessed.
  email text check (char_length(email) <= 254 and email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  read_at timestamptz,
  last_error text check (char_length(last_error) <= 200),
  missing_since timestamptz,
  gone_at timestamptz,
  hidden_at timestamptz,
  next_read_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (competitor_id, key)
);
create index competitor_customers_due_idx on public.competitor_customers (next_read_at);
create index competitor_customers_user_idx on public.competitor_customers (user_id);

-- Who signs the website of a business on the founder's list. One row per business, also when nobody does.
create table public.site_makers (
  user_id uuid not null references auth.users (id) on delete cascade,
  site text not null check (site ~ '^[a-z0-9.-]+$' and char_length(site) between 3 and 253),
  maker_site text check (maker_site ~ '^[a-z0-9.-]+$' and char_length(maker_site) between 3 and 253),
  maker_name text check (char_length(maker_name) between 1 and 80),
  evidence text check (char_length(evidence) <= 400),
  hidden boolean not null default false,
  next_read_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (user_id, site),
  check ((maker_site is null) = (maker_name is null))
);
create index site_makers_maker_idx on public.site_makers (user_id, maker_site) where maker_site is not null;

create table public.outreach_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  person_id uuid not null references public.outreach_people (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  via text not null default 'app' check (via in ('app', 'claude')),
  created_at timestamptz not null default now()
);
create index outreach_notes_person_idx on public.outreach_notes (person_id, created_at desc);
create index outreach_notes_user_idx on public.outreach_notes (user_id);

alter table public.competitor_pages enable row level security;
alter table public.competitor_events enable row level security;
alter table public.competitor_customers enable row level security;
alter table public.site_makers enable row level security;
alter table public.outreach_notes enable row level security;

-- As `outreach_people`: hidden until the account has credits.
create policy "read own competitor pages" on public.competitor_pages for select to authenticated
  using (user_id = (select auth.uid()) and (select public.outreach_open()));
create policy "read own competitor events" on public.competitor_events for select to authenticated
  using (user_id = (select auth.uid()) and (select public.outreach_open()));
create policy "read own competitor customers" on public.competitor_customers for select to authenticated
  using (user_id = (select auth.uid()) and (select public.outreach_open()));
create policy "read own site makers" on public.site_makers for select to authenticated
  using (user_id = (select auth.uid()) and (select public.outreach_open()));
create policy "read own outreach notes" on public.outreach_notes for select to authenticated
  using (user_id = (select auth.uid()) and (select public.outreach_open()));

grant select on public.competitor_pages, public.competitor_events, public.competitor_customers, public.site_makers,
  public.outreach_notes to authenticated;
grant select, insert, update, delete on public.competitor_pages, public.competitor_events, public.competitor_customers,
  public.site_makers, public.outreach_notes to service_role;

-- The reader (service_role) ---------------------------------------------------------------------------------------------

/* What to read now, claimed: each row comes back tomorrow unless a save moves it, so a reader that dies loses a day, not
   the row. `p_competitor`: one competitor the founder asked to check. `p_again` also claims what was read more than ten
   minutes ago; without it, only what the last round just found.
   Each founder gets at most `p_each` rows a call, so one long list never holds the others. */
create function public.competitor_watch_claim(p_limit integer, p_each integer default 12, p_competitor uuid default null,
  p_again boolean default true) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_out jsonb;
begin
  insert into public.competitor_pages (user_id, competitor_id, url)
  select c.user_id, c.id, 'https://' || c.site || '/' from public.competitors c
  where (p_competitor is null or c.id = p_competitor) and public.cmo_paid(c.user_id)
    and not exists (select 1 from public.competitor_pages p where p.competitor_id = c.id)
  on conflict do nothing;

  -- Businesses whose website that competitor signed, seen before it was one.
  insert into public.competitor_customers (user_id, competitor_id, key, name, site, how, evidence, evidence_url)
  select c.user_id, c.id, m.site, coalesce(nullif((select o.name from public.outreach_people o where o.user_id = m.user_id and o.site = m.site), ''), m.site),
    m.site, 'credit', coalesce(nullif(m.evidence, ''), 'Signed by ' || m.maker_name), 'https://' || m.site || '/'
  from public.competitors c join public.site_makers m on m.user_id = c.user_id and m.maker_site = c.site
  where (p_competitor is null or c.id = p_competitor) and public.cmo_paid(c.user_id)
    and not exists (select 1 from public.competitor_customers x where x.competitor_id = c.id and (x.key = m.site or x.site = m.site))
  on conflict do nothing;

  if p_competitor is null then
    insert into public.site_makers (user_id, site)
    select p.user_id, p.site from public.outreach_people p
    where p.state <> 'dropped' and public.cmo_paid(p.user_id)
      and exists (select 1 from public.outreach_settings s where s.user_id = p.user_id)
      and not exists (select 1 from public.site_makers m where m.user_id = p.user_id and m.site = p.site)
    order by p.created_at desc limit 500
    on conflict do nothing;
  end if;

  with due as (
    select 'page' as kind, p.id::text as id, p.user_id, p.competitor_id, p.next_read_at, 0 as rank
    from public.competitor_pages p
    where case when p_competitor is null then p.next_read_at <= now()
      else p.competitor_id = p_competitor and (p.next_read_at <= now()
        or (p_again and coalesce(p.last_read_at, '-infinity') < now() - interval '10 minutes')) end
    union all
    select 'customer', c.id::text, c.user_id, c.competitor_id, c.next_read_at, 1
    from public.competitor_customers c
    where c.hidden_at is null and c.gone_at is null and (c.site is not null or c.how = 'case_study')
      and case when p_competitor is null then c.next_read_at <= now()
        else c.competitor_id = p_competitor and (c.next_read_at <= now()
          or (p_again and coalesce(c.read_at, '-infinity') < now() - interval '10 minutes')) end
    union all
    select 'site', m.site, m.user_id, null, m.next_read_at, 2
    from public.site_makers m where p_competitor is null and m.next_read_at <= now()
  ), lined as (
    select d.*, row_number() over (partition by d.user_id, d.rank order by d.next_read_at) as nth
    from due d where public.cmo_paid(d.user_id) and not public.cmo_paused(d.user_id)
  ), ranked as (
    select l.*, row_number() over (partition by l.user_id order by l.nth, l.rank) as n from lined l
  ), picked as (
    -- One page, one customer, one business on the list, and round again: a busy hour never starves one kind of work.
    select * from ranked where n <= greatest(1, least(coalesce(p_each, 12), 100))
    order by row_number() over (partition by rank order by next_read_at), rank limit greatest(1, least(coalesce(p_limit, 50), 200))
  ), pages as (
    update public.competitor_pages p set next_read_at = now() + interval '1 day'
    from picked k where k.kind = 'page' and p.id::text = k.id and p.next_read_at = k.next_read_at
    returning jsonb_build_object('kind', 'page', 'id', p.id, 'user', p.user_id, 'competitor', p.competitor_id,
      'url', p.url, 'lines', p.lines, 'baseline', p.first_read_at is null,
      'claim', p.next_read_at) as j
  ), customers as (
    update public.competitor_customers c set next_read_at = now() + interval '1 day'
    from picked k where k.kind = 'customer' and c.id::text = k.id and c.next_read_at = k.next_read_at
    returning jsonb_build_object('kind', 'customer', 'id', c.id, 'user', c.user_id, 'competitor', c.competitor_id,
      'customer', c.name, 'site', c.site, 'how', c.how, 'evidenceUrl', c.evidence_url) as j
  ), sites as (
    update public.site_makers m set next_read_at = now() + interval '1 day'
    from picked k where k.kind = 'site' and m.user_id = k.user_id and m.site = k.id and m.next_read_at = k.next_read_at
    returning jsonb_build_object('kind', 'site', 'user', m.user_id, 'site', m.site) as j
  ), work as (select j from pages union all select j from customers union all select j from sites)
  select coalesce(jsonb_agg(w.j || case when c.id is null then '{}'::jsonb
    else jsonb_build_object('name', c.name, 'domain', c.site) end), '[]'::jsonb)
  into v_out from work w left join public.competitors c on c.id = (w.j->>'competitor')::uuid;
  return v_out;
end;
$$;

/* One reading of a competitor's page. An error changes nothing but the note: a page that did not open says nothing about
   what left it. `p_customers` on a page read before are news; on its first reading they are where it starts. `p_claim`:
   what the claim gave, so of two readers at once only the later one saves, and nothing is told twice. */
create function public.competitor_page_save(p_page uuid, p_error text, p_lines jsonb default null, p_events jsonb default '[]',
  p_more text[] default '{}', p_customers jsonb default '[]', p_claim timestamptz default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  v_page public.competitor_pages;
  v_known boolean;
  v_soon boolean;
begin
  select * into v_page from public.competitor_pages where id = p_page for update;
  if not found or v_page.next_read_at <> p_claim then return; end if;
  if p_error is not null then
    update public.competitor_pages set last_error = left(p_error, 200) where id = p_page;
    return;
  end if;
  v_known := v_page.first_read_at is not null;
  -- A line that went missing is looked at again in three days: gone needs two readings.
  v_soon := exists (select 1 from jsonb_array_elements(p_lines) l where l ? 'm' and not coalesce((l->>'g')::boolean, false));
  update public.competitor_pages set lines = p_lines, first_read_at = coalesce(first_read_at, now()), last_read_at = now(),
    last_error = null, next_read_at = now() + case when v_soon then interval '3 days' else interval '7 days' end
  where id = p_page;

  if v_known then
    insert into public.competitor_events (user_id, competitor_id, kind, url, text)
    select v_page.user_id, v_page.competitor_id, e->>'kind', v_page.url, left(e->>'text', 600)
    from jsonb_array_elements(p_events) e;
  end if;

  insert into public.competitor_pages (user_id, competitor_id, url)
  select v_page.user_id, v_page.competitor_id, u from unnest(p_more) with ordinality as x(u, n)
  where char_length(u) <= 1000
    and not exists (select 1 from public.competitor_pages k where k.competitor_id = v_page.competitor_id and k.url = u)
  order by n limit greatest(0, 8 - (select count(*) from public.competitor_pages where competitor_id = v_page.competitor_id))
  on conflict do nothing;

  with fresh as (
    insert into public.competitor_customers (user_id, competitor_id, key, name, site, how, evidence, evidence_url)
    select v_page.user_id, v_page.competitor_id, left(x.c->>'key', 260), left(x.c->>'name', 200), x.c->>'site', x.c->>'how',
      left(x.c->>'evidence', 400), left(x.c->>'url', 1000)
    from jsonb_array_elements(p_customers) with ordinality as x(c, n)
    where not exists (select 1 from public.competitor_customers k
      where k.competitor_id = v_page.competitor_id and k.key = left(x.c->>'key', 260))
    order by x.n limit greatest(0, 80 - (select count(*) from public.competitor_customers where competitor_id = v_page.competitor_id))
    on conflict (competitor_id, key) do nothing
    returning name, site, evidence
  )
  insert into public.competitor_events (user_id, competitor_id, kind, url, text, site)
  select v_page.user_id, v_page.competitor_id, 'new_customer', v_page.url, left(name || ': ' || evidence, 600), site
  from fresh where v_known;
end;
$$;

/* The website behind a case study: found on the story, or not there. */
create function public.competitor_customer_site(p_customer uuid, p_site text, p_error text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  v_row public.competitor_customers;
begin
  select * into v_row from public.competitor_customers where id = p_customer for update;
  if not found or v_row.site is not null then return; end if;
  if p_error is not null then
    update public.competitor_customers set last_error = left(p_error, 200), next_read_at = now() + interval '7 days' where id = p_customer;
  elsif p_site is null then
    -- The story names no website: nothing more to read, unless the founder asks for a check.
    update public.competitor_customers set last_error = null, read_at = now(), next_read_at = 'infinity' where id = p_customer;
  elsif exists (select 1 from public.competitor_customers where competitor_id = v_row.competitor_id and (key = p_site or site = p_site)) then
    -- Hidden, not deleted: the story is still on their page, and would be news again next week.
    update public.competitor_customers set hidden_at = now(), next_read_at = 'infinity' where id = p_customer;
  else
    update public.competitor_customers set site = p_site, last_error = null, next_read_at = now() where id = p_customer;
  end if;
end;
$$;

/* One reading of a customer's own website. `p_credit`: the words there that name the competitor, null when none do. */
create function public.competitor_customer_save(p_customer uuid, p_error text, p_credit text default null,
  p_signals jsonb default '[]', p_email text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  v_row public.competitor_customers;
  v_name text;
begin
  select * into v_row from public.competitor_customers where id = p_customer for update;
  if not found or v_row.gone_at is not null then return; end if;
  if p_error is not null then
    update public.competitor_customers set last_error = left(p_error, 200), next_read_at = now() + interval '7 days' where id = p_customer;
    return;
  end if;
  update public.competitor_customers set read_at = now(), last_error = null, signals = p_signals, email = p_email,
    next_read_at = now() + interval '14 days' where id = p_customer;
  if p_credit is not null then
    update public.competitor_customers set how = 'credit', evidence = left(p_credit, 400), evidence_url = 'https://' || site || '/',
      missing_since = null, next_read_at = now() + interval '7 days'
    where id = p_customer;
  elsif v_row.how = 'credit' and v_row.missing_since is null then
    update public.competitor_customers set missing_since = now(), next_read_at = now() + interval '3 days' where id = p_customer;
  elsif v_row.how = 'credit' and v_row.missing_since <= now() - interval '70 hours' then
    update public.competitor_customers set gone_at = now() where id = p_customer;
    select name into v_name from public.competitors where id = v_row.competitor_id;
    insert into public.competitor_events (user_id, competitor_id, kind, url, text, site)
    values (v_row.user_id, v_row.competitor_id, 'credit_gone', v_row.evidence_url,
      left(v_row.site || ' no longer names ' || v_name || '. It used to say: ' || v_row.evidence, 600), v_row.site);
  elsif v_row.how = 'credit' then
    update public.competitor_customers set next_read_at = now() + interval '1 day' where id = p_customer;
  end if;
end;
$$;

/* Who signs the website of a business on the founder's list; nulls when nobody does. When it is a competitor they keep,
   the business is that competitor's customer. */
create function public.site_maker_save(p_user uuid, p_site text, p_error text, p_maker_site text default null,
  p_maker_name text default null, p_evidence text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if p_error is not null then
    update public.site_makers set next_read_at = now() + interval '14 days' where user_id = p_user and site = p_site;
    return;
  end if;
  update public.site_makers set maker_site = p_maker_site, maker_name = left(p_maker_name, 80), evidence = left(p_evidence, 400),
    hidden = exists (select 1 from public.site_makers h where h.user_id = p_user and h.maker_site = p_maker_site and h.hidden),
    next_read_at = now() + interval '30 days'
  where user_id = p_user and site = p_site;
  if not found or p_maker_site is null then return; end if;
  insert into public.competitor_customers (user_id, competitor_id, key, name, site, how, evidence, evidence_url)
  select p_user, c.id, p_site, coalesce(nullif((select o.name from public.outreach_people o where o.user_id = p_user and o.site = p_site), ''), p_site),
    p_site, 'credit', left(p_evidence, 400), 'https://' || p_site || '/'
  from public.competitors c where c.user_id = p_user and c.site = p_maker_site
  on conflict (competitor_id, key) do nothing;
end;
$$;

-- The founder -----------------------------------------------------------------------------------------------------------

/* Agencies that sign the websites of businesses on the founder's list, the most seen first: competitors nobody searched for. */
create function public.competitor_ideas() returns table (site text, name text, businesses integer, examples text[])
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
begin
  if not public.outreach_open() then return; end if;
  return query
  select m.maker_site, (array_agg(m.maker_name order by m.created_at))[1], count(*)::int, (array_agg(m.site order by m.created_at desc))[1:3]
  from public.site_makers m
  where m.user_id = v_user and m.maker_site is not null and not m.hidden
    and not exists (select 1 from public.competitors c where c.user_id = v_user and c.site = m.maker_site)
    -- The founder's own signature on a customer's website.
    and not exists (select 1 from public.outreach_mailboxes b where b.user_id = v_user and split_part(b.address, '@', 2) = m.maker_site)
  group by m.maker_site order by count(*) desc, max(m.created_at) desc limit 12;
end;
$$;

create function public.competitor_idea_hide(p_site text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update public.site_makers set hidden = true where user_id = public.require_user() and maker_site = lower(btrim(p_site));
end;
$$;

create function public.competitor_customer_hide(p_customer uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update public.competitor_customers set hidden_at = now() where id = p_customer and user_id = public.require_user();
  if not found then raise exception 'That business is no longer on this list.' using errcode = 'P0002'; end if;
end;
$$;

/* What the founder wants to remember about a person: kept on their side, never in an email. */
create function public.outreach_note_add(p_person uuid, p_body text, p_via text default 'app') returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare
  v_user uuid := public.require_user();
  v_id uuid;
begin
  if not public.outreach_open() then
    raise exception 'Add credits to open your customers.' using errcode = 'P0402';
  end if;
  if char_length(coalesce(btrim(p_body), '')) not between 1 and 1000 then
    raise exception 'A note is 1 to 1,000 characters.' using errcode = '22023';
  end if;
  if coalesce(p_via, '') not in ('app', 'claude') then
    raise exception 'Unknown source.' using errcode = '22023';
  end if;
  perform 1 from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then raise exception 'That person is no longer on your list.' using errcode = 'P0002'; end if;
  if (select count(*) from public.outreach_notes where person_id = p_person) >= 100 then
    raise exception 'Keep at most 100 notes on one person.' using errcode = 'P0001';
  end if;
  insert into public.outreach_notes (user_id, person_id, body, via) values (v_user, p_person, btrim(p_body), p_via) returning id into v_id;
  return v_id;
end;
$$;

create function public.outreach_note_remove(p_note uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
begin
  delete from public.outreach_notes where id = p_note and user_id = public.require_user();
  return found;
end;
$$;

create or replace function public.rate_limit_hit(p_bucket text, p_limit integer, p_window_seconds integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_bucket text;
  v_plan text;
  v_quota record;
  v_expected int;
  v_window_start timestamptz;
  v_legacy_count int := 0;
  v_count int;
  v_allowed boolean := false;
begin
  v_bucket := case p_bucket
    when 'daily_preview' then 'preview'
    when 'daily_export' then 'export'
    else p_bucket
  end;

  if v_bucket in ('preview', 'export') then
    select coalesce(plan, 'free') into v_plan
    from public.profiles where id = v_user;
    select * into v_quota from public.plan_quota(v_plan);
    v_expected := case
      when v_bucket = 'preview' then v_quota.previews_per_day
      else v_quota.exports_per_day
    end;
    v_allowed := p_limit = v_expected and p_window_seconds = 86400;
    if p_bucket = 'preview' and p_limit = 2 and p_window_seconds = 60 then
      v_allowed := true;
    end if;
  else
    v_allowed := (p_bucket = 'presets' and p_limit = 60 and p_window_seconds = 3600)
      -- Wave 4b: quote card previews and saves (one GET per quote picked); their own bucket, so looking through
      -- quotes never uses up the approvals' `presets`.
      or (p_bucket = 'quote-cards' and p_limit = 300 and p_window_seconds = 3600)
      -- Creem checkout and portal links: each call reaches Creem.
      or (p_bucket = 'billing_checkout' and p_limit = 20 and p_window_seconds = 3600)
      or (p_bucket = 'billing_portal' and p_limit = 20 and p_window_seconds = 3600)
      or (p_bucket = 'uploads' and p_limit = 30 and p_window_seconds = 3600)
      -- A photo post's photos (20270120060000): up to 35 in one post, one reservation each.
      or (p_bucket = 'photo-uploads' and p_limit = 120 and p_window_seconds = 3600)
      or (p_bucket = 'jobs' and p_limit = 10 and p_window_seconds = 3600)
      or (p_bucket = 'retry' and p_limit = 20 and p_window_seconds = 3600)
      or (p_bucket = 'project-write' and p_limit = 60 and p_window_seconds = 3600)
      -- P4: connecting and disconnecting social accounts (each call reaches Zernio).
      or (p_bucket = 'accounts' and p_limit = 30 and p_window_seconds = 3600)
      -- P4: moving a slot on the calendar and "I posted it" (`/api/v1/schedule/slots/[id]`).
      or (p_bucket = 'schedule' and p_limit = 120 and p_window_seconds = 3600)
      or (p_bucket = 'editor-write' and p_limit = 240 and p_window_seconds = 60)
      or (p_bucket = 'media' and p_limit = 60 and p_window_seconds = 3600)
      or (p_bucket = 'scene_codes' and p_limit = 300 and p_window_seconds = 3600)
      or (p_bucket = 'feedback' and p_limit = 20 and p_window_seconds = 3600)
      or (p_bucket = 'mcp_preview' and p_limit = 60 and p_window_seconds = 3600)
      -- POST /api/v1/generations: each request can run a paid moderation call.
      or (p_bucket = 'generations' and p_limit = 120 and p_window_seconds = 3600)
      -- `create_generation` itself: a direct PostgREST call skips the route's bucket.
      or (p_bucket = 'generation_create' and p_limit = 120 and p_window_seconds = 3600)
      or (p_bucket = 'mcp_look' and p_limit = 60 and p_window_seconds = 3600)
      -- Review R4 (20270102020000): routes that had no limit of their own.
      or (p_bucket = 'agent-turn' and p_limit = 120 and p_window_seconds = 3600)
      or (p_bucket = 'agent-continue' and p_limit = 300 and p_window_seconds = 3600)
      or (p_bucket = 'agent-session' and p_limit = 60 and p_window_seconds = 3600)
      or (p_bucket = 'captures' and p_limit = 60 and p_window_seconds = 3600)
      or (p_bucket = 'cmo-runs' and p_limit = 60 and p_window_seconds = 3600)
      or (p_bucket = 'onboarding' and p_limit = 20 and p_window_seconds = 3600)
      -- The CMO chat's thumbs (20270103010000).
      or (p_bucket = 'feedback-turn' and p_limit = 60 and p_window_seconds = 3600)
      -- The Composer's context (20270206010000): each call may read a sub's rules from Reddit.
      or (p_bucket = 'composer' and p_limit = 120 and p_window_seconds = 3600)
      -- Reads the Composer pays a provider for (a sub not in the week's cache, the founder's post search): a paid
      -- account only, 30 a day (security review 2026-11-25).
      or (p_bucket = 'composer-read' and p_limit = 30 and p_window_seconds = 86400)
      -- 20270228020000: "Check now" on Competitors opens other people's websites; Claude's reads and writes over MCP.
      or (p_bucket = 'watch-check' and p_limit = 30 and p_window_seconds = 3600)
      or (p_bucket = 'mcp-competitors' and p_limit = 600 and p_window_seconds = 3600);
  end if;

  if not v_allowed then
    raise exception 'Invalid rate limit.' using errcode = '22023';
  end if;

  -- The short preview/export window counts in its own row: in the first minute after UTC
  -- midnight the 60-second and the daily window share a `window_start`, and used to add up
  -- into the daily quota (CI red at 00:00:24 UTC on 04/10).
  if v_bucket in ('preview', 'export') and p_window_seconds <> 86400 then
    v_bucket := v_bucket || ':' || p_window_seconds;
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  if v_bucket in ('preview', 'export') and p_window_seconds = 86400 then
    select coalesce(max(count), 0) into v_legacy_count
    from public.rate_limits
      where user_id = v_user
      and bucket = 'daily_' || v_bucket
      and window_start = v_window_start;
  end if;

  insert into public.rate_limits(user_id, bucket, window_start, count)
  values(v_user, v_bucket, v_window_start, v_legacy_count + 1)
  on conflict (user_id, bucket, window_start)
  do update set count = greatest(public.rate_limits.count, v_legacy_count) + 1
  returning count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke all on function public.competitor_watch_claim(integer, integer, uuid, boolean), public.competitor_page_save(uuid, text, jsonb, jsonb, text[], jsonb, timestamptz),
  public.competitor_customer_site(uuid, text, text), public.competitor_customer_save(uuid, text, text, jsonb, text),
  public.site_maker_save(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.competitor_watch_claim(integer, integer, uuid, boolean), public.competitor_page_save(uuid, text, jsonb, jsonb, text[], jsonb, timestamptz),
  public.competitor_customer_site(uuid, text, text), public.competitor_customer_save(uuid, text, text, jsonb, text),
  public.site_maker_save(uuid, text, text, text, text, text) to service_role;
revoke all on function public.competitor_ideas(), public.competitor_idea_hide(text), public.competitor_customer_hide(uuid),
  public.outreach_note_add(uuid, text, text), public.outreach_note_remove(uuid) from public, anon;
grant execute on function public.competitor_ideas(), public.competitor_idea_hide(text), public.competitor_customer_hide(uuid),
  public.outreach_note_add(uuid, text, text), public.outreach_note_remove(uuid) to authenticated;

-- May I write to them (`outreach_contact_check`, 20270228010000): an email Gmail took and never confirmed counts as written,
-- so nobody hears the same first email twice.
do $$
declare
  v_def text := pg_get_functiondef('public.outreach_contact_check(text)'::regprocedure);
  v_from text := $p$when v_hit.id is not null then 'ok'$p$;
begin
  if position(v_from in v_def) = 0 then raise exception 'outreach_contact_check changed: patch it by hand.'; end if;
  execute replace(v_def, v_from, $p$when v_hit.rank = 9 and v_hit.last_at is not null then 'contacted_recently'
    when v_hit.id is not null then 'ok'$p$);
end;
$$;
