-- Two things a demo account needs (found running the whole flow, 2026-12-26).

-- 1. The Email agent's day price counts before the radar has settings of its own: they start at the default.
create or replace function public.my_credits() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  v_user uuid := public.require_user();
  v_open boolean := public.cmo_paid(v_user);
  v_spendable integer := public.credit_spendable(v_user);
begin
  return jsonb_build_object(
    'open', v_open,
    'balance', public.credit_balance(v_user),
    'spendable', v_spendable,
    'reserve', public.credit_reserve(v_user),
    'accounts', (select count(*) from public.social_accounts a where a.user_id = v_user and a.status = 'connected')
      + (select count(*) from public.outreach_mailboxes m where m.user_id = v_user and m.disconnected_at is null),
    'released', (select count(*) from public.social_accounts a where a.user_id = v_user and a.released_at is not null)
      + (select count(*) from public.outreach_mailboxes m where m.user_id = v_user and m.disconnected_at is not null
         and public.account_fee_owed(v_user, v_user, 'mailbox_day')),
    -- People a day the Email agent looks for: null while it is off.
    'radar_per_day', (select case when s.user_id is null then public.outreach_per_day_default() when s.enabled then s.per_day end
      from (select 1) one left join public.outreach_settings s on s.user_id = v_user
      where exists (select 1 from public.outreach_zones z where z.user_id = v_user and z.enabled)),
    'prices', (select jsonb_object_agg(w.kind, w.price) from public.work_prices w
      where w.kind in ('post_draft', 'plan_week', 'reddit_draft', 'account_day', 'mailbox_day', 'x_link', 'outreach_radar')),
    'out', v_open and v_spendable < public.work_price('post_draft'));
end;
$$;

-- 2. A website that could not be read is not the demo's one look at who buys from this founder.
do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(oid) into strict v_def from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'cmo_enqueue';
  v_new := replace(v_def, 'r.kind = p_kind and r.status = ''done'')
    or (select count(*)',
    'r.kind = p_kind and r.status = ''done'' and r.output->>''why'' is distinct from ''site_unreadable'')
    or (select count(*)');
  if v_new = v_def then
    raise exception 'cmo_enqueue has no one-look rule for a demo account';
  end if;
  execute v_new;
end;
$$;
