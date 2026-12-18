-- Reddit's title and its warning reach the approval card (plan docs/cmo/2026-12-17-plan-post-agent-theo-kenh.md,
-- owner 2026-12-17, revised 2026-12-18). The card the founder approves is built from `approval_snapshot`, and the
-- snapshot names every key it carries, so a Reddit draft's title was dropped on the way out of the database.
--
-- Two keys, both only when the item's body really holds them:
--   title   — Reddit's own 300. Reddit is the one place whose feed lists titles rather than bodies.
--   no_ai   — this community's rules forbid AI-written posts. The draft is still written (owner, 2026-12-18), and
--             the card carries this flag so it shows the warning: rewrite it in your own words before posting.
--             It rides in the snapshot, not beside it, so the warning cannot be dropped from a card under approval.
--
-- Adding nothing when the body has neither is the point, not tidiness: `approval_decide` compares
-- `approval_hash(approval_snapshot(...))` with the hash stored on the card, so a snapshot that grew a key would
-- make every card already waiting impossible to approve.

create or replace function public.reddit_post_snapshot(p_body jsonb) returns jsonb
  language sql immutable
  set search_path to 'public'
as $$
  select coalesce(
      case when jsonb_typeof(p_body->'title') = 'string' and char_length(p_body->>'title') between 1 and 300
        then jsonb_build_object('title', p_body->'title') end, '{}'::jsonb)
    || coalesce(
      case when p_body->'no_ai' = 'true'::jsonb
        then jsonb_build_object('no_ai', true) end, '{}'::jsonb)
$$;

comment on function public.reddit_post_snapshot(jsonb) is
  'The Reddit keys of a post card: title (<= 300) and no_ai (the community forbids AI-written posts), each only when the body holds it.';

-- A helper of `approval_snapshot`, which is security definer and calls it as the owner: no founder's client needs it,
-- and `182_authenticated_function_allowlist` refuses any function `authenticated` can call without an entry there.
revoke all on function public.reddit_post_snapshot(jsonb) from public;
revoke all on function public.reddit_post_snapshot(jsonb) from authenticated, anon;

-- The rest is the definition as it stands: `create or replace` takes the whole body.
create or replace function public.approval_snapshot(p_ref_kind text, p_ref_id uuid) returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
as $$
declare
  v jsonb;
  v_look public.look_checks;
  v_extra jsonb;
begin
  -- The week plan card (cmo-review B2.1): the week's calendar as the brain planned it. Status stays out, so drafting a
  -- post does not change the card the founder is reading; an item they drop leaves it.
  if p_ref_kind = 'work_order' then
    -- A script the founder records (owner, 2026-11-09): the card of the `script` kind, free, read from the brief.
    select case when o.kind = 'write_video_brief' then jsonb_build_object('kind', 'script', 'step_id', o.id, 'clip_id', '',
        'tool', 'script_item', 'title', left(coalesce(o.brief->>'objective', o.title), 200),
        'seconds', o.brief->'seconds', 'aspect', o.brief->'aspect', 'price_credits', 0,
        'beats', coalesce((select jsonb_agg(jsonb_build_object('words', left(b->>'say', 300),
            'picture', left(case b->>'shot' when 'talking_head' then 'To camera: ' when 'screen' then 'Screen: ' else 'You film: ' end
              || coalesce(b->>'show', ''), 300), 'motion', null) order by n)
          from jsonb_array_elements(o.brief->'storyboard') with ordinality as s(b, n)), '[]'::jsonb)) end
    into v from public.work_orders o where o.id = p_ref_id;
    if v is not null then
      return v;
    end if;
    return public.plan_snapshot(p_ref_id);
  end if;
  v := public.approval_snapshot_base(p_ref_kind, p_ref_id);
  if v is null then
    return v;
  end if;
  if p_ref_kind = 'content_item' then
    -- A thread (P6 W4), the time the post goes out (cmo-review-3 1.2), and Reddit's title and warning (2026-12-17):
    -- all of them are what the founder approves.
    select coalesce(case when public.thread_valid(c.body) then jsonb_build_object('thread', c.body->'thread') end, '{}'::jsonb)
        || public.reddit_post_snapshot(c.body)
        || case when p.proposed is null then '{}'::jsonb else jsonb_build_object('proposed', p.proposed) end
      into v_extra
    from public.content_items c cross join lateral (select public.post_proposal_snapshot(c.body) as proposed) p
    where c.id = p_ref_id;
    return v || coalesce(v_extra, '{}'::jsonb);
  end if;
  if p_ref_kind = 'opportunity' then
    -- 5.1: what a member needs before posting there, when the rules say it.
    select coalesce(case when platform <> 'reddit' then jsonb_build_object('platform', platform) end, '{}'::jsonb)
        || jsonb_strip_nulls(jsonb_build_object('min_karma', min_karma, 'min_account_age_days', min_account_age_days))
      into v_extra
    from public.opportunities where id = p_ref_id;
    return v || coalesce(v_extra, '{}'::jsonb);
  end if;
  if p_ref_kind not in ('editor_project', 'short_batch', 'studio_step') then
    return v;
  end if;
  select * into v_look from public.look_checks c
  where c.ref_kind = p_ref_kind and c.ref_id = p_ref_id and c.status = 'failed'
    and c.doc_key = coalesce(v->>'document_hash', v->>'parent_hash')
  order by c.round desc, c.created_at desc limit 1;
  if found and coalesce(v_look.result->>'note', '') <> '' then
    v := v || jsonb_build_object('look', jsonb_build_object('pass', false, 'round', v_look.round,
      'note', left(v_look.result->>'note', 200)));
  end if;
  return v;
end;
$$;
