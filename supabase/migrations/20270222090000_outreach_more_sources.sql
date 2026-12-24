-- Cold outreach spec 08 steps 2–4: more ways of searching, and customers who replied as seeds.
--
-- - news: Google News headlines naming a business doing something new; reddit: posts anywhere on Reddit; tiktok: the
--   accounts behind videos; similar: accounts Instagram suggests next to a customer who replied. DevHunt joins the
--   launches source in the engine, with no new name here.
-- - `similar` is never a way of searching a founder or the model picks: the radar adds it from `seeds`.

create or replace function public.outreach_sources() returns text[]
  language sql immutable set search_path to ''
as $$ select array['maps', 'launches', 'hiring', 'google', 'instagram', 'youtube', 'meta_ads', 'fb_events',
                   'news', 'reddit', 'tiktok', 'similar'] $$;

-- Rebuilt from 20270222080000: `similar` is refused in a zone's plans.
create or replace function public.outreach_zone_clean(p_zone jsonb) returns jsonb
  language plpgsql stable set search_path to ''
as $$
declare
  v_who text := btrim(coalesce(p_zone->>'who', ''));
  v_location text := nullif(btrim(coalesce(p_zone->>'location', '')), '');
  v_plans jsonb := '[]'::jsonb;
  v_plan jsonb;
  v_source text;
  v_query text;
  v_seen text[] := '{}';
begin
  if jsonb_typeof(p_zone) is distinct from 'object' then
    raise exception 'Each zone needs who and a way to search.' using errcode = '22023';
  end if;
  if char_length(v_who) not between 1 and 120 then
    raise exception 'Say who the zone is for, in at most 120 characters.' using errcode = '22023';
  end if;
  if char_length(v_location) > 120 or char_length(coalesce(p_zone->>'why', '')) > 300 then
    raise exception 'A zone''s place or reason is too long.' using errcode = '22023';
  end if;
  for v_plan in
    select value from jsonb_array_elements(case
      when jsonb_typeof(p_zone->'plans') = 'array' then p_zone->'plans'
      when p_zone ? 'source' then jsonb_build_array(jsonb_build_object('source', p_zone->'source', 'query', p_zone->'query'))
      else '[]'::jsonb end)
  loop
    v_source := coalesce(v_plan->>'source', '');
    v_query := btrim(coalesce(v_plan->>'query', ''));
    -- `similar` is added by the radar from customers who replied (spec 08 §6), never chosen.
    if not public.outreach_source_ok(v_source) or v_source = 'similar' then
      raise exception 'The radar does not know that way of searching.' using errcode = '22023';
    end if;
    if char_length(v_query) not between 1 and 200 then
      raise exception 'Each way of searching needs a search of at most 200 characters.' using errcode = '22023';
    end if;
    continue when (v_source || ':' || lower(v_query)) = any (v_seen);
    v_seen := v_seen || (v_source || ':' || lower(v_query));
    v_plans := v_plans || jsonb_build_object('source', v_source, 'query', v_query,
      'enabled', coalesce((v_plan->>'enabled')::boolean, true));
  end loop;
  if jsonb_array_length(v_plans) not between 1 and 6 then
    raise exception 'Each zone searches in one to six ways.' using errcode = '22023';
  end if;
  return jsonb_build_object('who', v_who, 'why', btrim(coalesce(p_zone->>'why', '')), 'plans', v_plans,
    'location', v_location, 'scope', to_jsonb(public.outreach_scope_clean(p_zone->'scope')),
    'enabled', coalesce((p_zone->>'enabled')::boolean, true));
end;
$$;
revoke all on function public.outreach_zone_clean(jsonb) from public, anon, authenticated;

-- Rebuilt from 20270222080000 with `seeds` per zone.
create or replace function public.outreach_radar_context(p_user uuid) returns jsonb
  language sql stable security definer set search_path to 'public'
as $$
  with s as (
    select o.scope, h.lat as hlat, h.lng as hlng
    from public.outreach_settings o left join public.geo_places h on h.id = o.home_place
    where o.user_id = p_user
  ), z as (
    select oz.*, coalesce(oz.scope, (select scope from s), '{}') as eff from public.outreach_zones oz
    where oz.user_id = p_user and oz.enabled
  )
  select jsonb_build_object(
    'zones', coalesce((select jsonb_agg(jsonb_build_object(
      'id', z.id, 'who', z.who, 'plans', z.plans, 'location', z.location,
      'places', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'level', g.level,
                   'country', g.country, 'lat', g.lat, 'lng', g.lng) order by array_position(z.eff, g.id)), '[]'::jsonb)
                 from public.geo_places g where g.id = any (z.eff)),
      'cities', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'level', 'city',
                   'country', c.country, 'lat', c.lat, 'lng', c.lng) order by c.rank), '[]'::jsonb)
                 from (
                   select g.*, row_number() over (order by case when (select hlat from s) is null then -g.population
                     else power(g.lat - (select hlat from s), 2)
                       + power((g.lng - (select hlng from s)) * cos(radians((select hlat from s))), 2) end) as rank
                   from public.geo_places g
                   where g.level = 'city' and exists (
                     select 1 from public.geo_places p where p.id = any (z.eff) and (
                       p.id = g.id or (p.level = 'region' and g.parent = p.id) or (p.level = 'country' and g.country = p.id)))
                 ) c where c.rank <= 60),
      -- Spec 08 §6: the Instagram names of this zone's customers who replied, newest first.
      'seeds', (select coalesce(jsonb_agg(d.name order by d.at desc), '[]'::jsonb) from (
                 select x.name, max(x.at) as at from (
                   select lower(substring(op.source_url from '^https?://(?:www\.)?instagram\.com/([A-Za-z0-9._]{1,30})/?')) as name,
                          op.replied_at as at
                   from public.outreach_people op
                   where op.user_id = p_user and op.zone_id = z.id and op.replied_at is not null
                     and op.state not in ('declined', 'bounced') and op.source in ('instagram', 'similar')
                 ) x where x.name is not null and x.name not in ('p', 'reel', 'reels', 'explore', 'stories')
                 group by x.name order by max(x.at) desc limit 5
               ) d)
    ) order by z.position) from z), '[]'::jsonb),
    'book', coalesce((select jsonb_agg(jsonb_build_object('zone_id', b.zone_id, 'plan_key', b.plan_key,
      'place_key', b.place_key, 'cursor', b.cursor, 'done', b.done, 'last_at', extract(epoch from b.last_at),
      'pages', b.pages, 'leads', b.leads, 'found', b.found, 'credits', b.credits))
      from public.outreach_coverage b where b.user_id = p_user), '[]'::jsonb))
$$;
revoke all on function public.outreach_radar_context(uuid) from public, anon, authenticated;
grant execute on function public.outreach_radar_context(uuid) to service_role;
