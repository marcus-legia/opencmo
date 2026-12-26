-- 20270227010000: two things that keep a founder (owner, 2026-12-26).
--   1. When someone writes back, Ferreto drafts the answer (`outreach_reply`, a CMO job). The founder reads it, fills in
--      what Ferreto was never told (a price, a date: "[add your price]") and presses Send. An email with a blank left in
--      it does not go out.
--   2. Won asks what the customer is worth, and the founder may leave it out. Numbers shows those amounts beside the
--      credits the Email agent really used. Nothing is estimated and no currency is converted.

begin;

alter table public.outreach_inbox
  add column answer_draft text check (answer_draft is null or char_length(answer_draft) between 1 and 5000),
  add column answer_at timestamptz;

alter table public.outreach_people
  add column won_cents bigint check (won_cents is null or won_cents between 1 and 10000000000),
  add column won_currency text check (won_currency is null or won_currency in ('USD', 'GBP', 'EUR')),
  add constraint outreach_people_won_amount check (
    (won_cents is null) = (won_currency is null) and (won_cents is null or won_at is not null));

alter table public.cmo_runs drop constraint cmo_runs_kind_check;
alter table public.cmo_runs add constraint cmo_runs_kind_check check (kind = any (array[
  'onboard', 'plan_week', 'post_draft', 'sales_scan', 'competitor_research', 'pull_metrics', 'summarize_memory',
  'review_week', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post', 'niche_video_research',
  'distill_ratings', 'repurpose_post', 'photo_caption', 'sales_reply_drafts', 'compose_check', 'reddit_draft',
  'reddit_scan', 'refresh_ingredients', 'outreach_zones', 'outreach_draft', 'outreach_reply'
]));

-- Free, like the first emails: the price of a person found covers what is written to them. Never listed.
insert into public.work_prices (kind, price, label, unit, sort, provisional)
values ('outreach_reply', 0, null, null, null, false);

-- Functions that change in one or two lines -------------------------------------------------------------------------

create function pg_temp.patch(p_name text, p_from text, p_to text) returns void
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

-- The list a database without prices is filled with.
select pg_temp.patch('credits_to_units', $p$('outreach_draft', 0, null, null, null, false);$p$,
  $p$('outreach_draft', 0, null, null, null, false),
    ('outreach_reply', 0, null, null, null, false);$p$);
select pg_temp.patch('cmo_job_daily_limit', $p$when 'outreach_draft' then 60$p$,
  $p$when 'outreach_draft' then 60
    -- One per reply that comes in, plus the founder's "write it again".
    when 'outreach_reply' then 40$p$);
-- Queued by a reply or by "write it again", never directly.
select pg_temp.patch('enqueue_cmo_run', $p$'photo_caption', 'outreach_draft')$p$, $p$'photo_caption', 'outreach_draft', 'outreach_reply')$p$);

-- 1. The answer, drafted ---------------------------------------------------------------------------------------------

/* The latest real reply of someone in a conversation: the one the founder reads and answers. */
create function public.outreach_latest_reply(p_person uuid) returns uuid
  language sql stable security definer set search_path to 'public'
as $$
  select id from public.outreach_inbox
  where person_id = p_person and event = 'reply' and status = 'done' and kind = 'reply'
  order by received_at desc limit 1
$$;
revoke all on function public.outreach_latest_reply(uuid) from public, anon, authenticated;

/* Queues the answer to one reply. False, never an error: saving what they wrote matters more than the draft. */
create function public.outreach_reply_draft_start(p_user uuid, p_person uuid) returns boolean
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_reply uuid := public.outreach_latest_reply(p_person);
begin
  if v_reply is null or not public.cmo_paid(p_user) or public.cmo_paused(p_user) then
    return false;
  end if;
  perform public.cmo_enqueue(p_user, 'outreach_reply', jsonb_build_object('reply', v_reply));
  return true;
exception when others then
  raise warning 'outreach_reply_draft_start: %', sqlerrm;
  return false;
end;
$$;
revoke all on function public.outreach_reply_draft_start(uuid, uuid) from public, anon, authenticated;

select pg_temp.patch('outreach_inbox_apply', $p$'not_now', 'won');
  end if;
  return p_kind;$p$, $p$'not_now', 'won');
    if found then
      perform public.outreach_reply_draft_start(v_row.user_id, v_person.id);
    end if;
  end if;
  return p_kind;$p$);

/* The founder asks for the answer, or for another one. The one on the card stays until the new one is written. */
create function public.outreach_reply_draft_redo(p_person uuid) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_reply uuid;
begin
  perform public.cmo_require_paid(v_user);
  perform 1 from public.outreach_people where id = p_person and user_id = v_user and state in ('replied', 'not_now') for update;
  if not found then
    raise exception 'They have not written back.' using errcode = '22023';
  end if;
  v_reply := public.outreach_latest_reply(p_person);
  if v_reply is null then
    raise exception 'They have not written back.' using errcode = '22023';
  end if;
  perform public.cmo_enqueue(v_user, 'outreach_reply', jsonb_build_object('reply', v_reply));
end;
$$;
revoke all on function public.outreach_reply_draft_redo(uuid) from public, anon;
grant execute on function public.outreach_reply_draft_redo(uuid) to authenticated;

/* The job's result. False when the conversation moved on: a newer reply has its own draft. */
create function public.outreach_reply_draft_save(p_user uuid, p_reply uuid, p_body text) returns boolean
  language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  if char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'An answer needs some words.' using errcode = '22023';
  end if;
  update public.outreach_inbox i set answer_draft = btrim(p_body), answer_at = now()
  from public.outreach_people p
  where i.id = p_reply and i.user_id = p_user and p.id = i.person_id and p.state in ('replied', 'not_now')
    and i.id = public.outreach_latest_reply(p.id);
  return found;
end;
$$;
revoke all on function public.outreach_reply_draft_save(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.outreach_reply_draft_save(uuid, uuid, text) to service_role;

-- A blank Ferreto left for the founder never reaches a customer; the same pattern as `answerBlanks` in the app.
select pg_temp.patch('outreach_reply_begin', $p$raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;$p$, $p$raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;
  if p_body ~* '\[add [^]]{1,80}\]' then
    raise exception 'Fill in the blanks in square brackets before you send this.' using errcode = '22023';
  end if;$p$);

-- 2. What a customer is worth ----------------------------------------------------------------------------------------

drop function public.outreach_person_won(uuid);
/* Won, with what the founder says the customer is worth or without it. On someone already won it changes the amount. */
create function public.outreach_person_won(p_person uuid, p_cents bigint default null, p_currency text default null) returns void
  language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
begin
  if (p_cents is null) <> (p_currency is null) or p_cents not between 1 and 10000000000
    or p_currency not in ('USD', 'GBP', 'EUR') then
    raise exception 'Write the amount as a number above zero, in dollars, pounds or euros.' using errcode = '22023';
  end if;
  update public.outreach_people set state = 'won', won_at = coalesce(won_at, now()), won_cents = p_cents,
    won_currency = p_currency, closed_at = coalesce(closed_at, now()), next_followup_at = null, return_at = null,
    updated_at = now()
  where id = p_person and user_id = v_user and state in ('sent', 'replied', 'not_now', 'done', 'won');
  if not found then
    raise exception 'That person is not in a conversation with you.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.outreach_person_won(uuid, bigint, text) from public, anon;
grant execute on function public.outreach_person_won(uuid, bigint, text) to authenticated;

-- Undoing Won takes the amount back. A customer who wrote again and was put away with Done is still a customer.
select pg_temp.patch('outreach_person_reopen', 'won_at = null,', $p$won_at = case when state = 'won' then null else won_at end,
    won_cents = case when state = 'won' then null else won_cents end,
    won_currency = case when state = 'won' then null else won_currency end,$p$);

/* Credits the Email agent used, from the ledger: the people it found, the connected Gmail, and its own runs. */
create function public.outreach_spent(p_user uuid, p_since timestamptz) returns bigint
  language sql stable security definer set search_path to 'public'
as $$
  select greatest(0, -coalesce(sum(l.delta), 0))::bigint from public.credit_ledger l
  where l.user_id = p_user and l.created_at >= p_since
    and (l.ref_kind = 'outreach_radar'
      or (l.ref_kind = 'account_fee' and l.external_id like 'fee:mailbox\_day:%')
      or (l.ref_kind = 'cmo_run' and exists (select 1 from public.cmo_runs r
        where r.id = l.ref_id and r.kind in ('outreach_zones', 'outreach_draft', 'outreach_reply'))))
$$;
revoke all on function public.outreach_spent(uuid, timestamptz) from public, anon, authenticated;

select pg_temp.patch('outreach_numbers', $p$where user_id = v_user and won_at >= v_since));$p$,
  $p$where user_id = v_user and won_at >= v_since),
    -- Only amounts the founder typed, one sum per currency; `priced` says how many customers they cover.
    'priced', (select count(*) from public.outreach_people where user_id = v_user and won_at >= v_since and won_cents is not null),
    'earned', (select coalesce(jsonb_agg(jsonb_build_object('currency', e.won_currency, 'cents', e.cents) order by e.cents desc), '[]'::jsonb)
      from (select won_currency, sum(won_cents)::bigint as cents from public.outreach_people
        where user_id = v_user and won_at >= v_since and won_cents is not null group by won_currency) e),
    'spent', public.outreach_spent(v_user, v_since));$p$);

commit;
