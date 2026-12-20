-- Per-channel agent flags (plan docs/cmo/2026-12-17-plan-post-agent-theo-kenh.md, owner 2026-12-17).
--
-- Two things the founder sets on an agent's own page, one row per founder:
--   * paused    — the agent drafts nothing and sends nothing until it is turned back on.
--   * ownPosts  — the agent writes its OWN post from the content plan instead of rewriting the day's core post.
--                 Off everywhere by default. This is the bridge to fully independent channels: a flag per channel,
--                 turned on when a channel earns its own voice, rather than a rewrite of how the week is planned.
--
-- Arrays, not a jsonb map: the only question either answers is "is this channel in it", and an array of channel
-- names is checked by the database rather than by whoever writes the next client.

alter table public.profiles add column if not exists agents_paused text[] not null default '{}';
alter table public.profiles add column if not exists agents_own_posts text[] not null default '{}';

alter table public.profiles drop constraint if exists profiles_agents_paused_check;
alter table public.profiles add constraint profiles_agents_paused_check
  check (agents_paused <@ array['x', 'threads', 'linkedin', 'facebook', 'reddit']::text[]);
alter table public.profiles drop constraint if exists profiles_agents_own_posts_check;
alter table public.profiles add constraint profiles_agents_own_posts_check
  check (agents_own_posts <@ array['x', 'threads', 'linkedin', 'facebook', 'reddit']::text[]);

comment on column public.profiles.agents_paused is
  'Channels whose agent is paused: it drafts nothing and sends nothing (owner, 2026-12-17).';
comment on column public.profiles.agents_own_posts is
  'Channels whose agent writes its own post instead of rewriting the day''s core post (owner, 2026-12-17).';

-- One call sets either flag; null leaves that one alone, so the two switches never overwrite each other.
create or replace function public.set_agent_flags(p_platform text, p_paused boolean default null, p_own_posts boolean default null)
  returns jsonb
  language plpgsql security definer
  set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_platform text := lower(btrim(coalesce(p_platform, '')));
  v_paused text[];
  v_own text[];
begin
  if v_platform is null or v_platform not in ('x', 'threads', 'linkedin', 'facebook', 'reddit') then
    raise exception 'An agent is one of X, Threads, LinkedIn, Facebook or Reddit.' using errcode = '22023';
  end if;
  if p_paused is null and p_own_posts is null then
    raise exception 'Say what to change: paused, writes its own posts, or both.' using errcode = '22023';
  end if;

  select agents_paused, agents_own_posts into v_paused, v_own from public.profiles where id = v_user for update;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;

  if p_paused is not null then
    v_paused := case when p_paused
      then (select array(select distinct unnest(v_paused || array[v_platform]) order by 1))
      else array_remove(v_paused, v_platform) end;
  end if;
  if p_own_posts is not null then
    v_own := case when p_own_posts
      then (select array(select distinct unnest(v_own || array[v_platform]) order by 1))
      else array_remove(v_own, v_platform) end;
  end if;

  update public.profiles set agents_paused = v_paused, agents_own_posts = v_own where id = v_user;
  return jsonb_build_object('paused', to_jsonb(v_paused), 'ownPosts', to_jsonb(v_own));
end;
$$;

revoke all on function public.set_agent_flags(text, boolean, boolean) from public;
grant execute on function public.set_agent_flags(text, boolean, boolean) to authenticated;
