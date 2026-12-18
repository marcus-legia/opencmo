-- The Reddit platform profile (plan docs/cmo/2026-12-17-plan-post-agent-theo-kenh.md, owner 2026-12-17).
-- `packages/contracts/platforms.json` gains the same profile and `platforms.check.ts` compares the two field by
-- field, so these numbers are not free: change one side and the check fails.
--
-- Reddit is the one post kind with a title. A community's feed lists titles, not bodies, so the title is the post;
-- 300 is Reddit's own limit. The body's 4,000 is what an approved post is kept in (`content_items.final_text`),
-- not Reddit's 40,000 — a longer limit failed on Approve, the same reason X is 4,000.
--
-- Both bodies are re-stated whole: `create or replace` takes the whole body.

create or replace function public.platform_profile(p_id text) returns jsonb
  language sql immutable
  set search_path to 'public'
as $$
  select case p_id
    when 'x' then '{"kind": "post", "limit": 4000, "title": null, "hashtags": 0, "label": "X"}'::jsonb
    when 'threads' then '{"kind": "post", "limit": 500, "title": null, "hashtags": 0, "label": "Threads"}'::jsonb
    when 'linkedin' then '{"kind": "post", "limit": 3000, "title": null, "hashtags": 0, "label": "LinkedIn"}'::jsonb
    when 'facebook' then '{"kind": "post", "limit": 4000, "title": null, "hashtags": 0, "label": "Facebook"}'::jsonb
    when 'reddit' then '{"kind": "post", "limit": 4000, "title": 300, "hashtags": 0, "label": "Reddit"}'::jsonb
    when 'core' then '{"kind": "core", "limit": 3000, "title": null, "hashtags": 0, "label": "Post"}'::jsonb
    when 'youtube' then '{"kind": "youtube", "limit": 5000, "title": 100, "hashtags": 3, "label": "YouTube title and description"}'::jsonb
  end
$$;

create or replace function public.platform_profile_id(p_label text) returns text
  language sql immutable
  set search_path to 'public'
as $$
  select case lower(trim(coalesce(p_label, '')))
    when 'x' then 'x'
    when 'twitter' then 'x'
    when 'threads' then 'threads'
    when 'linkedin' then 'linkedin'
    when 'facebook' then 'facebook'
    when 'youtube' then 'youtube'
    when 'shorts' then 'youtube'
    when 'youtube shorts' then 'youtube'
    when 'reddit' then 'reddit'
    else null end
$$;
