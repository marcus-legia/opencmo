-- The owner's Post history, cleared on request (2026-12-13). Everything the Post department made for one founder goes:
-- drafts waiting on them, drafts they skipped, the planned days ahead, and the posts already published with their
-- cards and metrics. The drafts on production were all written from one six-day-old Sales scan, because the X News
-- snapshot had stored nothing for days and a newsless post fell through to the Library's closest theme. The order is
-- fixed in the same branch; the week of posts that came out of the old order is not worth keeping.
--
-- The work is in a function so it can be tested on a fresh database, where there is no data to clear. It is revoked
-- from every user role: only a migration or the service role may call it.
create function public.post_history_wipe(p_user uuid) returns integer
  language plpgsql
  security definer
  set search_path to 'public'
as $$
declare
  v_items uuid[];
  v_deliverables uuid[];
  v_slots uuid[];
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into v_items
    from public.content_items
   where user_id = p_user and department = 'post';
  if cardinality(v_items) = 0 then
    return 0;
  end if;
  -- A deliverable names its subject by (ref_kind, ref_id), with no foreign key to the item, so neither it nor the
  -- schedule slot that hangs off it cascades. Left behind, a slot of a deleted post still has a time and can publish.
  select coalesce(array_agg(id), '{}'::uuid[]) into v_deliverables
    from public.deliverables
   where user_id = p_user and ref_kind = 'content_item' and ref_id = any(v_items);
  select coalesce(array_agg(id), '{}'::uuid[]) into v_slots
    from public.schedule_slots
   where user_id = p_user and deliverable_id = any(v_deliverables);
  -- An approval names its subject the same way, and the delete trigger on an item only closes its card
  -- (`approvals_sync` -> `approval_close`), so the rows have to go from here.
  delete from public.approvals
   where user_id = p_user
     and ((ref_kind = 'content_item' and ref_id = any(v_items))
       or (ref_kind = 'schedule_slot' and ref_id = any(v_slots)));
  delete from public.schedule_slots where id = any(v_slots);
  delete from public.deliverables where id = any(v_deliverables);
  -- post_metrics, post_variants and cmo_draft_ratings do have a foreign key to the item, and cascade.
  delete from public.content_items where id = any(v_items);
  return cardinality(v_items);
end;
$$;

revoke all on function public.post_history_wipe(uuid) from public, anon, authenticated;

-- Run once, for the owner's own account. Every other database (a fresh local one, CI, a preview branch) has no such
-- user and skips it, and a second run finds no items and returns 0.
do $$
declare
  v_user uuid := '7d596ebe-965f-4806-b36f-df2bbc8640fc';
begin
  if exists (select 1 from auth.users where id = v_user) then
    raise notice 'post_history_wipe: % items removed', public.post_history_wipe(v_user);
  end if;
end;
$$;
