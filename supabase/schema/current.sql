-- SINH TỰ ĐỘNG bởi scripts/dump-schema.sh — đừng sửa tay, đừng áp như migration.
--
-- PostgreSQL database dump
--



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: job_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.job_status AS ENUM (
    'queued',
    'running',
    'done',
    'failed',
    'cancelled'
);


--
-- Name: account_delete(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_delete(p_email text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_email text;
  v_files integer;
begin
  select u.email into v_email from auth.users u where u.id = v_user;
  if p_email is null or v_email is null or lower(btrim(p_email)) <> lower(btrim(v_email)) then
    raise exception 'The email you typed is not the one on this account.' using errcode = '22023';
  end if;

  -- Statuses that can still take a payment. A plan set to cancel at the period end charges nothing more.
  if exists (
    select 1 from public.creem_subscriptions s
    where s.user_id = v_user and s.status in ('active', 'trialing', 'past_due', 'unpaid', 'paused')
  ) then
    raise exception 'Cancel your plan first, on the Billing page. Then you can delete your account.'
      using errcode = 'P0001';
  end if;

  if exists (select 1 from public.tasks t where t.user_id = v_user and t.status in ('queued', 'running')) then
    raise exception 'A video is still being processed. Try again when it is done.' using errcode = 'P0001';
  end if;

  perform 1 from public.profiles p where p.id = v_user for update;

  -- An open row from the unpaid cleanup (its `deleteUser` failed, then the account paid) would keep this request out
  -- of the self-deletion retry: the founder's own request takes it over (review of #241).
  insert into public.account_deletions (user_id, source) values (v_user, 'self')
  on conflict (user_id) where done_at is null do update set source = 'self';
  v_files := public.account_purge_files(v_user);

  return jsonb_build_object('user_id', v_user, 'files', v_files);
end;
$$;


--
-- Name: account_deletions_done(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_deletions_done() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.account_deletions set done_at = now() where user_id = old.id and done_at is null;
  return old;
end;
$$;


--
-- Name: account_is_paid(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_is_paid(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select
    exists (
      select 1 from public.profiles p
      where p.id = p_user and (p.retention_exempt or p.plan <> 'free')
    )
    or exists (
      select 1 from public.creem_transactions t
      where t.user_id = p_user and t.amount > 0 and t.refunded_amount < t.amount
    )
    or exists (
      select 1 from public.creem_subscriptions s
      where s.user_id = p_user and s.status in ('active', 'trialing', 'scheduled_cancel', 'past_due')
    );
$$;


--
-- Name: account_purge_files(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_purge_files(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer;
begin
  insert into public.storage_deletions (bucket, path, user_id)
  select o.bucket_id, o.name, p_user
  from storage.objects o
  where o.bucket_id in ('clips', 'sources', 'renders', 'media', 'exports', 'brand', 'captures', 'photos')
    and o.name like p_user::text || '/%'
    and not exists (
      select 1 from public.storage_deletions d where d.bucket = o.bucket_id and d.path = o.name
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


--
-- Name: account_retention(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_retention() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_from timestamptz;
begin
  if v_user is null then
    raise exception 'Sign in to continue.' using errcode = '42501';
  end if;
  if public.account_is_paid(v_user) then
    return jsonb_build_object('paid', true, 'delete_after', null);
  end if;
  select retention_from into v_from from public.profiles where id = v_user;
  return jsonb_build_object('paid', false, 'delete_after', coalesce(v_from, now()) + interval '30 days');
end;
$$;


--
-- Name: account_summary(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_summary() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_email text;
  v_plan text;
  v_limits record;
  v_preview int := 0;
  v_export int := 0;
  v_storage jsonb;
begin
  select email into v_email from auth.users where id = v_user;
  select coalesce(plan, 'free') into v_plan from public.profiles where id = v_user;
  select * into v_limits from public.plan_usage_limits(v_plan);
  select coalesce(max(count), 0) into v_preview
  from public.rate_limits
  where user_id = v_user and bucket in ('preview', 'daily_preview')
    and window_start = to_timestamp(floor(extract(epoch from now()) / 86400) * 86400);
  select coalesce(max(count), 0) into v_export
  from public.rate_limits
  where user_id = v_user and bucket in ('export', 'daily_export')
    and window_start = to_timestamp(floor(extract(epoch from now()) / 86400) * 86400);
  v_storage := public.upload_usage();
  return jsonb_build_object(
    'email', v_email,
    'plan', v_plan,
    'credits', public.credit_balance(v_user),
    'job_hold_credits', public.job_hold_credits(),
    'quota', jsonb_build_object(
      'previews', jsonb_build_object('used', least(v_preview, v_limits.preview_daily), 'limit', v_limits.preview_daily),
      'exports', jsonb_build_object('used', least(v_export, v_limits.export_daily), 'limit', v_limits.export_daily),
      'storage', v_storage
    ),
    'resets_at', to_timestamp((floor(extract(epoch from now()) / 86400) + 1) * 86400)
  );
end;
$$;


--
-- Name: agent_3d_hold_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_3d_hold_credits() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select 20 $$;


--
-- Name: agent_append(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_append(p_turn_id uuid, p_role text, p_content jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
  v_seq int;
begin
  v_turn := public.agent_owned_turn(p_turn_id, v_user);
  if p_role is null or p_role not in ('user', 'assistant') then
    raise exception 'Invalid assistant message.' using errcode = '22023';
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'array' or pg_column_size(p_content) > 1048576 then
    raise exception 'Invalid assistant message.' using errcode = '22023';
  end if;
  perform 1 from public.agent_sessions where id = v_turn.session_id for update;
  select status into v_turn.status from public.agent_turns where id = p_turn_id;
  if v_turn.status <> 'running' then
    raise exception 'This assistant turn was stopped.' using errcode = 'P0001';
  end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.agent_messages where session_id = v_turn.session_id;
  insert into public.agent_messages(session_id, turn_id, seq, role, content)
  values (v_turn.session_id, p_turn_id, v_seq, p_role, p_content);
  update public.agent_sessions set lock_until = now() + interval '6 minutes', updated_at = now()
  where id = v_turn.session_id;
  return v_seq;
end;
$$;


--
-- Name: agent_append_for(uuid, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_append_for(p_user uuid, p_turn_id uuid, p_role text, p_content jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_turn public.agent_turns;
  v_seq int;
begin
  v_turn := public.agent_owned_turn(p_turn_id, p_user);
  if p_role is null or p_role not in ('user', 'assistant') then
    raise exception 'Invalid assistant message.' using errcode = '22023';
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'array' or pg_column_size(p_content) > 1048576 then
    raise exception 'Invalid assistant message.' using errcode = '22023';
  end if;
  perform 1 from public.agent_sessions where id = v_turn.session_id for update;
  select status into v_turn.status from public.agent_turns where id = p_turn_id;
  if v_turn.status <> 'running' then
    raise exception 'This assistant turn was stopped.' using errcode = 'P0001';
  end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.agent_messages where session_id = v_turn.session_id;
  insert into public.agent_messages(session_id, turn_id, seq, role, content)
  values (v_turn.session_id, p_turn_id, v_seq, p_role, p_content);
  update public.agent_sessions set lock_until = now() + interval '6 minutes', updated_at = now()
  where id = v_turn.session_id;
  return v_seq;
end;
$$;


--
-- Name: agent_auto_extend(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_auto_extend(p_turn_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
  v_more int;
begin
  perform public.lock_credit_owner(v_user);
  select t.* into v_turn from public.agent_turns t
  join public.agent_sessions s on s.id = t.session_id
  where t.id = p_turn_id and s.user_id = v_user
  for update of t;
  if not found then
    raise exception 'Turn not found.' using errcode = 'P0002';
  end if;
  v_more := least(public.agent_extend_credits(), public.agent_auto_hold_cap() - v_turn.hold_credits);
  if v_turn.status <> 'running' or v_more <= 0 or public.credit_balance(v_user) < v_more then
    return v_turn.hold_credits;
  end if;
  perform public.credit_hold(v_user, 'agent_turn', v_turn.id, v_more, 'Assistant hold');
  update public.agent_turns set hold_credits = hold_credits + v_more where id = v_turn.id;
  return v_turn.hold_credits + v_more;
end;
$$;


--
-- Name: agent_auto_hold_cap(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_auto_hold_cap() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select 60 $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: agent_turns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_turns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    number integer NOT NULL,
    prompt text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    error text,
    checkpoint_id uuid,
    undone_at timestamp with time zone,
    hold_credits integer NOT NULL,
    credits integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    pause_reason text,
    CONSTRAINT agent_turns_credits_check CHECK (((credits IS NULL) OR (credits >= 0))),
    CONSTRAINT agent_turns_error_check CHECK (((error IS NULL) OR (char_length(error) <= 500))),
    CONSTRAINT agent_turns_hold_credits_check CHECK ((hold_credits >= 0)),
    CONSTRAINT agent_turns_pause_reason_check CHECK (((pause_reason IS NULL) OR (pause_reason = ANY (ARRAY['browser'::text, 'approval'::text, 'input'::text, 'time'::text, 'steps'::text, 'budget'::text])))),
    CONSTRAINT agent_turns_prompt_check CHECK (((char_length(prompt) >= 1) AND (char_length(prompt) <= 4000))),
    CONSTRAINT agent_turns_status_check CHECK ((status = ANY (ARRAY['running'::text, 'awaiting_browser'::text, 'awaiting_approval'::text, 'awaiting_input'::text, 'awaiting_continue'::text, 'done'::text, 'failed'::text, 'stopped'::text])))
);


--
-- Name: agent_begin_turn(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_begin_turn(p_session_id uuid, p_prompt text, p_content jsonb) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_session public.agent_sessions;
  v_running public.agent_turns;
  v_hold int := public.agent_hold_credits();
  v_turn public.agent_turns;
  v_recent int;
begin
  if p_prompt is null or char_length(trim(p_prompt)) = 0 then
    raise exception 'Tell the assistant what to do.' using errcode = '22023';
  end if;
  if char_length(p_prompt) > 4000 then
    raise exception 'That request is too long. Keep it under 4000 characters.' using errcode = '22023';
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'array' then
    raise exception 'Invalid assistant message.' using errcode = '22023';
  end if;

  perform public.agent_owned_session(p_session_id, v_user);
  perform public.lock_credit_owner(v_user);
  select * into v_session from public.agent_sessions where id = p_session_id for update;

  select * into v_running from public.agent_turns
  where session_id = p_session_id
    and status in ('running', 'awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue')
  order by number desc limit 1;
  if found then
    if v_session.lock_until is not null and v_session.lock_until > now() then
      raise exception 'The assistant is already working on this clip.' using errcode = 'P0001';
    end if;
    perform public.agent_close_turn(v_running.id, 'failed', 'The assistant stopped responding.');
  end if;

  select count(*) into v_recent from public.agent_turns t
  join public.agent_sessions s on s.id = t.session_id
  where s.user_id = v_user and t.created_at > now() - interval '1 hour';
  if v_recent >= 60 then
    raise exception 'Too many assistant requests. Try again in a few minutes.' using errcode = 'P0001';
  end if;

  if public.credit_balance(v_user) < v_hold then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_hold, public.credit_balance(v_user) using errcode = 'P0001';
  end if;

  insert into public.agent_turns(session_id, number, prompt, hold_credits)
  values (
    p_session_id,
    coalesce((select max(number) from public.agent_turns where session_id = p_session_id), 0) + 1,
    p_prompt, v_hold
  ) returning * into v_turn;

  perform public.credit_hold(v_user, 'agent_turn', v_turn.id, v_hold, 'Assistant hold');

  insert into public.agent_messages(session_id, turn_id, seq, role, content)
  values (
    p_session_id, v_turn.id,
    coalesce((select max(seq) from public.agent_messages where session_id = p_session_id), 0) + 1,
    'user', p_content
  );

  update public.agent_sessions
  set lock_until = now() + interval '6 minutes', updated_at = now()
  where id = p_session_id;
  return v_turn;
end;
$$;


--
-- Name: agent_close_turn(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_close_turn(p_turn_id uuid, p_status text, p_error text) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_turn public.agent_turns;
  v_user uuid;
  v_credits int;
begin
  select s.user_id into v_user from public.agent_turns t
  join public.agent_sessions s on s.id = t.session_id where t.id = p_turn_id;
  perform public.lock_credit_owner(v_user);

  select * into v_turn from public.agent_turns where id = p_turn_id for update;
  if v_turn.status not in ('running', 'awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue') then
    return v_turn;
  end if;

  -- Every credit used is billed (owner, 2026-11-05): a step that ran past the hold (a long answer, a
  -- sub-agent) is charged too, up to what the user has. The hold is the gate between steps, not a cap.
  select least(public.agent_credits(coalesce(sum(u.micro_usd), 0)::bigint),
               v_turn.hold_credits + greatest(public.credit_balance(v_user), 0))
    into v_credits
  from public.agent_usage u where u.turn_id = p_turn_id;
  -- An approved explainer quoted its writing and checking as "up to agent_3d_hold_credits()": past that, it is ours.
  if exists (select 1 from public.credit_orders o
             where o.source_kind = 'agent_turn' and o.source_id = p_turn_id and o.kind = 'explainer') then
    v_credits := least(v_credits, public.agent_3d_hold_credits());
  end if;

  -- The unused part of the hold comes back; usage past it is charged from the balance. The ledger row says which, so
  -- a charge is not listed as a refund on the Credits page.
  perform public.credit_settle(v_user, 'agent_turn', v_turn.id, v_credits,
    case when v_credits > public.credit_held('agent_turn', v_turn.id) then 'Assistant usage' else 'Assistant refund' end);

  update public.agent_tool_calls set status = 'failed', result = '{"summary":"Not completed"}'::jsonb
  where turn_id = p_turn_id and status = 'pending';

  update public.agent_turns
  set status = p_status, pause_reason = null, error = left(p_error, 500), credits = v_credits, finished_at = now()
  where id = p_turn_id returning * into v_turn;

  update public.agent_sessions set lock_until = null, updated_at = now()
  where id = v_turn.session_id;
  return v_turn;
end;
$$;


--
-- Name: agent_complete_tool(uuid, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_complete_tool(p_turn_id uuid, p_tool_use_id text, p_status text, p_result jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  perform public.agent_owned_turn(p_turn_id, v_user);
  if p_status not in ('done', 'failed') then
    raise exception 'Invalid tool status.' using errcode = '22023';
  end if;
  if pg_column_size(p_result) > 262144 then
    raise exception 'This tool call is too large to save.' using errcode = '22023';
  end if;
  update public.agent_tool_calls set status = p_status, result = p_result
  where turn_id = p_turn_id and tool_use_id = p_tool_use_id and status = 'pending';
  if not found then
    raise exception 'That tool call is not waiting for a result.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: agent_credits(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_credits(p_micro_usd bigint) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case when coalesce(p_micro_usd, 0) <= 0 then 0
              else greatest(1, ceil(p_micro_usd / 50000.0)::int) end;
$$;


--
-- Name: agent_extend_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_extend_credits() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 10 $$;


--
-- Name: agent_extend_hold(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_extend_hold(p_session_id uuid) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
  v_more int := public.agent_extend_credits();
begin
  perform public.agent_owned_session(p_session_id, v_user);
  perform public.lock_credit_owner(v_user);
  perform 1 from public.agent_sessions where id = p_session_id for update;
  select * into v_turn from public.agent_turns
  where session_id = p_session_id and status = 'awaiting_continue' and pause_reason = 'budget'
  order by number desc limit 1
  for update;
  if not found then
    raise exception 'The assistant is not waiting for more credits.' using errcode = 'P0001';
  end if;
  if public.credit_balance(v_user) < v_more then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_more, public.credit_balance(v_user) using errcode = 'P0001';
  end if;
  perform public.credit_hold(v_user, 'agent_turn', v_turn.id, v_more, 'Assistant hold');
  update public.agent_turns
  set hold_credits = hold_credits + v_more, status = 'running', pause_reason = null
  where id = v_turn.id returning * into v_turn;
  update public.agent_sessions set lock_until = now() + interval '6 minutes', updated_at = now()
  where id = p_session_id;
  return v_turn;
end;
$$;


--
-- Name: agent_finish_turn(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_finish_turn(p_turn_id uuid, p_status text, p_error text) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  perform public.agent_owned_turn(p_turn_id, v_user);
  if p_status not in ('done', 'failed', 'stopped') then
    raise exception 'Invalid turn status.' using errcode = '22023';
  end if;
  return public.agent_close_turn(p_turn_id, p_status, p_error);
end;
$$;


--
-- Name: agent_finish_turn_for(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_finish_turn_for(p_user uuid, p_turn_id uuid, p_status text, p_error text) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.agent_owned_turn(p_turn_id, p_user);
  if p_status not in ('done', 'failed', 'stopped') then
    raise exception 'Invalid turn status.' using errcode = '22023';
  end if;
  return public.agent_close_turn(p_turn_id, p_status, p_error);
end;
$$;


--
-- Name: agent_hold_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_hold_credits() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select 5 $$;


--
-- Name: agent_mark_undone(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_mark_undone(p_turn_id uuid) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
begin
  v_turn := public.agent_owned_turn(p_turn_id, v_user);
  if v_turn.status in ('running', 'awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue') then
    raise exception 'Wait for the assistant to finish before undoing.' using errcode = 'P0001';
  end if;
  if v_turn.checkpoint_id is null then
    raise exception 'This request did not change the clip.' using errcode = '22023';
  end if;
  update public.agent_turns set undone_at = coalesce(undone_at, now())
  where id = p_turn_id returning * into v_turn;
  return v_turn;
end;
$$;


--
-- Name: agent_messages_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_messages_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  raise exception 'Assistant messages cannot be changed.' using errcode = '55000';
end;
$$;


--
-- Name: agent_micro_usd(text, bigint, bigint, bigint, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_micro_usd(p_model text, p_input bigint, p_output bigint, p_cache_read bigint, p_cache_write bigint) RETURNS bigint
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_price public.agent_model_prices := public.agent_price(p_model);
begin
  return ceil(p_input * v_price.input + p_output * v_price.output
    + p_cache_read * v_price.cache_read + p_cache_write * v_price.cache_write)::bigint;
end;
$$;


--
-- Name: agent_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    clip_id uuid,
    scope text DEFAULT 'clip'::text NOT NULL,
    model text NOT NULL,
    lock_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    job_id uuid,
    CONSTRAINT agent_sessions_model_check CHECK (((char_length(model) >= 1) AND (char_length(model) <= 64))),
    CONSTRAINT agent_sessions_scope_check CHECK ((((scope = 'clip'::text) AND (clip_id IS NOT NULL) AND (job_id IS NULL)) OR ((scope = 'project'::text) AND (job_id IS NOT NULL) AND (clip_id IS NULL)) OR ((scope = 'cmo'::text) AND (clip_id IS NULL) AND (job_id IS NULL))))
);


--
-- Name: agent_new_session(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_new_session(p_clip_id uuid, p_model text) RETURNS public.agent_sessions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_session public.agent_sessions;
  v_busy boolean;
begin
  perform public.owned_clip(p_clip_id, v_user);
  if p_model is null or char_length(p_model) > 64 or not exists (
    select 1 from public.agent_model_prices p
    where p.allowed and p.pattern <> 'default' and p_model like p.pattern
  ) then
    raise exception 'Unknown assistant model.' using errcode = '22023';
  end if;
  -- Một lượt đang sửa clip ở phiên khác: phiên mới sẽ ghi chen vào bài của nó.
  select exists (
    select 1 from public.agent_sessions s
    where s.clip_id = p_clip_id and s.user_id = v_user and s.lock_until is not null and s.lock_until > now()
  ) into v_busy;
  if v_busy then
    raise exception 'The assistant is already working on this clip.' using errcode = 'P0001';
  end if;
  insert into public.agent_sessions(user_id, clip_id, model)
  values (v_user, p_clip_id, p_model) returning * into v_session;
  return v_session;
end;
$$;


--
-- Name: agent_open_cmo_session(text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_open_cmo_session(p_model text, p_new boolean DEFAULT false) RETURNS public.agent_sessions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_session public.agent_sessions;
begin
  if p_model is null or char_length(p_model) > 64 or not exists (
    select 1 from public.agent_model_prices p
    where p.allowed and p.pattern <> 'default' and p_model like p.pattern
  ) then
    raise exception 'Unknown assistant model.' using errcode = '22023';
  end if;
  if not coalesce(p_new, false) then
    select * into v_session from public.agent_sessions
    where user_id = v_user and scope = 'cmo' and model = p_model
    order by created_at desc limit 1;
    -- A full conversation is not reused: the chat sends a window of it, but the panel and the turn numbers keep
    -- growing, so past 200 turns the next message starts a new conversation.
    if found and (select count(*) from public.agent_turns where session_id = v_session.id) < 200 then
      return v_session;
    end if;
  end if;
  -- Counted under a lock: parallel requests all passed a plain count before any of them committed.
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_session', 0));
  if (select count(*) from public.agent_sessions
      where user_id = v_user and scope = 'cmo' and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many new conversations in the last hour. Try again later.' using errcode = 'P0001';
  end if;
  insert into public.agent_sessions(user_id, scope, model)
  values (v_user, 'cmo', p_model) returning * into v_session;
  return v_session;
end;
$$;


--
-- Name: agent_open_session(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_open_session(p_clip_id uuid, p_model text) RETURNS public.agent_sessions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_session public.agent_sessions;
begin
  perform public.owned_clip(p_clip_id, v_user);
  if p_model is null or char_length(p_model) > 64 or not exists (
    select 1 from public.agent_model_prices p
    where p.allowed and p.pattern <> 'default' and p_model like p.pattern
  ) then
    raise exception 'Unknown assistant model.' using errcode = '22023';
  end if;
  -- Lịch sử là dạng native của model: chỉ nối tiếp được trên CÙNG model.
  select * into v_session from public.agent_sessions
  where clip_id = p_clip_id and user_id = v_user and model = p_model
  order by created_at desc limit 1;
  if found then
    return v_session;
  end if;
  insert into public.agent_sessions(user_id, clip_id, model)
  values (v_user, p_clip_id, p_model) returning * into v_session;
  return v_session;
end;
$$;


--
-- Name: agent_owned_session(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_owned_session(p_session_id uuid, p_user uuid) RETURNS public.agent_sessions
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_session public.agent_sessions;
begin
  select s.* into v_session from public.agent_sessions s
  left join public.clips c on c.id = s.clip_id
  left join public.jobs j on j.id = coalesce(s.job_id, c.job_id)
  where s.id = p_session_id and s.user_id = p_user
    and (s.scope = 'cmo' or (j.id is not null and j.purging_at is null));
  if not found then
    raise exception 'Assistant session not found.' using errcode = 'P0002';
  end if;
  return v_session;
end;
$$;


--
-- Name: agent_owned_turn(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_owned_turn(p_turn_id uuid, p_user uuid) RETURNS public.agent_turns
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_turn public.agent_turns;
begin
  select t.* into v_turn from public.agent_turns t
  join public.agent_sessions s on s.id = t.session_id
  where t.id = p_turn_id and s.user_id = p_user;
  if not found then
    raise exception 'Assistant turn not found.' using errcode = 'P0002';
  end if;
  return v_turn;
end;
$$;


--
-- Name: agent_pause_turn(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_pause_turn(p_turn_id uuid, p_reason text DEFAULT 'browser'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
begin
  v_turn := public.agent_owned_turn(p_turn_id, v_user);
  if p_reason is null or p_reason not in ('browser', 'approval', 'input', 'time', 'steps', 'budget') then
    raise exception 'Invalid pause reason.' using errcode = '22023';
  end if;
  update public.agent_turns
  set status = case p_reason
        when 'approval' then 'awaiting_approval'
        when 'browser' then 'awaiting_browser'
        when 'input' then 'awaiting_input'
        else 'awaiting_continue' end,
      pause_reason = p_reason
  where id = p_turn_id and status = 'running';
  if not found then
    raise exception 'This assistant turn was stopped.' using errcode = 'P0001';
  end if;
  -- Waiting on a person (approve, answer, extend) can take a while; waiting on the tab cannot.
  update public.agent_sessions
  set lock_until = now() + case when p_reason in ('approval', 'input', 'budget') then interval '30 minutes'
                                else interval '6 minutes' end,
      updated_at = now()
  where id = v_turn.session_id;
end;
$$;


--
-- Name: agent_model_prices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_model_prices (
    pattern text NOT NULL,
    priority integer NOT NULL,
    input numeric NOT NULL,
    output numeric NOT NULL,
    cache_read numeric NOT NULL,
    cache_write numeric NOT NULL,
    allowed boolean DEFAULT true NOT NULL,
    note text,
    CONSTRAINT agent_model_prices_cache_read_check CHECK ((cache_read >= (0)::numeric)),
    CONSTRAINT agent_model_prices_cache_write_check CHECK ((cache_write >= (0)::numeric)),
    CONSTRAINT agent_model_prices_input_check CHECK ((input >= (0)::numeric)),
    CONSTRAINT agent_model_prices_output_check CHECK ((output >= (0)::numeric))
);


--
-- Name: agent_price(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_price(p_model text) RETURNS public.agent_model_prices
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p.* from public.agent_model_prices p
  where p.pattern <> 'default' and coalesce(p_model, '') like p.pattern
  union all
  select p.* from public.agent_model_prices p where p.pattern = 'default'
  order by priority limit 1;
$$;


--
-- Name: agent_raise_hold_3d(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_raise_hold_3d(p_turn_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
  v_more int;
begin
  perform public.lock_credit_owner(v_user);
  select t.* into v_turn from public.agent_turns t
  join public.agent_sessions s on s.id = t.session_id
  where t.id = p_turn_id and s.user_id = v_user
  for update of t;
  if not found then
    raise exception 'Turn not found.' using errcode = 'P0002';
  end if;
  v_more := public.agent_3d_hold_credits() - v_turn.hold_credits;
  -- An explainer turn previews its scene like a 3D turn and needs the same bigger hold.
  if v_turn.status <> 'running' or v_more <= 0
     or not exists (select 1 from public.agent_tool_calls c
                    where c.turn_id = v_turn.id and c.name in ('preview_3d', 'preview_explainer'))
     or public.credit_balance(v_user) < v_more then
    return v_turn.hold_credits;
  end if;
  perform public.credit_hold(v_user, 'agent_turn', v_turn.id, v_more, 'Assistant hold (3D)');
  update public.agent_turns set hold_credits = hold_credits + v_more where id = v_turn.id;
  return v_turn.hold_credits + v_more;
end;
$$;


--
-- Name: agent_reap_turns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_reap_turns() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_turn record;
  v_count integer := 0;
begin
  for v_turn in
    select t.id, t.status, t.session_id, s.user_id
    from public.agent_turns t
    join public.agent_sessions s on s.id = t.session_id
    where (t.status in ('running', 'awaiting_browser') and (s.lock_until is null or s.lock_until < now()))
       or (t.status in ('awaiting_approval', 'awaiting_input', 'awaiting_continue') and s.updated_at < now() - interval '24 hours')
    order by t.created_at
    limit 200
  loop
    -- Credit owner, then session, as every turn RPC; a user or session in use right now is left
    -- for the next sweep.
    perform 1 from public.profiles where id = v_turn.user_id for update skip locked;
    if not found and exists (select 1 from public.profiles where id = v_turn.user_id) then
      continue;
    end if;
    perform 1 from public.agent_sessions where id = v_turn.session_id for update skip locked;
    if not found then
      continue;
    end if;
    -- Under the locks, check again (review R6): a turn the founder resumed between the scan and the locks (new hold,
    -- fresh session lock) must not be closed while it streams.
    if not exists (
      select 1 from public.agent_turns t join public.agent_sessions s on s.id = t.session_id
      where t.id = v_turn.id and t.status = v_turn.status
        and ((t.status in ('running', 'awaiting_browser') and (s.lock_until is null or s.lock_until < now()))
          or (t.status in ('awaiting_approval', 'awaiting_input', 'awaiting_continue') and s.updated_at < now() - interval '24 hours'))
    ) then
      continue;
    end if;
    perform public.agent_close_turn(
      v_turn.id,
      case when v_turn.status = 'running' then 'failed' else 'stopped' end,
      case when v_turn.status = 'running' then 'The assistant stopped responding.' else null end
    );
    v_count := v_count + 1;
  end loop;
  -- Jobs left open (a tab closed mid-job, a crash): give back what they still hold.
  perform public.credit_orders_reap();
  return v_count;
end;
$$;


--
-- Name: agent_record_tool(uuid, text, text, jsonb, text, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_record_tool(p_turn_id uuid, p_tool_use_id text, p_name text, p_input jsonb, p_status text, p_result jsonb, p_content jsonb DEFAULT NULL::jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  perform public.agent_owned_turn(p_turn_id, v_user);
  if p_status not in ('pending', 'done', 'failed') then
    raise exception 'Invalid tool status.' using errcode = '22023';
  end if;
  insert into public.agent_tool_calls(turn_id, tool_use_id, name, input, status, result, content)
  values (p_turn_id, p_tool_use_id, p_name, coalesce(p_input, '{}'::jsonb), p_status, p_result, p_content);
end;
$$;


--
-- Name: agent_record_tool_for(uuid, uuid, text, text, jsonb, text, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_record_tool_for(p_user uuid, p_turn_id uuid, p_tool_use_id text, p_name text, p_input jsonb, p_status text, p_result jsonb, p_content jsonb DEFAULT NULL::jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.agent_owned_turn(p_turn_id, p_user);
  if p_status not in ('pending', 'done', 'failed') then
    raise exception 'Invalid tool status.' using errcode = '22023';
  end if;
  -- 256 KB each: far above any real tool call, far below what bloats the table.
  if pg_column_size(p_input) > 262144 or pg_column_size(p_result) > 262144 or pg_column_size(p_content) > 262144 then
    raise exception 'This tool call is too large to save.' using errcode = '22023';
  end if;
  insert into public.agent_tool_calls(turn_id, tool_use_id, name, input, status, result, content)
  values (p_turn_id, p_tool_use_id, p_name, coalesce(p_input, '{}'::jsonb), p_status, p_result, p_content);
end;
$$;


--
-- Name: agent_record_usage(uuid, text, integer, integer, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_record_usage(p_turn_id uuid, p_model text, p_input integer, p_output integer, p_cache_read integer, p_cache_write integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_total bigint;
begin
  perform public.agent_owned_turn(p_turn_id, v_user);
  if least(p_input, p_output, p_cache_read, p_cache_write) < 0 then
    raise exception 'Invalid usage.' using errcode = '22023';
  end if;
  insert into public.agent_usage(turn_id, model, input_tokens, output_tokens,
    cache_read_tokens, cache_write_tokens, micro_usd)
  values (p_turn_id, left(coalesce(p_model, 'unknown'), 64), p_input, p_output, p_cache_read, p_cache_write,
    public.agent_micro_usd(p_model, p_input, p_output, p_cache_read, p_cache_write));
  select coalesce(sum(micro_usd), 0)::bigint into v_total from public.agent_usage where turn_id = p_turn_id;
  return public.agent_credits(v_total);
end;
$$;


--
-- Name: agent_record_usage_for(uuid, uuid, text, integer, integer, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_record_usage_for(p_user uuid, p_turn_id uuid, p_model text, p_input integer, p_output integer, p_cache_read integer, p_cache_write integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_total bigint;
  v_turn public.agent_turns;
  v_credits int;
begin
  perform public.agent_owned_turn(p_turn_id, p_user);
  if least(p_input, p_output, p_cache_read, p_cache_write) < 0 then
    raise exception 'Invalid usage.' using errcode = '22023';
  end if;
  -- Same lock as agent_close_turn: a close either counts this row or sees the turn closed after it.
  perform public.lock_credit_owner(p_user);
  insert into public.agent_usage(turn_id, model, input_tokens, output_tokens,
    cache_read_tokens, cache_write_tokens, micro_usd)
  values (p_turn_id, left(coalesce(p_model, 'unknown'), 64), p_input, p_output, p_cache_read, p_cache_write,
    public.agent_micro_usd(p_model, p_input, p_output, p_cache_read, p_cache_write));
  select coalesce(sum(micro_usd), 0)::bigint into v_total from public.agent_usage where turn_id = p_turn_id;

  select * into v_turn from public.agent_turns where id = p_turn_id for update;
  if v_turn.status not in ('running', 'awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue') then
    -- Already settled: charge what this usage adds, never past the balance (the hold was given back at
    -- the close and may be spent since). Not capped at the hold any more (owner, 2026-11-05).
    v_credits := public.agent_credits(v_total);
    if exists (select 1 from public.credit_orders o
               where o.source_kind = 'agent_turn' and o.source_id = p_turn_id and o.kind = 'explainer') then
      v_credits := least(v_credits, public.agent_3d_hold_credits());
    end if;
    if v_credits > coalesce(v_turn.credits, 0) then
      v_credits := coalesce(v_turn.credits, 0)
        + least(v_credits - coalesce(v_turn.credits, 0), greatest(public.credit_balance(p_user), 0));
      perform public.credit_settle(p_user, 'agent_turn', p_turn_id, v_credits, 'Assistant usage after Stop');
      update public.agent_turns set credits = v_credits where id = p_turn_id;
    end if;
  end if;
  return public.agent_credits(v_total);
end;
$$;


--
-- Name: agent_resume_turn(uuid, text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_resume_turn(p_session_id uuid, p_waiting text DEFAULT NULL::text, p_tool_use_ids text[] DEFAULT NULL::text[]) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
begin
  perform public.agent_owned_session(p_session_id, v_user);
  perform public.lock_credit_owner(v_user);
  perform 1 from public.agent_sessions where id = p_session_id for update;
  select * into v_turn from public.agent_turns
  where session_id = p_session_id
    and status in ('awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue')
  order by number desc limit 1
  for update;
  if not found then
    raise exception 'The assistant is not waiting for you.' using errcode = 'P0001';
  end if;
  if p_waiting is not null and v_turn.status <> p_waiting then
    raise exception 'The assistant is not waiting for that any more. Reload the chat.' using errcode = 'P0001';
  end if;
  if p_tool_use_ids is not null and exists (
    select unnest(p_tool_use_ids)
    except
    select tool_use_id from public.agent_tool_calls where turn_id = v_turn.id and status = 'pending'
  ) then
    raise exception 'The assistant is not waiting for that any more. Reload the chat.' using errcode = 'P0001';
  end if;
  -- Out of held credits: only agent_extend_hold lets the turn continue.
  if v_turn.status = 'awaiting_continue' and v_turn.pause_reason = 'budget' then
    raise exception 'Approve more credits to let the assistant continue.' using errcode = 'P0001';
  end if;
  update public.agent_turns set status = 'running', pause_reason = null
  where id = v_turn.id
    and status in ('awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue')
  returning * into v_turn;
  if not found then
    raise exception 'The assistant is not waiting for you.' using errcode = 'P0001';
  end if;
  update public.agent_sessions set lock_until = now() + interval '6 minutes', updated_at = now()
  where id = p_session_id;
  return v_turn;
end;
$$;


--
-- Name: agent_set_checkpoint(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_set_checkpoint(p_turn_id uuid, p_revision_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
begin
  v_turn := public.agent_owned_turn(p_turn_id, v_user);
  if not exists (
    select 1 from public.editor_revisions r
    join public.clips c on c.id = r.clip_id
    join public.agent_sessions s on s.id = v_turn.session_id
    where r.id = p_revision_id and (s.clip_id = r.clip_id or s.job_id = c.job_id)
  ) then
    raise exception 'That version is no longer available.' using errcode = 'P0002';
  end if;
  update public.agent_turns set checkpoint_id = p_revision_id
  where id = p_turn_id and checkpoint_id is null;
end;
$$;


--
-- Name: agent_stop(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agent_stop(p_session_id uuid) RETURNS public.agent_turns
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_turn public.agent_turns;
begin
  perform public.agent_owned_session(p_session_id, v_user);
  -- Credit owner, then session, as agent_begin_turn: Stop waits for a resume in flight.
  perform public.lock_credit_owner(v_user);
  perform 1 from public.agent_sessions where id = p_session_id for update;
  select * into v_turn from public.agent_turns
  where session_id = p_session_id
    and status in ('running', 'awaiting_browser', 'awaiting_approval', 'awaiting_input', 'awaiting_continue')
  order by number desc limit 1
  for update;
  if not found then
    return null;
  end if;
  return public.agent_close_turn(v_turn.id, 'stopped', null);
end;
$$;


--
-- Name: ai_models; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_models (
    id text NOT NULL,
    kind text NOT NULL,
    provider text NOT NULL,
    name text NOT NULL,
    price jsonb NOT NULL,
    limits jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    CONSTRAINT ai_models_kind_check CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'voice'::text, 'audio'::text])))
);


--
-- Name: ai_check_spec(public.ai_models, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_check_spec(p_model public.ai_models, p_spec jsonb) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $_$
declare
  v_allowed text[] := case p_model.kind
    when 'image' then array['prompt', 'aspectRatio', 'seed']
    when 'video' then array['prompt', 'aspectRatio', 'duration', 'seed']
    when 'voice' then array['prompt', 'voice', 'seed']
    when 'audio' then array['prompt', 'duration', 'seed']
  end;
  v_prompt text;
  v_scene boolean := coalesce((p_model.limits->>'scene')::boolean, false);
  v_max_refs int := coalesce((p_model.limits->>'maxReferences')::int, 0);
  v_source boolean := coalesce((p_model.limits->>'sourceVideo')::boolean, false);
  -- A narrated video (explainer) takes a voice, like a voiceover.
  v_voiced boolean := p_model.kind = 'voice' or (p_model.kind = 'video' and p_model.limits ? 'voices');
  v_explainer boolean := p_model.provider = 'opencmo-motion';
  -- The scene template a motion model renders: narrated explainers take voices, silent clips do not.
  v_template text := case when p_model.provider = 'opencmo-motion'
    then case when p_model.limits ? 'voices' then 'explainer' else 'clip' end end;
  v_beat jsonb;
  v_seconds numeric := 0;
begin
  if v_scene then
    v_allowed := v_allowed || array['scene'];
  end if;
  if p_model.kind in ('image', 'video') then
    if p_model.limits ? 'resolutions' then v_allowed := v_allowed || array['resolution']; end if;
    if v_max_refs > 0 then v_allowed := v_allowed || array['references']; end if;
  end if;
  if p_model.kind = 'video' then
    if coalesce((p_model.limits->>'firstFrame')::boolean, false) then v_allowed := v_allowed || array['startImage', 'after', 'startAfter']; end if;
    if coalesce((p_model.limits->>'lastFrame')::boolean, false) then v_allowed := v_allowed || array['endImage', 'endAfter']; end if;
    if coalesce((p_model.limits->>'audio')::boolean, false) then v_allowed := v_allowed || array['audio']; end if;
    if v_source then v_allowed := v_allowed || array['sourceVideo', 'sourceStart']; end if;
    if v_voiced then v_allowed := v_allowed || array['voice']; end if;
  end if;
  if p_spec is null or jsonb_typeof(p_spec) <> 'object' then
    raise exception 'Invalid generation request.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_spec) k where k <> all (v_allowed)) then
    raise exception 'This request has settings the model does not take.' using errcode = '22023';
  end if;
  v_prompt := case when jsonb_typeof(p_spec->'prompt') = 'string' then p_spec->>'prompt' end;
  if v_prompt is null or btrim(v_prompt) = '' then
    raise exception 'Write a prompt first.' using errcode = '22023';
  end if;
  if length(v_prompt) > (p_model.limits->>'maxPromptChars')::int then
    raise exception 'Keep the prompt under % characters.', p_model.limits->>'maxPromptChars' using errcode = '22023';
  end if;
  if p_spec ? 'seed' and (jsonb_typeof(p_spec->'seed') <> 'number'
      or (p_spec->>'seed')::numeric <> trunc((p_spec->>'seed')::numeric)
      or (p_spec->>'seed')::numeric not between 0 and 2147483647) then
    raise exception 'Invalid seed.' using errcode = '22023';
  end if;
  if p_model.kind in ('image', 'video') and (jsonb_typeof(p_spec->'aspectRatio') is distinct from 'string'
      or not coalesce(p_model.limits->'aspectRatios' ? (p_spec->>'aspectRatio'), false)) then
    raise exception '% does not support that aspect ratio.', p_model.name using errcode = '22023';
  end if;
  if p_model.kind = 'video' and (jsonb_typeof(p_spec->'duration') is distinct from 'number'
      or not (p_model.limits->'durations') @> jsonb_build_array(p_spec->'duration')) then
    raise exception '% does not support that duration.', p_model.name using errcode = '22023';
  end if;
  if p_spec ? 'resolution' and (jsonb_typeof(p_spec->'resolution') is distinct from 'string'
      or not coalesce(p_model.limits->'resolutions' ? (p_spec->>'resolution'), false)) then
    raise exception '% does not support that resolution.', p_model.name using errcode = '22023';
  end if;
  if p_spec ? 'audio' and jsonb_typeof(p_spec->'audio') is distinct from 'boolean' then
    raise exception 'Invalid generation request.' using errcode = '22023';
  end if;
  -- A shot that continues the previous one (/video): `after` is the parent's spec hash; the
  -- worker starts it from the parent's last frame, so it cannot also start from an image.
  if p_spec ? 'after' and (jsonb_typeof(p_spec->'after') is distinct from 'string'
      or p_spec->>'after' !~ '^[0-9a-f]{64}$') then
    raise exception 'Invalid generation request.' using errcode = '22023';
  end if;
  if p_spec ? 'after' and p_spec ? 'startImage' then
    raise exception 'A shot that continues the previous one cannot also start from an image.' using errcode = '22023';
  end if;
  -- A shot that starts or ends on a keyframe still being made (/video in one go): the keyframe's spec hash. The
  -- worker swaps in the finished keyframe, so the shot cannot also name an image for the same end.
  if (p_spec ? 'startAfter' and (jsonb_typeof(p_spec->'startAfter') is distinct from 'string'
        or p_spec->>'startAfter' !~ '^[0-9a-f]{64}$'))
      or (p_spec ? 'endAfter' and (jsonb_typeof(p_spec->'endAfter') is distinct from 'string'
        or p_spec->>'endAfter' !~ '^[0-9a-f]{64}$')) then
    raise exception 'Invalid generation request.' using errcode = '22023';
  end if;
  if p_spec ? 'startAfter' and (p_spec ? 'startImage' or p_spec ? 'after') then
    raise exception 'A shot starts from one frame only.' using errcode = '22023';
  end if;
  if p_spec ? 'endAfter' and p_spec ? 'endImage' then
    raise exception 'A shot ends on one frame only.' using errcode = '22023';
  end if;
  if (p_spec ? 'startImage' and not public.ai_media_ref_ok(p_spec->'startImage'))
      or (p_spec ? 'endImage' and not public.ai_media_ref_ok(p_spec->'endImage')) then
    raise exception 'That image was not found in your library.' using errcode = '22023';
  end if;
  -- Video-to-video: the source is required and the caller's own. Background removal and the
  -- edit models flagged `clipVideo` may also read the clip's own video (`renders:` / `sources:`);
  -- upscale only library files.
  if v_source then
    if not (p_spec ? 'sourceVideo') or not (
        public.ai_media_ref_ok(p_spec->'sourceVideo')
        or ((coalesce((p_model.limits->>'removeBackground')::boolean, false)
             or coalesce((p_model.limits->>'clipVideo')::boolean, false))
            and public.ai_clip_video_ref_ok(p_spec->'sourceVideo'))) then
      raise exception 'Choose a video from your library to edit.' using errcode = '22023';
    end if;
    if jsonb_typeof(p_spec->'sourceStart') is distinct from 'number' or (p_spec->>'sourceStart')::numeric < 0 then
      raise exception 'Invalid generation request.' using errcode = '22023';
    end if;
  end if;
  if p_spec ? 'references' then
    if jsonb_typeof(p_spec->'references') is distinct from 'array'
        or jsonb_array_length(p_spec->'references') not between 1 and v_max_refs then
      raise exception '% takes up to % reference images.', p_model.name, v_max_refs using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_spec->'references') r where not public.ai_media_ref_ok(r)) then
      raise exception 'That image was not found in your library.' using errcode = '22023';
    end if;
  end if;
  if v_scene and (jsonb_typeof(p_spec->'scene') is distinct from 'object'
      or jsonb_typeof(p_spec->'scene'->'template') is distinct from 'string') then
    raise exception 'Describe the 3D scene first.' using errcode = '22023';
  end if;
  if v_scene and octet_length((case when v_explainer then (p_spec->'scene') - 'assets' else p_spec->'scene' end)::text) > 4000 then
    raise exception 'This 3D scene has too much data.' using errcode = '22023';
  end if;
  -- Explainers: the explainer model takes only explainer scenes, and only it takes them. The
  -- script is checked here because the price and the voice are computed from it.
  if v_scene and v_explainer and p_spec->'scene'->>'template' is distinct from v_template then
    if v_template = 'clip' then
      raise exception 'This motion clip is not valid. Write it again.' using errcode = '22023';
    end if;
    raise exception 'This explainer script is not valid. Write it again.' using errcode = '22023';
  end if;
  if v_scene and not v_explainer and p_spec->'scene'->>'template' in ('explainer', 'clip') then
    raise exception 'Describe the 3D scene first.' using errcode = '22023';
  end if;
  if v_explainer and (
      jsonb_typeof(p_spec->'scene'->'code_ref') is distinct from 'string'
      or not exists (select 1 from public.scene_codes c
                     where c.user_id = auth.uid() and c.hash = p_spec->'scene'->>'code_ref')) then
    raise exception 'This explainer code was not found. Preview it again.' using errcode = '22023';
  end if;
  if v_explainer and (
      jsonb_typeof(p_spec->'scene'->'title') is distinct from 'string'
      or length(btrim(p_spec->'scene'->>'title')) not between 1 and 60
      or jsonb_typeof(p_spec->'scene'->'beats') is distinct from 'array'
      -- Explainers: 3-16 narrated beats; silent clips (motion quality B1): 1-8 timed beats.
      or jsonb_array_length(p_spec->'scene'->'beats') not between
         case v_template when 'clip' then 1 else 3 end and case v_template when 'clip' then 8 else 16 end
      or (p_spec->'scene' ? 'accent' and (jsonb_typeof(p_spec->'scene'->'accent') is distinct from 'string'
          or p_spec->'scene'->>'accent' !~ '^#[0-9a-fA-F]{6}$'))
      -- v2: the look and the motion personality, the same names as `THEMES` and
      -- `PERSONALITIES` in packages/clip-motion/src/job.ts. Both optional.
      or (p_spec->'scene' ? 'theme' and (jsonb_typeof(p_spec->'scene'->'theme') is distinct from 'string'
          or p_spec->'scene'->>'theme' not in ('blueprint', 'paper')))
      or (p_spec->'scene' ? 'personality' and (jsonb_typeof(p_spec->'scene'->'personality') is distinct from 'string'
          or p_spec->'scene'->>'personality' not in ('premium', 'corporate', 'playful', 'energetic')))) then
    if v_template = 'clip' then
      raise exception 'This motion clip is not valid. Write it again.' using errcode = '22023';
    end if;
    raise exception 'This explainer script is not valid. Write it again.' using errcode = '22023';
  end if;
  if v_template = 'explainer' then
    for v_beat in select b from jsonb_array_elements(p_spec->'scene'->'beats') b loop
      if jsonb_typeof(v_beat) is distinct from 'object'
          or exists (select 1 from jsonb_object_keys(v_beat) k where k not in ('say', 'label'))
          or jsonb_typeof(v_beat->'say') is distinct from 'string'
          or length(btrim(v_beat->>'say')) not between 1 and 240
          or (v_beat ? 'label' and (jsonb_typeof(v_beat->'label') is distinct from 'string'
              or length(btrim(v_beat->>'label')) > 40)) then
        raise exception 'This explainer script is not valid. Write it again.' using errcode = '22023';
      end if;
    end loop;
  end if;
  -- A silent clip: every beat says how long it lasts (0.5-30 s), and they add up to at most 30 s and
  -- to no more than the paid duration.
  if v_template = 'clip' then
    for v_beat in select b from jsonb_array_elements(p_spec->'scene'->'beats') b loop
      if jsonb_typeof(v_beat) is distinct from 'object'
          or exists (select 1 from jsonb_object_keys(v_beat) k where k not in ('say', 'label', 'seconds'))
          or jsonb_typeof(v_beat->'say') is distinct from 'string'
          or length(btrim(v_beat->>'say')) not between 1 and 240
          or (v_beat ? 'label' and (jsonb_typeof(v_beat->'label') is distinct from 'string'
              or length(btrim(v_beat->>'label')) > 40))
          or jsonb_typeof(v_beat->'seconds') is distinct from 'number'
          or (v_beat->>'seconds')::numeric not between 0.5 and 30 then
        raise exception 'This motion clip is not valid. Write it again.' using errcode = '22023';
      end if;
      v_seconds := v_seconds + (v_beat->>'seconds')::numeric;
    end loop;
    if v_seconds > 30 then
      raise exception 'This motion clip is longer than 30 seconds. Shorten its beats.' using errcode = '22023';
    end if;
    if v_seconds > (p_spec->>'duration')::numeric then
      raise exception 'This motion clip''s beats last longer than its paid length. Shorten its beats or make it longer.' using errcode = '22023';
    end if;
  end if;
  -- Images the scene shows (kit.Image): at most 6, each the caller's own library object
  -- (motion quality A5). The worker checks them again against the task's owner.
  if v_explainer and p_spec->'scene' ? 'assets'
      and not public.ai_motion_assets_ok(p_spec->'scene'->'assets') then
    raise exception 'An image in this animation is not in your library. Pick it again.' using errcode = '22023';
  end if;
  if v_scene and p_spec->'scene'->>'template' = 'code' and (
      jsonb_typeof(p_spec->'scene'->'code_ref') is distinct from 'string'
      or not exists (select 1 from public.scene_codes c
                     where c.user_id = auth.uid() and c.hash = p_spec->'scene'->>'code_ref')) then
    raise exception 'This 3D scene code was not found. Preview it again.' using errcode = '22023';
  end if;
  if v_voiced and (jsonb_typeof(p_spec->'voice') is distinct from 'string'
      or not coalesce(p_model.limits->'voices' ? (p_spec->>'voice'), false)) then
    raise exception 'Choose one of the listed voices.' using errcode = '22023';
  end if;
  if p_model.kind = 'audio' and (jsonb_typeof(p_spec->'duration') is distinct from 'number'
      or (p_spec->>'duration')::numeric <> trunc((p_spec->>'duration')::numeric)
      or (p_spec->>'duration')::numeric not between (p_model.limits->>'minSeconds')::numeric
                                             and (p_model.limits->>'maxSeconds')::numeric) then
    raise exception 'Sounds are % to % seconds long.', p_model.limits->>'minSeconds', p_model.limits->>'maxSeconds'
      using errcode = '22023';
  end if;
end;
$_$;


--
-- Name: ai_clip_video_ref_ok(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_clip_video_ref_ok(p_ref jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
  select jsonb_typeof(p_ref) = 'string'
     and length(p_ref #>> '{}') <= 520
     and (p_ref #>> '{}') ~ '^(renders|sources):'
     and split_part(p_ref #>> '{}', ':', 2) like auth.uid()::text || '/%'
     and (p_ref #>> '{}') !~ '\.\.'
     and exists (select 1 from storage.objects o
                 where o.bucket_id = split_part(p_ref #>> '{}', ':', 1)
                   and o.name = substr(p_ref #>> '{}', length(split_part(p_ref #>> '{}', ':', 1)) + 2));
$$;


--
-- Name: ai_media_ref_ok(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_media_ref_ok(p_ref jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
  select jsonb_typeof(p_ref) = 'string'
     and length(p_ref #>> '{}') <= 500
     and (p_ref #>> '{}') like auth.uid()::text || '/%'
     and (p_ref #>> '{}') !~ '\.\.'
     and exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = p_ref #>> '{}');
$$;


--
-- Name: ai_motion_assets_ok(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_motion_assets_ok(p_assets jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $_$
  select jsonb_typeof(p_assets) = 'array'
     and jsonb_array_length(p_assets) <= 6
     and not exists (
       select 1 from jsonb_array_elements(p_assets) a
       where jsonb_typeof(a) is distinct from 'object'
          or exists (select 1 from jsonb_object_keys(a) k where k not in ('name', 'ref'))
          or jsonb_typeof(a->'name') is distinct from 'string'
          or a->>'name' !~ '^[a-z][a-z0-9-]{0,31}$'
          or not public.ai_media_ref_ok(a->'ref'))
     and (select count(distinct a->>'name') from jsonb_array_elements(p_assets) a) = jsonb_array_length(p_assets);
$_$;


--
-- Name: ai_price(public.ai_models, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_price(p_model public.ai_models, p_spec jsonb) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select ceil(
    (case p_model.price->>'unit'
      when 'generation' then (p_model.price->>'credits')::numeric
      when 'second' then (p_model.price->>'credits')::numeric * ceil(coalesce((p_spec->>'duration')::numeric, 1))
      when 'kchars' then (p_model.price->>'credits')::numeric
        * greatest(1, ceil(length(btrim(p_spec->>'prompt')) / 1000.0))
      -- Explainer: render per started 10 s plus the voice per started 1,000 narration characters
      -- (none for a silent motion clip, whose row has no `voiceKchars`).
      when 'explainer' then (p_model.price->>'credits')::numeric * ceil((p_spec->>'duration')::numeric / 10)
        + coalesce((p_model.price->>'voiceKchars')::numeric, 0) * greatest(1, ceil(coalesce((
            select length(string_agg(btrim(b->>'say'), ' ' order by i))
            from jsonb_array_elements(p_spec->'scene'->'beats') with ordinality as t(b, i)), 0) / 1000.0))
    end)
    * coalesce((p_model.price->'resolution'->>(p_spec->>'resolution'))::numeric, 1)
  )::int;
$$;


--
-- Name: api_key_owner(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.api_key_owner(p_hash text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
begin
  select k.user_id into v_user
  from public.api_keys k
  join auth.users u on u.id = k.user_id
  where k.key_hash = p_hash and k.revoked_at is null
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now());

  if v_user is not null then
    update public.api_keys set last_used_at = now()
    where key_hash = p_hash
      and (last_used_at is null or last_used_at < now() - interval '5 minutes');
  end if;
  return v_user;
end;
$$;


--
-- Name: apply_credit_ledger_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.apply_credit_ledger_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.user_id is null then
    raise exception 'The credit account no longer exists.' using errcode = 'P0002';
  end if;
  if new.job_id is not null
     and not exists(select 1 from public.jobs where id = new.job_id) then
    raise exception 'No such project for credit entry.' using errcode = 'P0002';
  end if;

  update public.profiles
  set credit_balance = credit_balance + new.delta
  where id = new.user_id;

  if not found then
    raise exception 'The credit account no longer exists.' using errcode = 'P0002';
  end if;
  return new;
end;
$$;


--
-- Name: approval_auto_decide(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_auto_decide(p_limit integer DEFAULT 200) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_card public.approvals;
  v_count integer := 0;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid batch size.' using errcode = '22023';
  end if;
  for v_card in
    select * from public.approvals
    where status = 'waiting' and kind = 'post' and auto_at is not null and auto_at <= now()
    order by auto_at
    limit p_limit
    for update skip locked
  loop
    begin
      -- Asked again now: the switch, the plan, the pause and the account may have changed since the card was raised.
      if not public.post_autopilot_still_on(v_card) then
        update public.approvals set auto_at = null where id = v_card.id;
        continue;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_card.user_id, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', v_card.user_id::text, true);
      perform set_config('opencmo.autopilot', 'on', true);
      perform public.approval_decide(v_card.id, 'approve', jsonb_build_object('content_hash', v_card.content_hash, 'via', 'app'));
      update public.approvals set decided_via = 'auto' where id = v_card.id;
      update public.cmo_draft_outcomes set auto = true where department = 'post' and item_id = v_card.ref_id;
      v_count := v_count + 1;
    exception when others then
      raise warning 'autopilot could not approve card %: %', v_card.id, sqlerrm;
      update public.approvals set auto_at = null where id = v_card.id;
    end;
  end loop;
  perform set_config('opencmo.autopilot', '', true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  return v_count;
end;
$$;


--
-- Name: approval_close(text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_close(p_ref_kind text, p_ref_id uuid, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.approvals
  set status = p_status,
      decided_at = now(),
      decided_via = case when p_status in ('approved', 'edited', 'skipped')
        then coalesce(nullif(current_setting('opencmo.decided_via', true), ''), 'app') end
  where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held');
end;
$$;


--
-- Name: approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    department text NOT NULL,
    ref_kind text NOT NULL,
    ref_id uuid NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    snapshot jsonb NOT NULL,
    content_hash text NOT NULL,
    price_credits integer,
    post_at timestamp with time zone,
    account text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decided_via text,
    reason text,
    held_until timestamp with time zone,
    released_at timestamp with time zone,
    auto_at timestamp with time zone,
    CONSTRAINT approvals_account_check CHECK ((char_length(account) <= 100)),
    CONSTRAINT approvals_content_hash_check CHECK ((content_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT approvals_decided_via_check CHECK ((decided_via = ANY (ARRAY['app'::text, 'email'::text, 'push'::text, 'mcp'::text, 'auto'::text]))),
    CONSTRAINT approvals_department_check CHECK ((department = ANY (ARRAY['brain'::text, 'research'::text, 'writer'::text, 'studio'::text, 'sales'::text, 'schedule'::text, 'publish'::text]))),
    CONSTRAINT approvals_held_until CHECK (((status <> 'held'::text) OR (held_until IS NOT NULL))),
    CONSTRAINT approvals_kind_check CHECK ((kind = ANY (ARRAY['post'::text, 'reply'::text, 'goal'::text, 'script'::text, 'price'::text, 'finished_video'::text, 'shorts_batch'::text, 'slideshow'::text, 'schedule'::text, 'correction'::text, 'plan'::text]))),
    CONSTRAINT approvals_price_credits_check CHECK ((price_credits >= 0)),
    CONSTRAINT approvals_reason_check CHECK ((char_length(reason) <= 400)),
    CONSTRAINT approvals_ref_kind_check CHECK ((ref_kind = ANY (ARRAY['content_item'::text, 'opportunity'::text, 'goal'::text, 'correction'::text, 'studio_step'::text, 'editor_project'::text, 'short_batch'::text, 'schedule_slot'::text, 'work_order'::text]))),
    CONSTRAINT approvals_snapshot_check CHECK (((jsonb_typeof(snapshot) = 'object'::text) AND (octet_length((snapshot)::text) <= 32768))),
    CONSTRAINT approvals_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'held'::text, 'approved'::text, 'edited'::text, 'skipped'::text, 'expired'::text, 'cancelled'::text])))
);


--
-- Name: approval_decide(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_decide(p_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS public.approvals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_row public.approvals;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_via text := coalesce(nullif(v_payload->>'via', ''), 'app');
  v_target integer;
  v_step public.studio_steps;
  v_batch public.short_batches;
  v_order uuid;
  v_n integer;
  v_text text;
  v_reason text := left(nullif(trim(coalesce(v_payload->>'reason', '')), ''), 400);
  v_caption public.content_items;
  v_title text;
  v_slot public.schedule_slots;
  v_code text := nullif(v_payload->>'reason_code', '');
begin
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'The decision is malformed.' using errcode = '22023';
  end if;
  if v_via not in ('app', 'mcp') then
    raise exception 'Cards are decided in the app or through MCP.' using errcode = '22023';
  end if;
  select * into v_row from public.approvals where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'Card not found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'waiting' then
    raise exception 'This card was already decided.' using errcode = 'P0001';
  end if;
  if v_row.expires_at is not null and v_row.expires_at <= now() then
    raise exception 'This card expired. A new one will ask again.' using errcode = 'P0001';
  end if;
  if v_payload->>'content_hash' is distinct from v_row.content_hash
     or public.approval_hash(public.approval_snapshot(v_row.ref_kind, v_row.ref_id)) is distinct from v_row.content_hash then
    raise exception 'This card changed. Look at it again before deciding.' using errcode = 'P0001';
  end if;

  -- Words on a finished video or a shorts batch: one caption changes, nothing is decided.
  if p_action = 'edit_caption' then
    if v_row.kind = 'schedule' then
      -- A video goes out one card per platform (owner, 2026-11-13): the card's caption is its platform's, changed
      -- while the card still asks.
      select c.* into v_caption from public.schedule_slots s
      join public.deliverables d on d.id = s.deliverable_id and d.ref_kind = 'clip'
      join public.content_items c on c.clip_id = d.ref_id and c.department = 'video' and c.user_id = v_user
        and c.platform = public.platform_profile_id(s.platform) and c.status in ('in_review', 'approved')
      where s.id = v_row.ref_id and s.user_id = v_user and s.status = 'proposed'
      for update of c;
      if not found then
        raise exception 'This card has no caption to change.' using errcode = '22023';
      end if;
    else
    if v_row.kind not in ('finished_video', 'shorts_batch', 'slideshow') then
      raise exception 'Only a video''s, a batch''s or a slideshow''s captions are edited here.' using errcode = '22023';
    end if;
    if coalesce(v_payload->>'caption', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Say which caption to change.' using errcode = '22023';
    end if;
    select * into v_caption from public.content_items
    where id = (v_payload->>'caption')::uuid and user_id = v_user and department = 'video' and clip_id is not null
      and v_row.snapshot->'captions' @> jsonb_build_array(jsonb_build_object('caption_id', (v_payload->>'caption')))
    for update;
    if not found then
      raise exception 'That caption is not on this card.' using errcode = '22023';
    end if;
    end if;
    v_text := trim(coalesce(v_payload->>'text', ''));
    v_title := case when v_caption.platform = 'youtube' then nullif(trim(coalesce(v_payload->>'title', v_caption.body->>'title', '')), '') end;
    perform public.caption_check(v_caption.platform, v_text, v_title);
    update public.content_items
    set body = jsonb_strip_nulls(body || jsonb_build_object('text', v_text, 'title', v_title, 'edited_at', now())),
        updated_at = now()
    where id = v_caption.id;
    perform public.approval_refresh(v_row.ref_kind, v_row.ref_id);
    select * into v_row from public.approvals where id = p_id;
    return v_row;
  end if;

  perform set_config('opencmo.decided_via', v_via, true);
  -- The week plan card (cmo-review B2.1) has its own function: it drops items and closes, nothing else runs.
  if v_row.kind = 'plan' then
    perform public.plan_card_decide(v_row, p_action, v_payload);
    perform set_config('opencmo.decided_via', '', true);
    select * into v_row from public.approvals where id = p_id;
    if v_reason is not null and v_row.status = 'skipped' then
      update public.approvals set reason = v_reason where id = p_id returning * into v_row;
    end if;
    return v_row;
  end if;
  case v_row.kind
    when 'post' then
      -- The time and account the card shows change through the post's proposal, which raises the card again; the
      -- answer is the new card, so the founder approves what they now see (cmo-review-3 1.2).
      if p_action in ('change_time', 'change_account') then
        perform set_config('opencmo.decided_via', '', true);
        return public.post_change_proposal(v_row, p_action, v_payload);
      end if;
      if p_action not in ('approve', 'skip') then
        raise exception 'Choose approve or skip.' using errcode = '22023';
      end if;
      -- The founder's chip (cmo-review-3 2.1): checked here, kept on the decision's outcome. Without words of their
      -- own, the chip's name is the skip reason the planner and the voice note read.
      if v_code is not null and public.cmo_reason_label(v_code) is null then
        raise exception 'Pick one of the reasons on the card.' using errcode = '22023';
      end if;
      if p_action = 'skip' and v_reason is null and v_code is not null and v_code <> 'OTHER' then
        v_reason := public.cmo_reason_label(v_code);
      end if;
      perform public.cmo_decide_post(v_row.ref_id, p_action, v_payload->>'text', v_reason);
      perform public.cmo_label_outcome(v_user, v_row.ref_id, v_code);
    when 'reply' then
      if p_action not in ('replied', 'dismissed') then
        raise exception 'Choose replied or dismissed.' using errcode = '22023';
      end if;
      perform public.cmo_decide_opportunity(v_row.ref_id, p_action, v_payload->>'reason', v_payload->>'text');
    when 'goal' then
      if p_action not in ('approve', 'reject') then
        raise exception 'Choose approve or reject.' using errcode = '22023';
      end if;
      if v_payload ? 'target' then
        if jsonb_typeof(v_payload->'target') <> 'number'
           or (v_payload->>'target')::numeric <> trunc((v_payload->>'target')::numeric) then
          raise exception 'The target must be a whole number.' using errcode = '22023';
        end if;
        v_target := (v_payload->>'target')::numeric::integer;
      end if;
      perform public.cmo_decide_goal(v_row.ref_id, p_action, v_payload->>'goal', v_target);
    when 'correction' then
      perform public.cmo_decide_correction(v_row.ref_id, p_action, v_payload->>'text');
    when 'script', 'price' then
      if v_row.ref_kind = 'work_order' then
        if p_action not in ('approve', 'edit', 'cancel') then
          raise exception 'Choose approve, edit a beat or cancel.' using errcode = '22023';
        end if;
        if p_action = 'edit' then
          select b.beat, b.words into v_n, v_text from public.approval_script_beat(v_row.snapshot->'beats', v_payload) b;
          -- The founder's words are the script they record: kept on the order, the card closes as edited.
          update public.work_orders set brief = jsonb_set(brief, array['storyboard', v_n::text, 'say'], to_jsonb(v_text)),
            updated_at = now()
          where id = v_row.ref_id and user_id = v_user;
          perform public.approval_close(v_row.ref_kind, v_row.ref_id, 'edited');
        else
          perform public.approval_close(v_row.ref_kind, v_row.ref_id, case p_action when 'cancel' then 'skipped' else 'approved' end);
        end if;
        -- The calendar item: approved, the founder records it; cancelled, it is skipped.
        update public.content_items c set status = case p_action when 'cancel' then 'skipped' else 'approved' end,
          decided_at = now(), updated_at = now()
        from public.work_orders o
        where o.id = v_row.ref_id and c.id = o.item_id and c.user_id = v_user and c.status in ('planned', 'drafting', 'in_review');
      else
      if (v_row.kind = 'script' and p_action not in ('approve', 'edit', 'cancel'))
         or (v_row.kind = 'price' and p_action not in ('approve', 'redo', 'cancel')) then
        raise exception '%', case v_row.kind when 'script' then 'Choose approve, edit a beat or cancel.'
          else 'Choose approve, redo a keyframe or cancel.' end using errcode = '22023';
      end if;
      select * into v_step from public.studio_steps where id = v_row.ref_id and user_id = v_user and kind in ('script', 'price') for update;
      if not found or v_step.status <> 'waiting' then
        raise exception 'This card was already decided.' using errcode = 'P0001';
      end if;
      if p_action = 'edit' then
        select b.beat, b.words into v_n, v_text from public.approval_script_beat(v_row.snapshot->'beats', v_payload) b;
        -- The order runner plans the storyboard again with these words (`next`, added in 20261228120000): queued
        -- like any other Studio step, so it waits while the founder's CMO is paused and is retried.
        update public.studio_steps set status = 'cancelled', decision = 'edit', decided_at = now(),
          decision_payload = jsonb_build_object('beat', v_n, 'text', v_text),
          next = '{"tool": "replan"}'::jsonb, next_done_at = null
        where id = v_step.id;
      elsif p_action = 'redo' then
        if jsonb_typeof(v_payload->'index') is distinct from 'number'
           or (v_payload->>'index')::numeric <> trunc((v_payload->>'index')::numeric) then
          raise exception 'Say which keyframe to make again.' using errcode = '22023';
        end if;
        v_n := (v_payload->>'index')::numeric::integer;
        if not exists (select 1 from jsonb_array_elements(v_row.snapshot->'keyframes') k
                       where jsonb_typeof(k->'index') = 'number' and (k->>'index')::numeric = v_n) then
          raise exception 'That keyframe is not on the sheet.' using errcode = '22023';
        end if;
        update public.studio_steps set status = 'approved', decision = 'redo', decided_at = now(),
          decision_payload = jsonb_build_object('index', v_n)
        where id = v_step.id;
      elsif p_action = 'cancel' then
        update public.studio_steps set status = 'cancelled', decision = 'cancel', decided_at = now() where id = v_step.id;
        if v_step.order_id is not null and exists (select 1 from public.work_orders
            where id = v_step.order_id and status not in ('done', 'failed', 'cancelled')) then
          perform public.work_order_move(v_step.order_id, 'cancelled', 'You cancelled the video');
        end if;
      else
        update public.studio_steps set status = 'approved', decision = 'approve', decided_at = now() where id = v_step.id;
      end if;
      end if;
    when 'finished_video' then
      if p_action not in ('approve', 'send_back') then
        raise exception 'Choose approve or send back.' using errcode = '22023';
      end if;
      if p_action = 'approve' then
        -- Closes the card and finishes a video order making this edit (mark_finished owns both).
        perform public.mark_finished(v_row.ref_id, v_row.snapshot->>'document_hash');
      else
        perform public.approval_close(v_row.ref_kind, v_row.ref_id, 'skipped');
        -- A failure is data: the order fails with the founder's reason and the progress check replans it.
        select s.order_id into v_order from public.studio_steps s join public.work_orders o on o.id = s.order_id
        where s.clip_id = v_row.ref_id and o.kind = 'build_video' and o.status not in ('done', 'failed', 'cancelled')
        order by s.created_at desc limit 1;
        if v_order is not null then
          perform public.work_order_move(v_order, 'failed', null, jsonb_build_object('code', 'sent_back',
            'message', coalesce(v_reason, 'The founder sent the video back.'), 'retryable', true,
            'repair_hint', 'Change what the founder asked, then render the video again.'));
        end if;
        -- The founder's own video: they change it in the editor and mark it finished again (a new order).
        for v_order in
          select id from public.work_orders where user_id = v_user and kind = 'post_video'
            and brief->>'clip_id' = v_row.ref_id::text and status not in ('done', 'failed', 'cancelled')
        loop
          perform public.work_order_move(v_order, 'cancelled', 'You sent the video back');
        end loop;
      end if;
    when 'shorts_batch' then
      if p_action not in ('approve', 'send_back') then
        raise exception 'Choose approve or send back.' using errcode = '22023';
      end if;
      select * into v_batch from public.short_batches where id = v_row.ref_id and user_id = v_user for update;
      if not found or v_batch.status <> 'waiting_founder' then
        raise exception 'This card was already decided.' using errcode = 'P0001';
      end if;
      if p_action = 'approve' then
        update public.short_batches set status = 'approved', decided_at = now() where id = v_batch.id;
        update public.shorts set status = 'approved' where batch_id = v_batch.id and status = 'ready';
        -- Each short is its own deliverable, ready for Schedule (P4).
        if v_batch.order_id is not null then
          insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
          select v_user, v_batch.order_id, 'short', 'clip', s.short_clip_id, 'ready'
          from public.shorts s where s.batch_id = v_batch.id and s.status = 'approved' and s.short_clip_id is not null
          on conflict (ref_kind, ref_id) do nothing;
          if exists (select 1 from public.work_orders where id = v_batch.order_id and status not in ('done', 'failed', 'cancelled')) then
            perform public.work_order_move(v_batch.order_id, 'done', 'Shorts approved');
          end if;
        end if;
        perform public.approval_close('short_batch', v_batch.id, 'approved');
      else
        update public.short_batches set status = 'sent_back', decided_at = now() where id = v_batch.id;
        update public.shorts set status = 'sent_back' where batch_id = v_batch.id and status = 'ready';
        -- A failure is data: the replan reads the reason and may not cut the same shorts again (brain.md §6).
        if v_batch.order_id is not null and exists (select 1 from public.work_orders
            where id = v_batch.order_id and status not in ('done', 'failed', 'cancelled')) then
          perform public.work_order_move(v_batch.order_id, 'failed', null, jsonb_build_object('code', 'sent_back',
            'message', coalesce(v_reason, 'The founder sent the shorts back.'), 'retryable', true,
            'repair_hint', 'Cut different ranges from the same finished edit.'));
        end if;
        perform public.approval_close('short_batch', v_batch.id, 'skipped');
      end if;
    when 'slideshow' then
      -- Rendered before the card was raised, so approving runs nothing: the step and its order finish here and the
      -- MP4 becomes the slideshow deliverable Schedule picks up (A3). Text edits happen in the Slides view, which
      -- changes the document and raises a new card.
      if p_action not in ('approve', 'send_back') then
        raise exception 'Choose approve or send back.' using errcode = '22023';
      end if;
      select * into v_step from public.studio_steps where id = v_row.ref_id and user_id = v_user and kind = 'slideshow' for update;
      if not found or v_step.status <> 'waiting' then
        raise exception 'This card was already decided.' using errcode = 'P0001';
      end if;
      if p_action = 'approve' then
        update public.studio_steps set status = 'done', decision = 'approve', decided_at = now() where id = v_step.id;
        if v_step.order_id is not null then
          insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
          values (v_user, v_step.order_id, 'slideshow', 'clip', v_step.clip_id, 'ready')
          on conflict (ref_kind, ref_id) do nothing;
          if exists (select 1 from public.work_orders where id = v_step.order_id and status not in ('done', 'failed', 'cancelled')) then
            perform public.work_order_move(v_step.order_id, 'done', 'Slideshow approved');
          end if;
        end if;
      else
        update public.studio_steps set status = 'cancelled', decision = 'cancel', decided_at = now() where id = v_step.id;
        -- A failure is data: the order fails with the founder's reason and the progress check replans it.
        if v_step.order_id is not null and exists (select 1 from public.work_orders
            where id = v_step.order_id and status not in ('done', 'failed', 'cancelled')) then
          perform public.work_order_move(v_step.order_id, 'failed', null, jsonb_build_object('code', 'sent_back',
            'message', coalesce(v_reason, 'The founder sent the slideshow back.'), 'retryable', true,
            'repair_hint', 'Change what the founder asked, then build the slideshow again.'));
        end if;
      end if;
    when 'schedule' then
      -- Time, account and platform fields change through schedule_change, which raises the card again; the
      -- answer is the new card, so the founder looks at what they now approve.
      if p_action in ('change_time', 'change_account', 'set_options') then
        perform set_config('opencmo.decided_via', '', true);
        return public.schedule_change(v_row.ref_id, p_action, v_payload);
      end if;
      if p_action not in ('approve', 'retry', 'cancel') then
        raise exception 'Choose approve, change the time or account, or cancel.' using errcode = '22023';
      end if;
      select * into v_slot from public.schedule_slots where id = v_row.ref_id and user_id = v_user for update;
      if not found or v_slot.status not in ('proposed', 'failed') then
        raise exception 'This card was already decided.' using errcode = 'P0001';
      end if;
      if p_action = 'cancel' then
        update public.schedule_slots set status = 'cancelled', updated_at = now() where id = v_slot.id;
        perform public.approval_close(v_row.ref_kind, v_row.ref_id, 'skipped');
        -- Skipped on this platform: its caption is skipped too, so no new time is asked for it.
        perform public.schedule_caption_decided(v_slot, 'skipped');
      elsif v_slot.status = 'failed' and now() >= v_slot.window_ends_at then
        -- Too late for this time: never post late. The founder's Retry asks for a new time instead.
        perform public.approval_close(v_row.ref_kind, v_row.ref_id, 'approved');
        perform public.schedule_propose(v_slot.deliverable_id);
      else
        if p_action = 'retry' and v_slot.status <> 'failed' then
          raise exception 'There is nothing to retry.' using errcode = '22023';
        end if;
        perform public.schedule_ready_check(v_slot);
        begin
          update public.schedule_slots set status = 'waiting', updated_at = now() where id = v_slot.id;
        exception when unique_violation then
          raise exception 'This post already has another time on %.', public.schedule_platform_label(v_slot.platform)
            using errcode = 'P0001';
        end;
        perform public.approval_close(v_row.ref_kind, v_row.ref_id, 'approved');
        -- The card showed the caption with the time: approving one approved the other.
        perform public.schedule_caption_decided(v_slot, 'approved');
      end if;
    else
      raise exception 'This card cannot be decided yet.' using errcode = 'P0001';
  end case;
  perform set_config('opencmo.decided_via', '', true);

  select * into v_row from public.approvals where id = p_id;
  if v_reason is not null and v_row.status in ('skipped', 'edited') then
    update public.approvals set reason = v_reason where id = p_id returning * into v_row;
  end if;
  return v_row;
end;
$_$;


--
-- Name: approval_hash(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_hash(p_snapshot jsonb) RETURNS text
    LANGUAGE sql STABLE STRICT
    SET search_path TO 'public'
    AS $$ select encode(extensions.digest(convert_to(public.jcs(p_snapshot), 'UTF8'), 'sha256'), 'hex') $$;


--
-- Name: approval_raise(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_raise(p_user uuid, p_ref_kind text, p_ref_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_snapshot jsonb := public.approval_snapshot(p_ref_kind, p_ref_id);
  v_hash text;
  v_kind text;
  v_id uuid;
  v_expires timestamptz;
  v_prev public.approvals;
  v_status text := 'waiting';
  v_held_until timestamptz;
  -- A schedule card is tied to a time, so it always reaches the founder whatever the day's card budget says. A
  -- failure card is one of them even though it has no deadline of its own.
  v_timed boolean := false;
begin
  if v_snapshot is null then
    return;
  end if;
  v_hash := public.approval_hash(v_snapshot);
  if exists (select 1 from public.approvals
             where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held') and content_hash = v_hash) then
    return;
  end if;
  select * into v_prev from public.approvals
  where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held') for update;
  update public.approvals set status = 'cancelled', decided_at = now()
  where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held');
  v_kind := v_snapshot->>'kind';
  -- A failure card (it carries the last error) waits until the founder decides it: Retry then asks for a new time.
  -- Any other schedule card expires at its time.
  if v_kind = 'schedule' then
    v_timed := true;
    select case when s.error is null then s.publish_at end into v_expires
    from public.schedule_slots s where s.id = p_ref_id;
  end if;
  if v_prev.id is not null then
    -- A replacement keeps its place: not counted again, still held if the old one was.
    v_status := case when v_prev.status = 'held' and not v_timed then 'held' else 'waiting' end;
    v_held_until := case when v_status = 'held' then v_prev.held_until end;
  elsif not public.card_budget_take(p_user, v_timed) then
    v_status := 'held';
    v_held_until := public.card_budget_next_day(p_user);
  end if;
  -- A schedule card carries its time and account in the foot and expires when its time comes (rule 4).
  insert into public.approvals (user_id, kind, department, ref_kind, ref_id, snapshot, content_hash, price_credits,
    post_at, account, expires_at, status, held_until)
  values (p_user, v_kind,
    case v_kind when 'post' then 'writer' when 'reply' then 'sales'
      when 'script' then 'studio' when 'price' then 'studio' when 'finished_video' then 'studio'
      when 'shorts_batch' then 'studio' when 'slideshow' then 'studio' when 'schedule' then 'schedule' else 'brain' end,
    p_ref_kind, p_ref_id, v_snapshot, v_hash,
    case when v_kind in ('script', 'price') then (v_snapshot->>'price_credits')::integer end,
    case when v_kind = 'schedule' then (v_snapshot->>'publish_at')::timestamptz end,
    case when v_kind = 'schedule' then left(v_snapshot->>'handle', 100) end,
    v_expires, v_status, v_held_until)
  returning id into v_id;
  if v_kind = 'schedule' then
    update public.schedule_slots set approval_id = v_id, updated_at = now() where id = p_ref_id;
  end if;
end;
$$;


--
-- Name: approval_refresh(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_refresh(p_ref_kind text, p_ref_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_snapshot jsonb := public.approval_snapshot(p_ref_kind, p_ref_id);
begin
  if v_snapshot is null then
    return;
  end if;
  update public.approvals set snapshot = v_snapshot, content_hash = public.approval_hash(v_snapshot)
  where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held')
    and content_hash is distinct from public.approval_hash(v_snapshot);
end;
$$;


--
-- Name: approval_release_held(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_release_held(p_limit integer DEFAULT 500) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_card public.approvals;
  v_n integer := 0;
begin
  for v_card in
    select * from public.approvals where status = 'held' and held_until <= now()
    order by user_id, created_at limit greatest(1, least(p_limit, 5000))
    for update skip locked
  loop
    if public.card_budget_take(v_card.user_id, false) then
      update public.approvals set status = 'waiting', held_until = null, released_at = now() where id = v_card.id;
      v_n := v_n + 1;
    else
      -- `card_budget_take` counted it as held again on today's row; it tries tomorrow.
      update public.approvals set held_until = public.card_budget_next_day(v_card.user_id) where id = v_card.id;
    end if;
  end loop;
  return v_n;
end;
$$;


--
-- Name: approval_script_beat(jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_script_beat(p_beats jsonb, p_payload jsonb, OUT beat integer, OUT words text) RETURNS record
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $$
begin
  if jsonb_typeof(p_payload->'beat') is distinct from 'number'
     or (p_payload->>'beat')::numeric <> trunc((p_payload->>'beat')::numeric) then
    raise exception 'Say which beat to change.' using errcode = '22023';
  end if;
  beat := (p_payload->>'beat')::numeric::integer;
  words := trim(coalesce(p_payload->>'text', ''));
  if beat < 0 or beat >= coalesce(jsonb_array_length(p_beats), 0) then
    raise exception 'That beat is not in the script.' using errcode = '22023';
  end if;
  if char_length(words) not between 1 and 300 then
    raise exception 'A beat''s words are 1 to 300 characters.' using errcode = '22023';
  end if;
end;
$$;


--
-- Name: approval_show_now(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_show_now(p_ref_kind text, p_ref_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_card public.approvals;
begin
  if v_user is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;

  select * into v_card from public.approvals
  where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held') and user_id = v_user
  for update;

  if v_card.id is null then
    -- Only a post still in review can ask for its card again; anything else has nothing to show.
    if p_ref_kind <> 'content_item' or not exists (
      select 1 from public.content_items where id = p_ref_id and user_id = v_user and status = 'in_review'
    ) then
      raise exception 'This draft has no card to show.' using errcode = 'P0002';
    end if;
    perform public.approval_raise(v_user, p_ref_kind, p_ref_id);
    select * into v_card from public.approvals
    where ref_kind = p_ref_kind and ref_id = p_ref_id and status in ('waiting', 'held') and user_id = v_user
    for update;
    if v_card.id is null then
      raise exception 'This draft has no card to show.' using errcode = 'P0002';
    end if;
  end if;

  if v_card.status = 'held' then
    perform public.card_budget_take(v_user, true);
    update public.approvals set status = 'waiting', held_until = null, released_at = now() where id = v_card.id;
  end if;
  return v_card.id;
end;
$$;


--
-- Name: approval_snapshot(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_snapshot(p_ref_kind text, p_ref_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
    -- A thread (P6 W4) and the time the post goes out (cmo-review-3 1.2): both are what the founder approves.
    select coalesce(case when public.thread_valid(c.body) then jsonb_build_object('thread', c.body->'thread') end, '{}'::jsonb)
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


--
-- Name: approval_snapshot_base(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approval_snapshot_base(p_ref_kind text, p_ref_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v jsonb;
  v_captions jsonb;
begin
  case p_ref_kind
    when 'content_item' then
      select jsonb_build_object('kind', 'post', 'platform', platform, 'day', day, 'idea', idea,
        'text', coalesce(body->>'text', ''),
        'alternates', case when jsonb_typeof(body->'alternates') = 'array' then body->'alternates' else '[]'::jsonb end,
        'rationale', coalesce(body->>'rationale', reason))
        -- The founder's own photos are part of what they approve; a post without any keeps its old hash.
        || case when cardinality(photos) > 0 then jsonb_build_object('photos', to_jsonb(photos)) else '{}'::jsonb end
        -- The X News story the draft opens from (Part B7): shown on the card and part of what the founder approves. A
        -- post without one keeps its old hash.
        || case when jsonb_typeof(body->'news') = 'object' and coalesce(body->'news'->>'name', '') <> '' then
             jsonb_build_object('news', jsonb_build_object(
               'name', left(body->'news'->>'name', 120),
               'url', case when coalesce(body->'news'->>'url', '') ~ '^https://x\.com/i/status/[0-9]{1,19}$' then body->'news'->>'url' else '' end,
               'why', left(coalesce(body->'news'->>'why', ''), 200)))
           else '{}'::jsonb end
      into v from public.content_items where id = p_ref_id;
    when 'opportunity' then
      select jsonb_build_object('kind', 'reply', 'url', url, 'community', community, 'title', title,
        'reply', reply, 'score', score, 'score_parts', score_parts)
        || case when rule is not null then jsonb_build_object('rule', rule, 'rule_why', coalesce(rule_why, '')) else '{}'::jsonb end
      into v from public.opportunities where id = p_ref_id and (rule is distinct from 'skip');
    when 'goal' then
      select jsonb_build_object('kind', 'goal', 'week', week, 'goal', goal, 'metric', metric, 'target', target)
      into v from public.cmo_goals where id = p_ref_id;
    when 'correction' then
      select jsonb_build_object('kind', 'correction', 'rule', rule, 'source_edits', source_edits)
        || case when edit_mode is not null then jsonb_build_object('edit_mode', edit_mode, 'times', times) else '{}'::jsonb end
      into v from public.cmo_corrections where id = p_ref_id;
    when 'studio_step' then
      select case s.kind
        when 'script' then jsonb_build_object('kind', 'script', 'step_id', s.id, 'clip_id', s.clip_id, 'tool', s.tool,
          'title', coalesce(s.card->>'title', ''), 'seconds', s.card->'seconds', 'aspect', s.card->'aspect',
          'beats', case when jsonb_typeof(s.card->'beats') = 'array' then s.card->'beats' else '[]'::jsonb end,
          'price_credits', s.price_credits)
        -- The slideshow as built (B3): its slides, the MP4 and the PNG set of this exact document. Any edit to the
        -- document changes `document_hash` and supersedes the card.
        when 'slideshow' then jsonb_build_object('kind', 'slideshow', 'step_id', s.id, 'clip_id', s.clip_id,
          'title', coalesce(s.card->>'title', ''), 'aspect', s.card->'aspect',
          'slides', case when jsonb_typeof(s.card->'slides') = 'array' then s.card->'slides' else '[]'::jsonb end,
          'document_hash', (select public.editor_document_hash(p.document) from public.editor_projects p where p.clip_id = s.clip_id),
          'mp4_path', s.card->'mp4_path', 'png_set_path', s.card->'png_set_path')
        else jsonb_build_object('kind', 'price', 'step_id', s.id, 'clip_id', s.clip_id, 'tool', s.tool,
          'title', coalesce(s.card->>'title', ''), 'what', coalesce(s.card->>'what', ''), 'seconds', s.card->'seconds',
          'wait_minutes', s.card->'wait_minutes',
          'keyframes', case when jsonb_typeof(s.card->'keyframes') = 'array' then s.card->'keyframes' else '[]'::jsonb end,
          'shots', coalesce(s.card->'shots', '0'::jsonb), 'price_credits', s.price_credits)
        end
      into v from public.studio_steps s where s.id = p_ref_id;
      if v->>'kind' = 'slideshow' then
        v_captions := public.caption_snapshots(array[(v->>'clip_id')::uuid]);
      end if;
    when 'editor_project' then
      select jsonb_build_object('kind', 'finished_video', 'clip_id', c.id, 'title', coalesce(c.hook, ''),
        'document_hash', public.editor_document_hash(p.document),
        'render_task_id', r.id, 'render_path', r.output_path, 'seconds', r.duration)
      into v
      from public.editor_projects p
      join public.clips c on c.id = p.clip_id
      left join lateral (
        select t.id, t.output_path, t.duration from public.tasks t
        where t.clip_id = p.clip_id and t.kind = 'render_document' and t.status = 'done'
          and t.settings_hash = public.editor_document_hash(p.document)
        order by t.finished_at desc nulls last, t.created_at desc
        limit 1
      ) r on true
      where p.clip_id = p_ref_id;
      v_captions := public.caption_snapshots(array[p_ref_id]);
    when 'short_batch' then
      select jsonb_build_object('kind', 'shorts_batch', 'batch_id', b.id, 'parent_clip_id', b.parent_clip_id,
        'title', coalesce(c.hook, ''), 'parent_hash', b.parent_hash,
        'shorts', coalesce((
          select jsonb_agg(jsonb_build_object('short_id', s.id, 'short_clip_id', s.short_clip_id,
            'start', s.source_start, 'end', s.source_end, 'hook', s.hook, 'reason', s.reason)
            order by s.source_start, s.id)
          from public.shorts s where s.batch_id = b.id and s.status <> 'failed'), '[]'::jsonb))
      into v
      from public.short_batches b
      left join public.clips c on c.id = b.parent_clip_id
      where b.id = p_ref_id;
      v_captions := public.caption_snapshots(array(
        select s.short_clip_id from public.shorts s
        where s.batch_id = p_ref_id and s.status <> 'failed' and s.short_clip_id is not null
        order by s.source_start, s.id));
    when 'schedule_slot' then
      -- Content, time, account and the platform's fields: everything the founder approves before it posts
      -- (approval.md rule 1). `content_hash` covers the words and the edit, so a change to either supersedes it.
      select jsonb_build_object('kind', 'schedule', 'slot_id', s.id, 'deliverable_id', s.deliverable_id,
        'deliverable_kind', d.kind, 'platform', s.platform, 'mode', s.mode, 'account_id', s.account_id,
        'handle', a.handle, 'publish_at', to_char(s.publish_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'options', s.options, 'last_error', s.error->>'message')
        || public.schedule_content(s.deliverable_id, s.platform)
      into v
      from public.schedule_slots s
      join public.deliverables d on d.id = s.deliverable_id
      left join public.social_accounts a on a.id = s.account_id
      where s.id = p_ref_id;
    else
      raise exception 'Unknown card source.' using errcode = '22023';
  end case;
  if v is not null and v_captions is not null then
    v := v || jsonb_build_object('captions', v_captions);
  end if;
  return v;
end;
$_$;


--
-- Name: approvals_autopilot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_autopilot() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind = 'post' and new.status in ('waiting', 'held') then
    begin
      new.auto_at := public.post_autopilot_at(new.user_id, new.ref_kind, new.ref_id, new.snapshot);
      -- An edit raises a new card, so the length is asked again each time the words change.
      if new.auto_at is not null and public.post_is_threads_chain(new.ref_id, new.snapshot) then
        new.auto_at := null;
      end if;
    exception when others then
      -- The card matters more than its countdown: it is raised as an ordinary card.
      raise warning 'autopilot for card of % failed: %', new.ref_id, sqlerrm;
      new.auto_at := null;
    end;
  end if;
  return new;
end;
$$;


--
-- Name: approvals_autopilot_skips(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_autopilot_skips() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_platform text := new.snapshot->'proposed'->>'platform';
begin
  if new.status <> 'skipped' or old.status = 'skipped' or old.auto_at is null or v_platform is null then
    return new;
  end if;
  if (select count(*) filter (where a.status = 'skipped') = 3
      from (select status from public.approvals
            where user_id = new.user_id and kind = 'post' and auto_at is not null
              and snapshot->'proposed'->>'platform' = v_platform and status in ('approved', 'edited', 'skipped')
            order by decided_at desc nulls last limit 3) a) then
    update public.profiles
    set autopilot_platforms = array_remove(autopilot_platforms, v_platform),
        autopilot_note = 'Turned off for ' || public.schedule_platform_label(v_platform) || ' after you skipped three posts in a row.'
    where id = new.user_id and v_platform = any (autopilot_platforms);
    update public.approvals set auto_at = null
    where user_id = new.user_id and status in ('waiting', 'held') and auto_at is not null
      and snapshot->'proposed'->>'platform' = v_platform;
  end if;
  return new;
end;
$$;


--
-- Name: approvals_backfill(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_backfill() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_before integer := (select count(*) from public.approvals);
  r record;
begin
  for r in
    select user_id, 'content_item' as ref_kind, id from public.content_items where department = 'post' and status = 'in_review'
    union all select user_id, 'opportunity', id from public.opportunities where status = 'in_review'
    union all select user_id, 'goal', id from public.cmo_goals where status = 'proposed'
    union all select user_id, 'correction', id from public.cmo_corrections where status = 'proposed'
  loop
    perform public.approval_raise(r.user_id, r.ref_kind, r.id);
  end loop;
  return (select count(*) from public.approvals) - v_before;
end;
$$;


--
-- Name: approvals_caption_approve(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_caption_approve() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
begin
  if new.kind not in ('finished_video', 'shorts_batch', 'slideshow') or new.status <> 'approved' or old.status <> 'waiting'
     or coalesce(jsonb_typeof(new.snapshot->'captions'), '') <> 'array' then
    return new;
  end if;
  update public.content_items c set status = 'approved', decided_at = coalesce(c.decided_at, now()), updated_at = now()
  where c.user_id = new.user_id and c.department = 'video' and c.status = 'in_review'
    and c.id in (select (e->>'caption_id')::uuid from jsonb_array_elements(new.snapshot->'captions') e
                 where e->>'caption_id' ~ '^[0-9a-f-]{36}$');
  return new;
end;
$_$;


--
-- Name: approvals_caption_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_caption_rules() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_clips uuid[];
  v_root public.work_orders;
  v_order public.work_orders;
  v_free integer;
  v_profiles text[];
  -- The cut the captions describe: a finished video's document (sent back, edited and raised again, it is a new
  -- cut that needs new words; raised again for its render alone, it is not); a shorts batch is its own cut.
  v_cut text := case when new.kind in ('finished_video', 'slideshow') then new.snapshot->>'document_hash' end;
begin
  if new.kind not in ('finished_video', 'shorts_batch', 'slideshow') or new.status <> 'waiting' then
    return new;
  end if;
  begin
    if exists (select 1 from public.work_orders where user_id = new.user_id and kind = 'write_caption'
               and brief->>'ref_id' = new.ref_id::text and brief->>'document_hash' is not distinct from v_cut
               and status not in ('failed', 'cancelled'))
       or public.cmo_paused(new.user_id) then
      return new;
    end if;
    v_clips := case new.kind
      when 'finished_video' then array[new.ref_id]
      when 'slideshow' then array[(new.snapshot->>'clip_id')::uuid]
      else array(select s.short_clip_id from public.shorts s where s.batch_id = new.ref_id and s.status = 'ready'
                   and s.short_clip_id is not null order by s.source_start, s.id) end;
    if cardinality(v_clips) = 0 then
      return new;
    end if;
    v_profiles := public.caption_targets(new.user_id);
    v_root := public.work_order_week_root(new.user_id);
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_order := public.work_order_create(new.user_id, v_root.week, v_root.id, 'write_caption',
      left('Captions for “' || coalesce(nullif(new.snapshot->>'title', ''), 'your video') || '”', 200),
      jsonb_build_object('objective', 'Write the captions for each platform.', 'ref_kind', new.ref_kind, 'ref_id', new.ref_id,
        'clip_ids', to_jsonb(v_clips), 'profiles', to_jsonb(v_profiles), 'done_when', 'The captions are on the card.')
        || case when v_cut is not null then jsonb_build_object('document_hash', v_cut) else '{}'::jsonb end,
      least(public.cmo_job_price('write_caption'), greatest(v_free, 0)), null, '{}', 'event');
    perform public.writer_order_start(v_order, jsonb_build_object('clip_ids', to_jsonb(v_clips), 'profiles', to_jsonb(v_profiles),
      'ref_kind', new.ref_kind, 'ref_id', new.ref_id));
  exception when others then
    raise warning 'caption rule for card % failed: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: approvals_studio_lesson(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_studio_lesson() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_what text;
  v_title text;
begin
  if new.kind not in ('finished_video', 'shorts_batch', 'slideshow') or new.status <> 'skipped'
     or new.reason is null or char_length(trim(new.reason)) = 0
     or (old.reason is not distinct from new.reason and old.status = new.status) then
    return new;
  end if;
  v_what := case new.kind when 'finished_video' then 'the video' when 'shorts_batch' then 'the shorts' else 'the slideshow' end;
  v_title := nullif(trim(coalesce(new.snapshot->>'title', '')), '');
  -- At the cap (200, as cmo_remember), the least important, oldest note goes.
  if (select count(*) from public.cmo_memories where user_id = new.user_id) >= 200 then
    delete from public.cmo_memories where id in (
      select id from public.cmo_memories where user_id = new.user_id order by importance, created_at limit 1);
  end if;
  insert into public.cmo_memories (user_id, type, kind, topic, importance, body)
  -- type 'feedback': cmo_memories_classify files it as the founder's feedback.
  values (new.user_id, 'feedback', 'preference', 'video', 3,
    left('Sent back ' || v_what || coalesce(' “' || left(v_title, 120) || '”', '') || ': ' || trim(new.reason), 600));
  return new;
exception when others then
  -- A memory is a lesson, never a reason to lose the founder's decision.
  raise warning 'studio lesson for card % not written: %', new.id, sqlerrm;
  return new;
end;
$$;


--
-- Name: approvals_sync(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approvals_sync() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_ref_kind text := tg_argv[0];
  v_status text;
begin
  if tg_op = 'DELETE' then
    perform public.approval_close(v_ref_kind, old.id, 'cancelled');
    return old;
  end if;
  -- One branch per table: a plpgsql expression may only name fields its row has.
  if v_ref_kind = 'content_item' then
    if new.department <> 'post' then
      return new;
    end if;
    if new.status = 'in_review' then
      perform public.approval_raise(new.user_id, v_ref_kind, new.id);
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status = new.status then
      return new;
    end if;
    -- Picking an alternate as written is not an edit; changing the words is.
    v_status := case new.status
      when 'approved' then case
        when new.final_text is null or new.final_text = new.body->>'text'
          or (jsonb_typeof(new.body->'alternates') = 'array' and new.body->'alternates' ? new.final_text) then 'approved'
        else 'edited' end
      when 'published' then 'approved'
      when 'skipped' then 'skipped'
      else 'cancelled' end;
  elsif v_ref_kind = 'opportunity' then
    if new.status = 'in_review' then
      perform public.approval_raise(new.user_id, v_ref_kind, new.id);
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status = new.status then
      return new;
    end if;
    v_status := case new.status when 'replied' then 'approved' else 'skipped' end;
  elsif v_ref_kind = 'goal' then
    if new.status = 'proposed' then
      perform public.approval_raise(new.user_id, v_ref_kind, new.id);
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status = new.status then
      return new;
    end if;
    v_status := case
      when new.status <> 'approved' then 'skipped'
      when tg_op = 'UPDATE' and (new.goal is distinct from old.goal or new.target is distinct from old.target) then 'edited'
      else 'approved' end;
  else
    -- Rules from the founder's ratings (cmo-review-3 2.2) are accepted together on the rating sheet: no card each.
    if new.status = 'proposed' and new.source = 'ratings' then
      return new;
    end if;
    if new.status = 'proposed' then
      perform public.approval_raise(new.user_id, v_ref_kind, new.id);
      return new;
    end if;
    if new.source = 'ratings' and tg_op = 'UPDATE' and old.status = 'proposed' then
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status = new.status then
      return new;
    end if;
    v_status := case
      when new.status <> 'active' then 'skipped'
      when tg_op = 'UPDATE' and new.rule is distinct from old.rule then 'edited'
      else 'approved' end;
  end if;
  perform public.approval_close(v_ref_kind, new.id, v_status);
  return new;
end;
$$;


--
-- Name: auto_transcript_daily_seconds(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.auto_transcript_daily_seconds() RETURNS numeric
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 10800::numeric $$;


--
-- Name: autopilot_min_window(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.autopilot_min_window() RETURNS interval
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select interval '1 hour' $$;


--
-- Name: autopilot_push_due(timestamp with time zone, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.autopilot_push_due(p_now timestamp with time zone, p_until timestamp with time zone) RETURNS TABLE(id uuid, user_id uuid, platform text, auto_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.id, a.user_id, a.snapshot->'proposed'->>'platform', a.auto_at
  from public.approvals a
  where a.status = 'waiting' and a.kind = 'post'
    and a.auto_at > p_now and a.auto_at <= p_until
    and public.post_autopilot_still_on(a)
  order by a.auto_at
  limit 200;
$$;


--
-- Name: best_slots_refresh(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.best_slots_refresh(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules jsonb := public.best_time_rules();
  v_n integer;
begin
  delete from public.best_slots where user_id = p_user;
  insert into public.best_slots (user_id, platform, hour, median_views_per_hour, posts, computed_at)
  select p_user, b.platform, b.hour, percentile_cont(0.5) within group (order by b.views_per_hour), count(*), now()
  from public.best_time_posts(p_user) b
  where b.platform in (
    select platform from public.best_time_posts(p_user) group by platform having count(*) >= (v_rules->>'minPosts')::integer)
  group by b.platform, b.hour
  having count(*) >= (v_rules->>'minPostsPerHour')::integer;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;


--
-- Name: best_time_posts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.best_time_posts(p_user uuid) RETURNS TABLE(item_id uuid, platform text, hour smallint, views_per_hour double precision)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with r as (select public.best_time_rules() as j),
  latest as (
    select distinct on (m.item_id) m.item_id, greatest(m.views, m.impressions) as views, m.measured_at
    from public.post_metrics m
    where m.user_id = p_user
    order by m.item_id, m.measured_at desc
  )
  select p.item_id, public.slot_platform_of(p.platform),
    extract(hour from p.published_at at time zone public.schedule_timezone(p_user))::smallint,
    l.views / greatest(1.0, extract(epoch from l.measured_at - p.published_at) / 3600.0)
  from r, public.published_items(p_user, now() - make_interval(days => (r.j->>'windowDays')::integer)) p
  join latest l on l.item_id = p.item_id
  where l.views is not null
    and public.slot_platform_of(p.platform) in ('x', 'threads', 'linkedin', 'facebook', 'tiktok', 'youtube', 'instagram')
    and p.published_at <= now() - make_interval(hours => (r.j->>'settleHours')::integer)
$$;


--
-- Name: best_time_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.best_time_rules() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select '{"minPosts": 10, "minPostsPerHour": 2, "windowDays": 90, "settleHours": 24}'::jsonb $$;


--
-- Name: billing_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_catalog (
    creem_product_id text NOT NULL,
    slug text NOT NULL,
    kind text NOT NULL,
    plan_id text,
    credits integer NOT NULL,
    price_cents integer NOT NULL,
    "interval" text,
    on_sale boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_catalog_credits_check CHECK ((credits > 0)),
    CONSTRAINT billing_catalog_interval_check CHECK (("interval" = ANY (ARRAY['month'::text, 'year'::text]))),
    CONSTRAINT billing_catalog_kind_check CHECK ((kind = ANY (ARRAY['plan'::text, 'pack'::text]))),
    CONSTRAINT billing_catalog_kind_shape CHECK ((((kind = 'plan'::text) AND (plan_id IS NOT NULL) AND ("interval" IS NOT NULL)) OR ((kind = 'pack'::text) AND (plan_id IS NULL) AND ("interval" IS NULL)))),
    CONSTRAINT billing_catalog_plan_id_check CHECK ((plan_id = ANY (ARRAY['starter'::text, 'creator'::text]))),
    CONSTRAINT billing_catalog_price_cents_check CHECK ((price_cents > 0))
);


--
-- Name: billing_catalog_put_annual(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.billing_catalog_put_annual(p_product_id text, p_price_cents integer DEFAULT 69000) RETURNS public.billing_catalog
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_row public.billing_catalog;
  v_credits integer;
begin
  if p_product_id is null or p_product_id !~ '^prod_[A-Za-z0-9]{4,64}$' then
    raise exception 'Give the Creem product id (prod_…).' using errcode = '22023';
  end if;
  if p_price_cents is null or p_price_cents < 100 or p_price_cents > 1000000 then
    raise exception 'The price is in cents, between 100 and 1,000,000.' using errcode = '22023';
  end if;
  select * into v_row from public.billing_catalog where creem_product_id = p_product_id;
  if found then
    if v_row.kind <> 'plan' or v_row."interval" <> 'year' or v_row.price_cents <> p_price_cents then
      raise exception 'That product is already listed as something else. A price change needs a new Creem product.'
        using errcode = '22023';
    end if;
    update public.billing_catalog set on_sale = true where creem_product_id = p_product_id returning * into v_row;
    return v_row;
  end if;

  select c.credits into v_credits from public.billing_catalog c
  where c.kind = 'plan' and c."interval" = 'month' and c.on_sale
  order by c.sort limit 1;
  if v_credits is null then
    raise exception 'List the monthly plan first: the annual plan grants the same credits each month.' using errcode = '55000';
  end if;

  update public.billing_catalog
  set on_sale = false, slug = left('annual-' || creem_product_id, 100)
  where kind = 'plan' and "interval" = 'year' and slug = 'annual';

  insert into public.billing_catalog (creem_product_id, slug, kind, plan_id, credits, price_cents, "interval", on_sale, sort)
  values (p_product_id, 'annual', 'plan', 'creator', v_credits, p_price_cents, 'year', true, 20)
  returning * into v_row;
  return v_row;
end;
$_$;


--
-- Name: billing_catalog_refuse_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.billing_catalog_refuse_delete() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  raise exception 'A billing product cannot be deleted. Set on_sale to false instead.' using errcode = '55000';
end;
$$;


--
-- Name: billing_switch_target(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.billing_switch_target(p_slug text) RETURNS TABLE(subscription_id text, product_id text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_target public.billing_catalog;
  v_sub public.creem_subscriptions;
begin
  select * into v_target from public.billing_catalog c
  where c.slug = p_slug and c.kind = 'plan' and c."interval" = 'year' and c.on_sale;
  if not found then
    raise exception 'The annual plan is not on sale right now.' using errcode = '22023';
  end if;
  select s.* into v_sub from public.creem_subscriptions s
  where s.user_id = v_user and s.status in ('active', 'trialing', 'scheduled_cancel', 'past_due')
  order by s.status_priority, s.provider_event_at desc
  limit 1;
  if not found then
    raise exception 'You have no plan to switch. Pick a plan first.' using errcode = 'P0002';
  end if;
  if v_sub."interval" = 'year' or v_sub.product_id = v_target.creem_product_id then
    raise exception 'You are already on the annual plan.' using errcode = '22023';
  end if;
  if v_sub.status <> 'active' then
    -- A trial, a card that failed or a cancellation already scheduled: Creem would charge or revive it mid-state.
    raise exception 'Your plan cannot be switched right now. Open Manage billing to sort it out first.' using errcode = 'P0001';
  end if;
  return query select v_sub.subscription_id, v_target.creem_product_id;
end;
$$;


--
-- Name: brand_check_kit(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.brand_check_kit(p_user uuid, p_kit jsonb) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
declare
  v_key text;
  v_font text;
begin
  if p_kit is null or jsonb_typeof(p_kit) <> 'object' or (p_kit->>'version') is distinct from '1' then
    raise exception 'This brand kit is not valid.' using errcode = '22023';
  end if;
  foreach v_key in array array['primary', 'secondary', 'accent', 'text', 'background'] loop
    if coalesce(p_kit->'colors'->>v_key, '') !~ '^#[0-9a-fA-F]{6}$' then
      raise exception 'Brand colors are hex, like #FFD400.' using errcode = '22023';
    end if;
  end loop;
  foreach v_font in array array[p_kit->'fonts'->>'heading', p_kit->'fonts'->>'body'] loop
    if coalesce(v_font, '') !~ '^[A-Za-z0-9 ]{2,40}$' then
      raise exception 'Choose a font from the list.' using errcode = '22023';
    end if;
  end loop;
  if jsonb_typeof(p_kit->'logo') = 'object'
     and coalesce(p_kit->'logo'->>'object', '') !~ ('^' || p_user::text || '/logo-[0-9a-f-]{36}\.png$') then
    raise exception 'Upload the logo again.' using errcode = '22023';
  end if;
end;
$_$;


--
-- Name: brand_logo_allows(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.brand_logo_allows(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $_$
  select p_name ~ ('^' || (select auth.uid())::text || '/logo-[0-9a-f-]{36}\.png$')
    and (select count(*) from storage.objects o
         where o.bucket_id = 'brand' and (storage.foldername(o.name))[1] = (select auth.uid())::text) < 20;
$_$;


--
-- Name: tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    clip_id uuid,
    settings_hash text,
    asset_id uuid,
    job_id uuid,
    payload jsonb,
    status text DEFAULT 'queued'::text NOT NULL,
    attempt integer DEFAULT 0 NOT NULL,
    attempt_id uuid,
    lease_until timestamp with time zone,
    heartbeat_at timestamp with time zone,
    output_path text,
    output jsonb,
    bytes bigint,
    width integer,
    height integer,
    duration numeric,
    error text,
    request_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    editor_revision_id uuid,
    progress real,
    CONSTRAINT tasks_kind_check CHECK ((kind = ANY (ARRAY['probe_media'::text, 'generate'::text, 'render_document'::text, 'render_stills'::text, 'transcribe_media'::text, 'transcribe_asset'::text, 'capture_page'::text, 'publish_media'::text, 'look_check'::text]))),
    CONSTRAINT tasks_progress_check CHECK (((progress IS NULL) OR ((progress >= (0)::double precision) AND (progress <= (1)::double precision)))),
    CONSTRAINT tasks_status_check CHECK ((status = ANY (ARRAY['awaiting_upload'::text, 'awaiting_input'::text, 'queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: cancel_export(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_export(p_task_id uuid) RETURNS public.tasks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_task public.tasks;
begin
  select * into v_task from public.tasks
  where id = p_task_id and user_id = v_user and kind in ('render_document', 'export')
  for update;
  if not found then
    raise exception 'Export not found.' using errcode = 'P0002';
  end if;
  if v_task.status = 'cancelled' then
    return v_task;
  end if;
  if v_task.status not in ('queued', 'running') then
    raise exception 'This export has already finished.' using errcode = 'P0001';
  end if;
  update public.tasks
  set status = 'cancelled', error = 'Export cancelled.', lease_until = null, finished_at = now()
  where id = p_task_id
  returning * into v_task;
  return v_task;
end;
$$;


--
-- Name: cancel_generation(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_generation(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_generation public.generations;
begin
  -- The same lock order as complete_generation: credits, generation, task (C2).
  perform public.lock_credit_owner(v_user);
  select * into v_generation from public.generations where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'Generation not found.' using errcode = 'P0002';
  end if;
  if v_generation.status in ('queued', 'running') then
    update public.tasks
    set status = 'cancelled', error = 'Cancelled.', finished_at = now(), lease_until = null
    where id = v_generation.task_id and status in ('awaiting_input', 'queued', 'running');
  end if;
  select * into v_generation from public.generations where id = p_id;
  return to_jsonb(v_generation);
end;
$$;


--
-- Name: jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    source_url text NOT NULL,
    title text,
    duration_seconds numeric,
    status public.job_status DEFAULT 'queued'::public.job_status NOT NULL,
    clips_requested integer DEFAULT 5 NOT NULL,
    error text,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    watermark boolean DEFAULT true NOT NULL,
    attempt integer DEFAULT 0 NOT NULL,
    attempt_id uuid,
    lease_until timestamp with time zone,
    heartbeat_at timestamp with time zone,
    call_id text,
    name text,
    stage text DEFAULT 'queued'::text NOT NULL,
    progress jsonb,
    pinned boolean DEFAULT false NOT NULL,
    media_manifest jsonb,
    attempt_started_at timestamp with time zone,
    aspect text DEFAULT '9:16'::text NOT NULL,
    layout text DEFAULT 'auto'::text NOT NULL,
    captions boolean DEFAULT true NOT NULL,
    caption_preset text DEFAULT 'bold'::text NOT NULL,
    purging_at timestamp with time zone,
    kind text DEFAULT 'clip'::text NOT NULL,
    CONSTRAINT jobs_aspect_check CHECK ((aspect = ANY (ARRAY['9:16'::text, '1:1'::text, '16:9'::text]))),
    CONSTRAINT jobs_caption_preset_check CHECK ((caption_preset = ANY (ARRAY['bold'::text, 'clean'::text, 'minimal'::text]))),
    CONSTRAINT jobs_kind_check CHECK ((kind = ANY (ARRAY['clip'::text, 'edit'::text]))),
    CONSTRAINT jobs_layout_check CHECK ((layout = ANY (ARRAY['auto'::text, 'fill'::text, 'fit'::text]))),
    CONSTRAINT jobs_media_manifest_size_check CHECK (((media_manifest IS NULL) OR (pg_column_size(media_manifest) < 1000000))),
    CONSTRAINT jobs_name_length_check CHECK ((char_length(name) <= 120)),
    CONSTRAINT jobs_source_url_check CHECK ((((kind = 'edit'::text) AND (source_url = 'editor://blank'::text)) OR ((kind = 'clip'::text) AND ((source_url ~ '^https?://[^[:space:]]+$'::text) OR (source_url ~ (('^storage://'::text || (user_id)::text) || '/[A-Za-z0-9][A-Za-z0-9._-]{0,240}$'::text))))))
);


--
-- Name: cancel_job(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_job(p_job_id uuid) RETURNS public.jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_job public.jobs;
  v_was_running boolean;
  v_refunded int;
begin
  -- Cùng thứ tự profiles -> jobs với settle/finalize để tránh deadlock.
  perform public.lock_credit_owner(v_user);
  select * into v_job from public.jobs
  where id = p_job_id and user_id = v_user for update;
  if not found then
    raise exception 'Project not found.' using errcode = 'P0002';
  end if;
  if v_job.status = 'cancelled' then return v_job; end if;
  if v_job.status not in ('queued', 'running') then
    raise exception 'This project has already finished.' using errcode = '22023';
  end if;
  -- Đọc TRƯỚC lệnh update: `returning * into v_job` ghi đè hàng cũ ngay sau đó.
  v_was_running := v_job.status = 'running';
  update public.jobs set status = 'cancelled', stage = 'cancelled',
    finished_at = now(), lease_until = null
  where id = p_job_id returning * into v_job;
  v_refunded := public.refund_job(p_job_id, 'Refund: project cancelled');
  -- Job đã `running` nghĩa là worker đã tải/giải mã thật. Hoàn đủ thì start rồi
  -- huỷ là một vòng lặp compute miễn phí. Giữ lại 1 credit — ghi thành dòng
  -- ledger RIÊNG chứ không trừ vào số hoàn, để đối soát đọc được cả hai vế.
  -- Job `failed` vẫn hoàn đủ: lỗi thường là của ta, không phải của người dùng.
  -- Review R5: also when exactly 1 was held (every short upload once settle_job_credits ran), and under its own ref
  -- kind, so a Retry's hold and a later settle or refund of the job never absorb or return the fee.
  if v_was_running and v_refunded >= 1 then
    perform public.credit_hold(v_user, 'job_fee', p_job_id, 1, 'Cancelled while running', p_job_id);
  end if;
  update public.tasks set status = 'cancelled', finished_at = now(), lease_until = null
  where status in ('queued', 'running') and (
    job_id = p_job_id or clip_id in (select id from public.clips where job_id = p_job_id)
    or asset_id in (select id from public.media_assets where job_id = p_job_id)
  );
  return v_job;
end;
$$;


--
-- Name: caption_cards_refresh(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caption_cards_refresh(p_clip uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_batch uuid;
  v_d uuid;
  v_slot uuid;
begin
  perform public.approval_refresh('editor_project', p_clip);
  for v_batch in select distinct s.batch_id from public.shorts s where s.short_clip_id = p_clip loop
    perform public.approval_refresh('short_batch', v_batch);
  end loop;
  for v_batch in select st.id from public.studio_steps st where st.clip_id = p_clip and st.kind = 'slideshow' and st.status = 'waiting' loop
    perform public.approval_refresh('studio_step', v_batch);
  end loop;
  -- The founder's own video goes out one card per platform (owner, 2026-11-13): a caption written proposes its
  -- platform's time, and a card already asking shows the new words. Scheduling never fails the caption's save.
  begin
    for v_d in select d.id from public.deliverables d join public.work_orders o on o.id = d.order_id
      where d.ref_kind = 'clip' and d.ref_id = p_clip and d.kind = 'video' and o.kind = 'post_video'
    loop
      perform public.schedule_propose(v_d);
      for v_slot in select id from public.schedule_slots where deliverable_id = v_d and status = 'proposed' loop
        perform public.approval_refresh('schedule_slot', v_slot);
      end loop;
    end loop;
  exception when others then
    raise warning 'schedule rule for the captions of % failed: %', p_clip, sqlerrm;
  end;
end;
$$;


--
-- Name: caption_check(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caption_check(p_profile text, p_text text, p_title text) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $$
declare
  v_profile jsonb := public.platform_profile(p_profile);
  v_label text := v_profile->>'label';
  v_tags integer;
begin
  if v_profile is null or v_profile->>'kind' not in ('caption', 'youtube') then
    raise exception 'Captions are for YouTube.' using errcode = '22023';
  end if;
  if p_text is null or char_length(trim(p_text)) = 0 or char_length(p_text) > (v_profile->>'limit')::integer then
    raise exception 'A % is 1 to % characters.', v_label, to_char((v_profile->>'limit')::integer, 'FM999,999') using errcode = '22023';
  end if;
  if v_profile->>'kind' = 'youtube' then
    if p_title is null or char_length(trim(p_title)) = 0 or char_length(p_title) > (v_profile->>'title')::integer then
      raise exception 'A YouTube title is 1 to % characters.', v_profile->>'title' using errcode = '22023';
    end if;
  elsif p_title is not null then
    raise exception 'Only YouTube has a title.' using errcode = '22023';
  end if;
  if concat_ws(' ', p_title, p_text) ~* '(https?://|www\.|\m[a-z0-9][a-z0-9-]*\.(?!(jsx?|tsx?|mjs|py|rb|css|html?|md|json|ya?ml|txt|sql|vue|svelte)/)[a-z]{2,}/[^[:space:]])' then
    raise exception 'Captions carry no links.' using errcode = '22023';
  end if;
  -- `countHashtags` in lib/cmo/platforms.ts: `#word` with a letter in it, not `#1` or `a#b`.
  select count(*) into v_tags
  from regexp_matches(concat_ws(' ', p_title, p_text), '(^|[^[:alnum:]_&/])#[[:alnum:]_]*[[:alpha:]][[:alnum:]_]*', 'g');
  if v_tags > (v_profile->>'hashtags')::integer then
    raise exception 'A % carries at most % hashtags.', v_label, v_profile->>'hashtags' using errcode = '22023';
  end if;
end;
$$;


--
-- Name: content_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    run_id uuid,
    department text NOT NULL,
    platform text NOT NULL,
    day date NOT NULL,
    idea text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'planned'::text NOT NULL,
    priority text DEFAULT 'medium'::text NOT NULL,
    body jsonb DEFAULT '{}'::jsonb NOT NULL,
    final_text text,
    external_url text,
    decided_at timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    clip_id uuid,
    wants_image boolean DEFAULT false NOT NULL,
    photos text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT content_items_body_check CHECK (((jsonb_typeof(body) = 'object'::text) AND (octet_length((body)::text) <= 16384))),
    CONSTRAINT content_items_clip_check CHECK (((clip_id IS NULL) OR (department = 'video'::text))),
    CONSTRAINT content_items_department_check CHECK ((department = ANY (ARRAY['post'::text, 'sales'::text, 'video'::text]))),
    CONSTRAINT content_items_external_url_check CHECK ((char_length(external_url) <= 500)),
    CONSTRAINT content_items_final_text_check CHECK ((char_length(final_text) <= 4000)),
    CONSTRAINT content_items_idea_check CHECK (((char_length(idea) >= 1) AND (char_length(idea) <= 300))),
    CONSTRAINT content_items_photos_check CHECK ((cardinality(photos) <= 4)),
    CONSTRAINT content_items_platform_check CHECK (((char_length(platform) >= 1) AND (char_length(platform) <= 20))),
    CONSTRAINT content_items_priority_check CHECK ((priority = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
    CONSTRAINT content_items_reason_check CHECK ((char_length(reason) <= 300)),
    CONSTRAINT content_items_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'drafting'::text, 'in_review'::text, 'approved'::text, 'published'::text, 'skipped'::text, 'failed'::text])))
);


--
-- Name: caption_deliver(public.content_items); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caption_deliver(p_caption public.content_items) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_parent public.deliverables;
begin
  select * into v_parent from public.deliverables
  where ref_kind = 'clip' and ref_id = p_caption.clip_id and kind in ('video', 'short', 'slideshow') and user_id = p_caption.user_id
  order by created_at limit 1;
  if not found then
    return;
  end if;
  insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status, parent_id)
  values (p_caption.user_id, v_parent.order_id, 'caption', 'content_item', p_caption.id, 'ready', v_parent.id)
  on conflict (ref_kind, ref_id) do nothing;
  update public.content_items set status = 'approved', decided_at = coalesce(decided_at, now()), updated_at = now()
  where id = p_caption.id and status = 'in_review';
end;
$$;


--
-- Name: caption_profiles(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caption_profiles() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select array['youtube'] $$;


--
-- Name: caption_snapshots(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caption_snapshots(p_clips uuid[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_agg(jsonb_build_object('caption_id', c.id, 'clip_id', c.clip_id, 'profile', c.platform,
      'text', coalesce(c.body->>'text', ''), 'title', c.body->>'title')
    order by array_position(p_clips, c.clip_id), array_position(public.caption_profiles(), c.platform))
  from public.content_items c
  where c.clip_id = any(p_clips) and c.department = 'video'
$$;


--
-- Name: caption_targets(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.caption_targets(p_user uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(
    (select array_agg(p order by array_position(public.caption_profiles(), p))
     from (select distinct public.platform_profile_id(c.platform) as p from public.content_items c
           where c.user_id = p_user and c.department = 'video' and c.clip_id is null
             and c.day between date_trunc('week', current_date)::date and date_trunc('week', current_date)::date + 6) x
     where p = any(public.caption_profiles())),
    public.caption_profiles())
$$;


--
-- Name: captions_credits(numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.captions_credits(p_seconds numeric) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select greatest(1, ceil(p_seconds / 60.0)::int) $$;


--
-- Name: captions_max_seconds(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.captions_max_seconds() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 1800 $$;


--
-- Name: capture_create(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.capture_create(p_url text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_url text := public.normalize_capture_url(p_url);
  v_id uuid;
  v_task uuid;
  v_used integer;
begin
  -- One lock per user: two requests at once can neither both slip under the cap nor both
  -- create the same capture.
  perform public.lock_credit_owner(v_user);
  select id into v_id from public.page_captures
  where user_id = v_user and url = v_url and status in ('pending', 'ready')
    and created_at > now() - interval '24 hours'
  order by created_at desc
  limit 1;
  if found then
    return v_id;
  end if;
  select count(*) into v_used from public.page_captures
  where user_id = v_user and created_at > now() - interval '24 hours';
  if v_used >= public.capture_daily_limit() then
    -- This exact sentence is on the API's 429 allowlist (lib/api/errors.ts).
    raise exception 'You have reached today''s limit for this task. Try again tomorrow.' using errcode = 'P0001';
  end if;
  v_id := gen_random_uuid();
  insert into public.page_captures (id, user_id, url) values (v_id, v_user, v_url);
  insert into public.tasks (user_id, kind, payload, status, request_id)
  values (v_user, 'capture_page',
          jsonb_build_object('capture_id', v_id, 'url', v_url, 'width', 1280, 'max_height', 8000),
          'queued', gen_random_uuid())
  returning id into v_task;
  update public.page_captures set task_id = v_task where id = v_id;
  return v_id;
end;
$$;


--
-- Name: capture_daily_limit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.capture_daily_limit() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 30 $$;


--
-- Name: card_budget_next_day(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.card_budget_next_day(p_user uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select (((now() at time zone public.schedule_timezone(p_user))::date + 1)::timestamp) at time zone public.schedule_timezone(p_user)
$$;


--
-- Name: card_budget_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.card_budget_rules() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select '{"perDay": 10}'::jsonb $$;


--
-- Name: card_budget_take(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.card_budget_take(p_user uuid, p_force boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_day date := (now() at time zone public.schedule_timezone(p_user))::date;
  v_raised integer;
begin
  insert into public.card_budget (user_id, day) values (p_user, v_day) on conflict (user_id, day) do nothing;
  select raised into v_raised from public.card_budget where user_id = p_user and day = v_day for update;
  if p_force or v_raised < (public.card_budget_rules()->>'perDay')::integer then
    update public.card_budget set raised = raised + 1 where user_id = p_user and day = v_day;
    return true;
  end if;
  update public.card_budget set held = held + 1 where user_id = p_user and day = v_day;
  return false;
end;
$$;


--
-- Name: charge_caption_translation(uuid, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.charge_caption_translation(p_clip_id uuid, p_seconds numeric) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_clip public.clips;
  v_credits int;
  v_row public.caption_translations;
begin
  v_clip := public.owned_clip(p_clip_id, v_user);
  if p_seconds is null or p_seconds <= 0 then
    raise exception 'These captions are empty.' using errcode = '22023';
  end if;
  if p_seconds > public.captions_max_seconds() then
    raise exception 'Translation works on up to % minutes of captions at a time.', public.captions_max_seconds() / 60
      using errcode = '22023';
  end if;
  v_credits := public.captions_credits(p_seconds);
  perform public.lock_credit_owner(v_user);
  if public.credit_balance(v_user) < v_credits then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_credits, public.credit_balance(v_user) using errcode = 'P0001';
  end if;
  insert into public.caption_translations (user_id, clip_id, credits)
  values (v_user, p_clip_id, v_credits) returning * into v_row;
  perform public.credit_hold(v_user, 'caption_translation', v_row.id, v_credits, 'Caption translation', v_clip.job_id);
  return jsonb_build_object('charge_id', v_row.id, 'credits', v_credits);
end;
$$;


--
-- Name: check_transcript_body(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_transcript_body(p_body text) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
declare
  v_json jsonb;
begin
  if p_body is null or octet_length(p_body) >= 524288 then
    raise exception 'These captions are too large to save.' using errcode = '22023';
  end if;
  begin
    v_json := p_body::jsonb;
  exception when others then
    raise exception 'These captions are not valid JSON.' using errcode = '22023';
  end;
  if jsonb_typeof(v_json) <> 'array' or exists (
    select 1 from jsonb_array_elements(v_json) as segment
    where jsonb_typeof(segment) <> 'object'
       or jsonb_typeof(segment -> 'text') is distinct from 'string'
       or jsonb_typeof(segment -> 'words') is distinct from 'array'
  ) then
    raise exception 'These captions have an unexpected shape.' using errcode = '22023';
  end if;
end;
$$;


--
-- Name: editor_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editor_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clip_id uuid NOT NULL,
    number integer NOT NULL,
    source_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'export'::text NOT NULL,
    label text,
    document jsonb NOT NULL,
    CONSTRAINT editor_revisions_document_check CHECK (((document IS NULL) OR (octet_length((document)::text) < 262144))),
    CONSTRAINT editor_revisions_kind_check CHECK ((kind = ANY (ARRAY['export'::text, 'agent'::text, 'manual'::text]))),
    CONSTRAINT editor_revisions_label_check CHECK (((label IS NULL) OR ((char_length(label) >= 1) AND (char_length(label) <= 200)))),
    CONSTRAINT editor_revisions_source_hash_check CHECK ((source_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: checkpoint_editor_project(uuid, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.checkpoint_editor_project(p_clip_id uuid, p_kind text, p_label text, p_expected_version integer DEFAULT NULL::integer) RETURNS public.editor_revisions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.editor_projects;
  v_hash text;
  v_latest public.editor_revisions;
  v_revision public.editor_revisions;
begin
  if p_kind is null or p_kind not in ('agent', 'manual') then
    raise exception 'Invalid checkpoint kind.' using errcode = '22023';
  end if;
  if p_label is null or char_length(trim(p_label)) = 0 or char_length(p_label) > 200 then
    raise exception 'A checkpoint needs a short label.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);

  select p.* into v_row
  from public.editor_projects p
  where p.clip_id = p_clip_id
  for update;

  if not found then
    raise exception 'This clip has no editor project yet.' using errcode = 'P0002';
  end if;
  -- Same refusal as save_editor_document: the write that follows would fail on this version.
  if p_expected_version is not null and v_row.version is distinct from p_expected_version then
    raise exception 'This clip was changed in another tab.' using errcode = 'P0409';
  end if;

  v_hash := public.editor_document_hash(v_row.document);

  select r.* into v_latest
  from public.editor_revisions r
  where r.clip_id = p_clip_id
  order by r.number desc
  limit 1;

  if found and v_latest.source_hash = v_hash and v_latest.kind = p_kind then
    return v_latest;
  end if;

  insert into public.editor_revisions (clip_id, number, source_hash, document, kind, label)
  values (p_clip_id, coalesce(v_latest.number, 0) + 1, v_hash, v_row.document, p_kind, trim(p_label))
  returning * into v_revision;

  return v_revision;
end;
$$;


--
-- Name: cmo_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    input jsonb DEFAULT '{}'::jsonb NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    output jsonb,
    attempt integer DEFAULT 0 NOT NULL,
    lease_until timestamp with time zone,
    started_at timestamp with time zone,
    credits integer DEFAULT 0 NOT NULL,
    not_before timestamp with time zone,
    CONSTRAINT cmo_runs_credits_check CHECK ((credits >= 0)),
    CONSTRAINT cmo_runs_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT cmo_runs_input_check CHECK (((jsonb_typeof(input) = 'object'::text) AND (octet_length((input)::text) <= 4096))),
    CONSTRAINT cmo_runs_kind_check CHECK ((kind = ANY (ARRAY['onboard'::text, 'plan_week'::text, 'post_draft'::text, 'sales_scan'::text, 'competitor_research'::text, 'pull_metrics'::text, 'summarize_memory'::text, 'review_week'::text, 'write_caption'::text, 'write_video_brief'::text, 'write_slides'::text, 'publish_post'::text, 'niche_video_research'::text, 'distill_ratings'::text, 'repurpose_post'::text, 'photo_caption'::text, 'sales_reply_drafts'::text, 'compose_check'::text]))),
    CONSTRAINT cmo_runs_output_check CHECK (((output IS NULL) OR ((jsonb_typeof(output) = 'object'::text) AND (octet_length((output)::text) <= 16384)))),
    CONSTRAINT cmo_runs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT cmo_runs_steps_check CHECK (((jsonb_typeof(steps) = 'array'::text) AND (octet_length((steps)::text) <= 16384)))
);


--
-- Name: claim_cmo_run(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_cmo_run(p_run_id uuid DEFAULT NULL::uuid, p_lease_seconds integer DEFAULT 300) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.cmo_runs;
  v_dead public.cmo_runs;
begin
  for v_dead in
    update public.cmo_runs set status = 'failed', error = 'This task stopped too many times.', finished_at = now(), lease_until = null
    where status = 'running' and kind <> 'onboard' and lease_until < now() and attempt >= 3
      and not public.cmo_paused(user_id)
    returning *
  loop
    perform public.cmo_refund_run(v_dead);
  end loop;
  -- A paused founder's run gives its attempt back, as `cmo_defer_run` does: pausing is not a failure, and three
  -- pauses must not fail it for good.
  update public.cmo_runs set status = 'queued', lease_until = null,
    attempt = case when public.cmo_paused(user_id) then greatest(0, attempt - 1) else attempt end,
    not_before = case when public.cmo_paused(user_id) then 'infinity'::timestamptz else not_before end
  where status = 'running' and kind <> 'onboard' and lease_until < now() and (attempt < 3 or public.cmo_paused(user_id));

  select * into v_row from public.cmo_runs r
  where status = 'queued' and (p_run_id is null or id = p_run_id)
    and (not_before is null or not_before <= now())
    and not public.cmo_paused(r.user_id)
  order by created_at
  for update skip locked
  limit 1;
  if not found then
    return null;
  end if;

  update public.cmo_runs
  set status = 'running', attempt = attempt + 1, started_at = coalesce(started_at, now()),
      lease_until = now() + make_interval(secs => greatest(30, least(p_lease_seconds, 900)))
  where id = v_row.id
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: claim_job_attempt(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_job_attempt(p_job_id uuid, p_lease_seconds integer DEFAULT 120) RETURNS SETOF public.jobs
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.jobs
  set status = 'running',
      attempt = attempt + 1,
      attempt_id = gen_random_uuid(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      heartbeat_at = now(),
      attempt_started_at = now(),
      call_id = null
  where id = p_job_id and status = 'queued'
  returning *;
$$;


--
-- Name: claim_next_job_attempt(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_next_job_attempt(p_lease_seconds integer DEFAULT 120) RETURNS SETOF public.jobs
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.jobs
  set status = 'running',
      attempt = attempt + 1,
      attempt_id = gen_random_uuid(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      heartbeat_at = now(),
      attempt_started_at = now(),
      call_id = null
  where id = (
    select id from public.jobs
    where status = 'queued'
    order by created_at
    for update skip locked
    limit 1
  )
  returning *;
$$;


--
-- Name: claim_next_task(text[], integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_next_task(p_kinds text[], p_lease_seconds integer DEFAULT 120, p_max_running integer DEFAULT NULL::integer) RETURNS SETOF public.tasks
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.tasks
  set status = 'running',
      attempt = attempt + 1,
      attempt_id = gen_random_uuid(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      heartbeat_at = now(),
      started_at = coalesce(started_at, now())
  where id = (
    select t.id from public.tasks t
    where t.status = 'queued' and t.kind = any(p_kinds)
      and (p_max_running is null
           or (select count(*) from public.tasks r where r.status = 'running' and r.kind = any(p_kinds)) < p_max_running)
    -- A task waiting over 10 minutes goes first, so a low-priority kind (publish_media, look_check) never starves
    -- behind requeued work. Then the user with the fewest running tasks, then kind order and age: fair across users,
    -- priority within one.
    order by (t.created_at < now() - interval '10 minutes') desc,
      (select count(*) from public.tasks r where r.status = 'running' and r.user_id = t.user_id),
      array_position(p_kinds, t.kind), t.created_at
    -- `skip locked`: parallel claims never take the same task.
    for update skip locked
    limit 1
  )
  returning *;
$$;


--
-- Name: claim_task(uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_task(p_task_id uuid, p_lease_seconds integer DEFAULT 120, p_max_running integer DEFAULT NULL::integer) RETURNS SETOF public.tasks
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.tasks
  set status = 'running',
      attempt = attempt + 1,
      attempt_id = gen_random_uuid(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      heartbeat_at = now(),
      started_at = coalesce(started_at, now())
  where id = p_task_id and status = 'queued'
    -- Every container busy: the task stays queued and the sweep takes it when one frees up.
    and (p_max_running is null or (select count(*) from public.tasks r where r.status = 'running') < p_max_running)
  returning *;
$$;


--
-- Name: cleanup_started_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cleanup_started_at() RETURNS timestamp with time zone
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select clock_timestamp(); $$;


--
-- Name: cmo_accept_corrections(uuid, uuid[], text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_accept_corrections(p_round uuid, p_ids uuid[], p_texts text[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_n integer := coalesce(cardinality(p_ids), 0);
  v_text text;
  v_before public.cmo_corrections;
  v_after public.cmo_corrections;
  v_done integer := 0;
begin
  if v_n > 5 or v_n <> coalesce(cardinality(p_texts), 0) then
    raise exception 'Send each ticked rule with its words.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.cmo_corrections where user_id = v_user and round_id = p_round and source = 'ratings') then
    raise exception 'These rules were not found.' using errcode = 'P0002';
  end if;
  for i in 1 .. v_n loop
    v_text := trim(coalesce(p_texts[i], ''));
    if char_length(v_text) not between 3 and 200 then
      raise exception 'Write each rule in 3 to 200 characters.' using errcode = '22023';
    end if;
    select * into v_before from public.cmo_corrections
    where id = p_ids[i] and user_id = v_user and round_id = p_round and source = 'ratings' and status = 'proposed' for update;
    if not found then
      raise exception 'This rule was already decided.' using errcode = 'P0001';
    end if;
    update public.cmo_corrections set status = 'active', rule = v_text, decided_at = now()
    where id = v_before.id returning * into v_after;
    -- Kept with the founder's words: "From your ratings" either way (the founder edits on the sheet).
    perform public.cmo_voice_rule_event(v_before, v_after, 'ratings');
    v_done := v_done + 1;
  end loop;
  update public.cmo_corrections set status = 'rejected', decided_at = now()
  where user_id = v_user and round_id = p_round and source = 'ratings' and status = 'proposed';
  return v_done;
end;
$$;


--
-- Name: cmo_add_item(text, text, date, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_add_item(p_department text, p_idea text, p_day date, p_reason text DEFAULT ''::text, p_body jsonb DEFAULT '{}'::jsonb) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_platform text;
  v_row public.content_items;
begin
  if p_department is null or p_department not in ('post', 'sales', 'video') then
    raise exception 'Pick X, Reddit or video for this task.' using errcode = '22023';
  end if;
  if p_idea is null or char_length(trim(p_idea)) = 0 or char_length(p_idea) > 300 then
    raise exception 'Write the idea in 300 characters or fewer.' using errcode = '22023';
  end if;
  if p_day is null or p_day < current_date or p_day > current_date + 13 then
    raise exception 'Pick a day in the next two weeks.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_reason, '')) > 300 then
    raise exception 'Keep the reason under 300 characters.' using errcode = '22023';
  end if;
  if p_body is null or jsonb_typeof(p_body) <> 'object' or octet_length(p_body::text) > 4096 then
    raise exception 'This task has too much detail.' using errcode = '22023';
  end if;
  -- Trần mục còn mở: một agent chat lặp vòng không được đổ đầy lịch.
  if (select count(*) from public.content_items where user_id = v_user and status = 'planned' and day >= current_date) >= 40 then
    raise exception 'Your calendar is full for the next two weeks. Remove an item first.' using errcode = 'P0001';
  end if;
  v_platform := case p_department when 'post' then 'X' when 'sales' then 'Reddit' else 'Shorts' end;
  insert into public.content_items (user_id, department, platform, day, idea, reason, body)
  values (v_user, p_department, v_platform, p_day, trim(p_idea), coalesce(trim(p_reason), ''), p_body || jsonb_build_object('source', 'cmo_chat'))
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: cmo_apply_onboarding_answers(uuid, boolean, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_apply_onboarding_answers(p_user uuid, p_handle_given boolean DEFAULT false, p_sells_given boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_profile public.profiles;
  v_doc public.marketing_documents;
  v_channels jsonb;
begin
  select * into v_profile from public.profiles where id = p_user;
  if not found then
    return;
  end if;

  if v_profile.x_handle is not null then
    -- The same lock `save_marketing_document` takes, so a version number is never taken twice.
    perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':doc:product', 1713));
    select * into v_doc from public.marketing_documents where user_id = p_user and kind = 'product' order by version desc limit 1;
    if found and (coalesce(btrim(v_doc.body->>'x_handle'), '') = ''
        or (p_handle_given and lower(regexp_replace(btrim(v_doc.body->>'x_handle'), '^@', '')) <> lower(v_profile.x_handle))) then
      insert into public.marketing_documents (user_id, kind, version, body, created_by)
      values (p_user, 'product', v_doc.version + 1, v_doc.body || jsonb_build_object('x_handle', '@' || v_profile.x_handle), 'user');
    end if;
  end if;

  -- "Who do you sell to?" in the founder's words: it replaces the website's guess at the ideal customer (a Strategy the
  -- agent wrote), or any icp when the founder answers now; a later edit of their own is not overwritten by a re-apply.
  if v_profile.sells_to is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':doc:strategy', 1713));
    select * into v_doc from public.marketing_documents where user_id = p_user and kind = 'strategy' order by version desc limit 1;
    if found and (p_sells_given or v_doc.created_by = 'agent') and v_doc.body->>'icp' is distinct from v_profile.sells_to then
      insert into public.marketing_documents (user_id, kind, version, body, created_by)
      values (p_user, 'strategy', v_doc.version + 1, v_doc.body || jsonb_build_object('icp', v_profile.sells_to), 'user');
    end if;
  end if;

  if v_profile.post_platforms is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':doc:post_plan', 1713));
    select * into v_doc from public.marketing_documents where user_id = p_user and kind = 'post_plan' order by version desc limit 1;
    v_channels := public.documents_v2_channels(v_profile.post_platforms);
    if found and jsonb_array_length(v_channels) > 0 and v_doc.body->'channels' is distinct from v_channels then
      insert into public.marketing_documents (user_id, kind, version, body, created_by)
      values (p_user, 'post_plan', v_doc.version + 1, v_doc.body || jsonb_build_object('channels', v_channels), 'user');
    end if;
  end if;
end;
$$;


--
-- Name: cmo_as_written(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_as_written() RETURNS real
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 0.95::real $$;


--
-- Name: cmo_brain_started(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_brain_started(p_input jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select coalesce(p_input->>'source', '') in ('schedule', 'event', 'replan') $$;


--
-- Name: marketing_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.marketing_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    body jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketing_documents_body_check CHECK (((jsonb_typeof(body) = 'object'::text) AND (octet_length((body)::text) <= 65536))),
    CONSTRAINT marketing_documents_created_by_check CHECK ((created_by = ANY (ARRAY['agent'::text, 'user'::text]))),
    CONSTRAINT marketing_documents_kind_check CHECK ((kind = ANY (ARRAY['product'::text, 'strategy'::text, 'competitors'::text, 'post_plan'::text, 'brand'::text, 'calendar'::text, 'content_strategy'::text]))),
    CONSTRAINT marketing_documents_version_check CHECK ((version >= 1))
);


--
-- Name: cmo_chat_save_document(text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_chat_save_document(p_kind text, p_body jsonb) RETURNS public.marketing_documents
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.marketing_documents;
begin
  v_row := public.save_marketing_document(p_kind, p_body, null);
  update public.marketing_documents set created_by = 'agent' where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: cmo_corrections_ban_risk(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_corrections_ban_risk() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_message text;
begin
  if tg_op = 'UPDATE' and new.rule is not distinct from old.rule and new.status is not distinct from old.status then
    return new;
  end if;
  -- A rule turned off is not followed: it may stay as it is.
  if new.status = 'rejected' then
    return new;
  end if;
  v_message := public.sales_ban_risk(new.rule, false);
  if v_message is null then
    return new;
  end if;
  -- A proposal a job made (from edits or ratings) is dropped; the founder's own words or approval is refused.
  if tg_op = 'INSERT' and (auth.uid() is null or new.status = 'proposed') then
    return null;
  end if;
  raise exception '%', v_message using errcode = '22023';
end;
$$;


--
-- Name: cmo_day_fill_idea(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_day_fill_idea(p_user uuid, p_run uuid, p_item uuid, p_idea text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid;
  v_idea text := left(btrim(coalesce(p_idea, '')), 300);
begin
  if v_idea = '' then
    return false;
  end if;
  if not exists (
    select 1 from public.cmo_runs r
    where r.id = p_run and r.user_id = p_user and r.kind = 'post_draft' and r.status = 'running'
      and (r.input->>'item_id' = p_item::text or r.input->>'item_id' is null)
  ) then
    return false;
  end if;
  update public.content_items
  set idea = v_idea, updated_at = now()
  where id = p_item and user_id = p_user and department = 'post' and status = 'planned' and body->>'planned_from' = 'day_fill'
  returning id into v_id;
  return v_id is not null;
end;
$$;


--
-- Name: cmo_corrections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_corrections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    rule text NOT NULL,
    source_edits jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    edit_mode text,
    times integer,
    source text DEFAULT 'edits'::text NOT NULL,
    round_id uuid,
    CONSTRAINT cmo_corrections_edit_mode_check CHECK ((edit_mode = ANY (ARRAY['TOO_SALESY'::text, 'WRONG_VOICE'::text, 'INVENTED_CLAIM'::text, 'TOO_LONG'::text, 'HOOK_REWRITTEN'::text, 'CTA_REMOVED'::text]))),
    CONSTRAINT cmo_corrections_mode_times_check CHECK (((edit_mode IS NULL) = (times IS NULL))),
    CONSTRAINT cmo_corrections_rule_check CHECK (((char_length(rule) >= 3) AND (char_length(rule) <= 200))),
    CONSTRAINT cmo_corrections_source_check CHECK ((source = ANY (ARRAY['edits'::text, 'ratings'::text, 'founder'::text]))),
    CONSTRAINT cmo_corrections_source_edits_check CHECK (((jsonb_typeof(source_edits) = 'array'::text) AND (octet_length((source_edits)::text) <= 8192))),
    CONSTRAINT cmo_corrections_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'active'::text, 'rejected'::text]))),
    CONSTRAINT cmo_corrections_times_check CHECK (((times >= 1) AND (times <= 100)))
);


--
-- Name: cmo_decide_correction(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_decide_correction(p_id uuid, p_action text, p_text text DEFAULT NULL::text) RETURNS public.cmo_corrections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.cmo_corrections;
  v_before public.cmo_corrections;
  v_text text := nullif(trim(coalesce(p_text, '')), '');
begin
  if p_action is null or p_action not in ('approve', 'edit', 'reject') then
    raise exception 'Choose approve, edit or reject.' using errcode = '22023';
  end if;
  if p_action = 'edit' and (v_text is null or char_length(v_text) < 3 or char_length(v_text) > 200) then
    raise exception 'Write the rule in 3 to 200 characters.' using errcode = '22023';
  end if;
  select * into v_row from public.cmo_corrections where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'Rule not found.' using errcode = 'P0002';
  end if;
  if v_row.status = 'rejected' or (v_row.status = 'active' and p_action <> 'reject') then
    raise exception 'This rule was already decided.' using errcode = 'P0001';
  end if;
  v_before := v_row;
  update public.cmo_corrections
  set status = case p_action when 'reject' then 'rejected' else 'active' end,
      rule = case p_action when 'edit' then v_text else rule end,
      decided_at = now()
  where id = v_row.id
  returning * into v_row;
  -- The page's history (cmo-review-3 2.3): kept as learned, or in the founder's own words.
  perform public.cmo_voice_rule_event(v_before, v_row,
    case when p_action = 'approve' then case v_row.source when 'ratings' then 'ratings' else 'edits' end else 'you' end);
  return v_row;
end;
$$;


--
-- Name: cmo_goals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    run_id uuid,
    week date NOT NULL,
    goal text NOT NULL,
    metric text NOT NULL,
    target integer NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    result integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT cmo_goals_goal_check CHECK (((char_length(goal) >= 3) AND (char_length(goal) <= 300))),
    CONSTRAINT cmo_goals_metric_check CHECK ((metric = ANY (ARRAY['posts'::text, 'replies'::text, 'views'::text]))),
    CONSTRAINT cmo_goals_result_check CHECK ((result >= 0)),
    CONSTRAINT cmo_goals_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT cmo_goals_target_check CHECK (((target >= 1) AND (target <= 1000000))),
    CONSTRAINT cmo_goals_week_check CHECK ((EXTRACT(isodow FROM week) = (1)::numeric))
);


--
-- Name: cmo_decide_goal(uuid, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_decide_goal(p_id uuid, p_action text, p_goal text DEFAULT NULL::text, p_target integer DEFAULT NULL::integer) RETURNS public.cmo_goals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.cmo_goals;
begin
  if p_action is null or p_action not in ('approve', 'reject') then
    raise exception 'Choose approve or reject.' using errcode = '22023';
  end if;
  if p_goal is not null and (char_length(trim(p_goal)) < 3 or char_length(p_goal) > 300) then
    raise exception 'Describe the goal in 3 to 300 characters.' using errcode = '22023';
  end if;
  if p_target is not null and (p_target < 1 or p_target > 1000000) then
    raise exception 'The target must be between 1 and 1,000,000.' using errcode = '22023';
  end if;
  update public.cmo_goals
  set status = case p_action when 'approve' then 'approved' else 'rejected' end,
      -- A new target rewrites the old number in the CMO's wording, or the card would read
      -- "3 posts" above "0 of 4 posts approved".
      goal = coalesce(
        nullif(trim(p_goal), ''),
        case when p_target is not null and p_target <> target
          then regexp_replace(goal, '\m' || target || '\M', p_target::text)
          else goal end
      ),
      target = coalesce(p_target, target),
      decided_at = now()
  where id = p_id and user_id = v_user
  returning * into v_row;
  if not found then
    raise exception 'Goal not found.' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;


--
-- Name: opportunities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.opportunities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    run_id uuid,
    platform text DEFAULT 'reddit'::text NOT NULL,
    url text NOT NULL,
    community text DEFAULT ''::text NOT NULL,
    title text NOT NULL,
    author text DEFAULT ''::text NOT NULL,
    snippet text DEFAULT ''::text NOT NULL,
    posted_at timestamp with time zone,
    comments integer DEFAULT 0 NOT NULL,
    score integer NOT NULL,
    score_parts jsonb DEFAULT '[]'::jsonb NOT NULL,
    reply text,
    priority text DEFAULT 'medium'::text NOT NULL,
    status text DEFAULT 'in_review'::text NOT NULL,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    gen jsonb DEFAULT '{}'::jsonb NOT NULL,
    rule text,
    rule_why text,
    min_karma integer,
    min_account_age_days integer,
    person_status text DEFAULT 'found'::text NOT NULL,
    status_at timestamp with time zone,
    reply_url text,
    replied_at timestamp with time zone,
    reach_level text DEFAULT 'reply_first'::text NOT NULL,
    reach jsonb DEFAULT '{}'::jsonb NOT NULL,
    dm_draft text,
    dm_drafted_at timestamp with time zone,
    nudge_draft text,
    nudge_drafted_at timestamp with time zone,
    contacted_via text,
    CONSTRAINT opportunities_author_check CHECK ((char_length(author) <= 100)),
    CONSTRAINT opportunities_comments_check CHECK ((comments >= 0)),
    CONSTRAINT opportunities_community_check CHECK ((char_length(community) <= 100)),
    CONSTRAINT opportunities_contacted_via_check CHECK ((contacted_via = ANY (ARRAY['dm'::text, 'email'::text]))),
    CONSTRAINT opportunities_dm_draft_check CHECK ((char_length(dm_draft) <= 1000)),
    CONSTRAINT opportunities_gen_check CHECK (((jsonb_typeof(gen) = 'object'::text) AND (octet_length((gen)::text) <= 256))),
    CONSTRAINT opportunities_min_account_age_days_check CHECK (((min_account_age_days >= 0) AND (min_account_age_days <= 3650))),
    CONSTRAINT opportunities_min_karma_check CHECK (((min_karma >= 0) AND (min_karma <= 1000000))),
    CONSTRAINT opportunities_nudge_draft_check CHECK ((char_length(nudge_draft) <= 1000)),
    CONSTRAINT opportunities_person_status_check CHECK ((person_status = ANY (ARRAY['found'::text, 'replied'::text, 'answered_back'::text, 'talking'::text, 'signed_up'::text, 'customer'::text, 'not_interested'::text]))),
    CONSTRAINT opportunities_platform_check CHECK ((platform = ANY (ARRAY['reddit'::text, 'hn'::text, 'facebook'::text, 'threads'::text]))),
    CONSTRAINT opportunities_priority_check CHECK ((priority = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
    CONSTRAINT opportunities_reach_check CHECK (((jsonb_typeof(reach) = 'object'::text) AND (octet_length((reach)::text) <= 2048))),
    CONSTRAINT opportunities_reach_level_check CHECK ((reach_level = ANY (ARRAY['reply_first'::text, 'dm_ready'::text, 'email_ready'::text]))),
    CONSTRAINT opportunities_reply_check CHECK ((char_length(reply) <= 3000)),
    CONSTRAINT opportunities_reply_or_skip CHECK (((reply IS NOT NULL) OR (rule = 'skip'::text))),
    CONSTRAINT opportunities_reply_url_check CHECK ((char_length(reply_url) <= 500)),
    CONSTRAINT opportunities_rule_check CHECK ((rule = ANY (ARRAY['safe'::text, 'requires_disclosure'::text, 'no_product_mention'::text, 'not_verified'::text, 'skip'::text, 'mention_ok'::text, 'help_only'::text]))),
    CONSTRAINT opportunities_rule_why_check CHECK ((char_length(rule_why) <= 200)),
    CONSTRAINT opportunities_score_check CHECK (((score >= 0) AND (score <= 100))),
    CONSTRAINT opportunities_score_parts_check CHECK (((jsonb_typeof(score_parts) = 'array'::text) AND (octet_length((score_parts)::text) <= 8192))),
    CONSTRAINT opportunities_snippet_check CHECK ((char_length(snippet) <= 1200)),
    CONSTRAINT opportunities_status_check CHECK ((status = ANY (ARRAY['in_review'::text, 'replied'::text, 'dismissed'::text]))),
    CONSTRAINT opportunities_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 400))),
    CONSTRAINT opportunities_url_check CHECK (((char_length(url) <= 500) AND (((platform = 'reddit'::text) AND (url ~ '^https://(www\.|old\.)?reddit\.com/'::text)) OR ((platform = 'hn'::text) AND (url ~ '^https://news\.ycombinator\.com/item\?id=[0-9]{1,12}$'::text)) OR ((platform = 'facebook'::text) AND (url ~ '^https://www\.facebook\.com/groups/[A-Za-z0-9._-]{1,100}/(posts|permalink)/[0-9]{1,30}/?$'::text)) OR ((platform = 'threads'::text) AND (url ~ '^https://www\.threads\.com/@[A-Za-z0-9._]{1,30}/post/[A-Za-z0-9_-]{1,40}$'::text)))))
);


--
-- Name: cmo_decide_opportunity(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_decide_opportunity(p_id uuid, p_action text, p_reason text DEFAULT NULL::text, p_text text DEFAULT NULL::text) RETURNS public.opportunities
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.opportunities;
  v_final text := nullif(trim(coalesce(p_text, '')), '');
begin
  if p_action is null or p_action not in ('replied', 'dismissed') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  if v_final is not null and (p_action <> 'replied' or char_length(v_final) > 3000) then
    raise exception 'Only a reply you posted, up to 3000 characters, is saved with it.' using errcode = '22023';
  end if;
  -- The founder edits and posts by hand: the reply that counts is the one they say they posted (P5 F3).
  update public.opportunities set status = p_action, decided_at = now(), reply = coalesce(v_final, reply)
  where id = p_id and user_id = v_user and status = 'in_review' and (p_action = 'dismissed' or reply is not null)
  returning * into v_row;
  if not found then
    if exists(select 1 from public.opportunities where id = p_id and user_id = v_user) then
      raise exception 'This conversation was already decided.' using errcode = 'P0001';
    end if;
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;
  if p_action = 'dismissed' and p_reason is not null and char_length(trim(p_reason)) > 0 then
    insert into public.cmo_memories (user_id, type, body)
    values (v_user, 'feedback', left('Dismissed the Reddit thread "' || left(v_row.title, 120) || '": ' || trim(p_reason), 600));
  end if;
  -- Whether the product was named is read from that final text, never from the draft's intent: the 1-in-10 rule
  -- counts what went out.
  insert into public.cmo_draft_outcomes (user_id, item_id, department, action, model, prompt_version, mentioned_product)
  values (v_user, p_id, 'sales', p_action, left(coalesce(v_row.gen->>'model', ''), 100), left(coalesce(v_row.gen->>'prompt_version', ''), 40),
    case when p_action = 'replied' then public.product_mentioned(v_user, v_row.reply) end)
  on conflict (department, item_id) do nothing;
  return v_row;
end;
$$;


--
-- Name: cmo_decide_post(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_decide_post(p_id uuid, p_action text, p_text text DEFAULT NULL::text, p_reason text DEFAULT NULL::text) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_text text;
  v_versions text[];
  v_best real;
  v_best_index smallint;
  v_sim real;
  v_profile text;
  v_label text;
  v_limit integer;
  v_core boolean := false;
  v_outcome uuid;
  v_note uuid;
begin
  if p_action is null or p_action not in ('approve', 'skip') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_post', 1713));
  select * into v_row from public.content_items
  where id = p_id and user_id = v_user and department = 'post'
  for update;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'in_review' then
    raise exception 'This post was already decided.' using errcode = 'P0001';
  end if;
  -- A post on a platform without a post profile was planned for X (every post before P3).
  v_profile := public.platform_profile_id(v_row.platform);
  if v_profile is null or public.platform_profile(v_profile)->>'kind' <> 'post' then
    v_profile := 'x';
  end if;
  v_label := public.platform_profile(v_profile)->>'label';
  v_limit := (public.platform_profile(v_profile)->>'limit')::integer;
  -- A core post is written once for every platform it goes to, to the core profile's limit: its first target's own
  -- limit does not apply (Threads cuts a long one into a chain when it posts).
  v_core := cardinality(public.post_targets(v_row.id)) > 1;
  if v_core then
    v_limit := (public.platform_profile('core')->>'limit')::integer;
  end if;

  if p_action = 'skip' then
    update public.content_items set status = 'skipped', decided_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    insert into public.cmo_draft_outcomes (user_id, item_id, department, action, model, prompt_version, platform)
    values (v_user, p_id, 'post', 'skip', left(coalesce(v_row.body->'gen'->>'model', ''), 100),
            left(coalesce(v_row.body->'gen'->>'prompt_version', ''), 40), v_profile)
    on conflict (department, item_id) do nothing
    returning id into v_outcome;
    -- The reason is remembered once: as the decision's voice note, or, when no note is written (no outcome, a
    -- failure), as feedback, so Writer never reads the same skip twice.
    if p_reason is not null and char_length(trim(p_reason)) > 0 then
      v_note := null;
      if v_outcome is not null then
        begin
          v_note := (public.voice_note_write(v_outcome, left(trim(p_reason), 400))).id;
        exception when others then
          raise warning 'voice note for decision % failed: %', v_outcome, sqlerrm;
        end;
      end if;
      if v_note is null then
        insert into public.cmo_memories (user_id, type, topic, body)
        values (v_user, 'feedback', 'post', left('Skipped the ' || v_label || ' post "' || left(v_row.idea, 120) || '": ' || trim(p_reason), 600));
      end if;
    end if;
    return v_row;
  end if;

  v_text := coalesce(nullif(trim(p_text), ''), v_row.body->>'text');
  if v_text is null or char_length(v_text) = 0 then
    raise exception 'This post is empty.' using errcode = '22023';
  end if;
  if char_length(v_text) > v_limit then
    if v_core then
      raise exception 'A post that goes to several platforms can be at most % characters.', to_char(v_limit, 'FM999,999')
        using errcode = '22023';
    end if;
    raise exception 'Posts on % can be at most % characters.', v_label, to_char(v_limit, 'FM999,999') using errcode = '22023';
  end if;
  if (select count(*) from public.operation_log
      where user_id = v_user and platform = v_profile and action = 'approve' and at > now() - interval '1 day') >= 10 then
    raise exception 'You can approve 10 posts for % a day. Try again tomorrow.', v_label using errcode = 'P0001';
  end if;
  insert into public.operation_log (user_id, platform, action, target) values (v_user, v_profile, 'approve', p_id::text);
  update public.content_items set status = 'approved', final_text = v_text, decided_at = now(), updated_at = now()
  where id = p_id returning * into v_row;

  -- Version 0 is `text`, 1–2 the alternates, in the order the card shows them.
  v_versions := array[v_row.body->>'text'] || coalesce(array(
    select jsonb_array_elements_text(v_row.body->'alternates')
    where jsonb_typeof(v_row.body->'alternates') = 'array'), '{}');
  for i in 1 .. least(coalesce(array_length(v_versions, 1), 0), 3) loop
    continue when v_versions[i] is null;
    v_sim := case when v_versions[i] = v_text then 1 else extensions.similarity(v_versions[i], v_text) end;
    if v_best is null or v_sim > v_best then
      v_best := v_sim;
      v_best_index := i - 1;
    end if;
  end loop;
  -- A post approved as written is labelled at once; its voice note comes from the outcome's own trigger.
  insert into public.cmo_draft_outcomes (
    user_id, item_id, department, action, chosen_version, similarity, edit_mode, classified_at, model, prompt_version, platform
  ) values (
    v_user, p_id, 'post', 'approve', v_best_index, v_best,
    case when v_best >= public.cmo_as_written() then 'NO_MEANINGFUL_EDIT' end,
    case when v_best >= public.cmo_as_written() then now() end,
    left(coalesce(v_row.body->'gen'->>'model', ''), 100), left(coalesce(v_row.body->'gen'->>'prompt_version', ''), 40),
    v_profile
  )
  on conflict (department, item_id) do nothing;
  return v_row;
end;
$$;


--
-- Name: cmo_defer_run(uuid, integer, integer, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_defer_run(p_run uuid, p_attempt integer, p_seconds integer, p_steps jsonb DEFAULT NULL::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.cmo_runs
  set status = 'queued', lease_until = null, attempt = greatest(0, attempt - 1),
      not_before = now() + make_interval(secs => greatest(5, least(p_seconds, 3600))),
      steps = coalesce(p_steps, steps)
  where id = p_run and attempt = p_attempt and status = 'running';
  return found;
end;
$$;


--
-- Name: cmo_dispatch_count(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_dispatch_count(p_limit integer DEFAULT 10) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select count(*)::integer from (
    select 1 from public.cmo_runs r
    where not public.cmo_paused(r.user_id)
      and ((r.status = 'queued' and (r.not_before is null or r.not_before <= now()))
        or (r.status = 'running' and r.kind <> 'onboard' and r.lease_until < now() and r.attempt < 3))
    limit greatest(1, least(coalesce(p_limit, 10), 100))
  ) x;
$$;


--
-- Name: cmo_draft_outcomes_backfill_platform(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_draft_outcomes_backfill_platform() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_n integer;
begin
  update public.cmo_draft_outcomes o set platform = public.platform_profile_id(c.platform)
  from public.content_items c
  where o.platform is null and o.department = 'post' and c.id = o.item_id and public.platform_profile_id(c.platform) is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;


--
-- Name: cmo_draft_outcomes_learn(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_draft_outcomes_learn() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.edit_mode is null or (tg_op = 'UPDATE' and old.edit_mode is not distinct from new.edit_mode) then
    return new;
  end if;
  if coalesce(current_setting('opencmo.autopilot', true), '') = 'on' or new.auto then
    return new;
  end if;
  begin
    perform public.voice_note_write(new.id);
    perform public.correction_from_edits(new.id);
  exception when others then
    raise warning 'learning from decision % failed: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: cmo_draft_outcomes_platform(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_draft_outcomes_platform() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.platform is null and new.department = 'post' then
    select public.platform_profile_id(c.platform) into new.platform from public.content_items c where c.id = new.item_id;
  end if;
  return new;
end;
$$;


--
-- Name: cmo_edit_correction(uuid, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_edit_correction(p_id uuid, p_text text DEFAULT NULL::text, p_active boolean DEFAULT NULL::boolean) RETURNS public.cmo_corrections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.cmo_corrections;
  v_before public.cmo_corrections;
  v_text text := nullif(trim(coalesce(p_text, '')), '');
begin
  if p_text is not null and (v_text is null or char_length(v_text) not between 3 and 200) then
    raise exception 'Write the rule in 3 to 200 characters.' using errcode = '22023';
  end if;
  if v_text is null and p_active is null then
    raise exception 'Change the words, or turn the rule on or off.' using errcode = '22023';
  end if;
  select * into v_row from public.cmo_corrections where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'Rule not found.' using errcode = 'P0002';
  end if;
  if v_row.status = 'proposed' then
    raise exception 'Decide this rule on its card first.' using errcode = 'P0001';
  end if;
  v_before := v_row;
  update public.cmo_corrections
  set rule = coalesce(v_text, rule),
      status = case when p_active is null then status when p_active then 'active' else 'rejected' end,
      decided_at = now()
  where id = v_row.id
  returning * into v_row;
  perform public.cmo_voice_rule_event(v_before, v_row, 'you');
  return v_row;
end;
$$;


--
-- Name: cmo_enqueue(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_enqueue(p_user uuid, p_kind text, p_input jsonb) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.cmo_runs;
  v_price integer := public.cmo_job_price(p_kind);
  v_key text := case when p_kind in ('post_draft', 'write_caption', 'write_video_brief', 'write_slides', 'publish_post')
    then coalesce(p_input->>'item_id', p_input->>'order_id') end;
begin
  if p_kind is null or p_kind = 'onboard' or public.cmo_job_daily_limit(p_kind) <= 0 then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or octet_length(p_input::text) > 4096 then
    raise exception 'This request is not valid.' using errcode = '22023';
  end if;
  -- The founder's Claude inbox is gone (2026-11-14): `brain` once made a paid founder's run free, and `inbox` named
  -- the item a replay answered. Neither means anything now; an old client that still sends them pays as anyone does.
  p_input := p_input - 'brain' - 'inbox';
  if public.cmo_paused(p_user) then
    raise exception 'Your CMO is paused. Resume it to start new work.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':cmo_run', 1713));

  select * into v_row from public.cmo_runs
  where user_id = p_user and kind = p_kind and status in ('queued', 'running')
    -- A running run whose lease ran out is still in flight: claim_cmo_run puts it back in the queue. Treating it as
    -- gone made a second run and a second hold, and both ran (review R5).
    -- Without an item or order, only the same request is the same run: two posts with two briefs are two runs
    -- (review R4; the second brief used to be dropped while the chat said it had started).
    and (case when v_key is null then (input - 'brain' - 'inbox') = p_input
              else coalesce(input->>'item_id', input->>'order_id') = v_key end)
  order by created_at desc limit 1;
  if found then
    return v_row;
  end if;

  -- Included in the plan but not free: reply drafts are paid work at no extra cost (wave 2).
  if p_kind = 'sales_reply_drafts' and not public.cmo_paid(p_user) then
    perform public.cmo_plan_required();
  end if;

  -- Read under the lock above, so two requests at once cannot both be the free one.
  if v_price > 0 and public.cmo_first_run_free(p_user, p_kind) then
    v_price := 0;
  elsif v_price > 0 and not public.cmo_paid(p_user) then
    perform public.cmo_plan_required();
  end if;

  -- The fair-use pause (wave 2): a used-up allowance stops new searches until the reset, not drafts of work in hand.
  if v_price > 0 then
    perform public.cmo_usage_paused_check(p_user, p_kind);
  end if;

  if (select count(*) from public.cmo_runs
      where user_id = p_user and kind = p_kind and created_at > now() - interval '1 day') >= public.cmo_job_daily_limit(p_kind) then
    raise exception 'You have reached today''s limit for this task. Try again tomorrow.' using errcode = 'P0001';
  end if;
  if v_price > 0 and public.credit_balance(p_user) < v_price then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_price, public.credit_balance(p_user) using errcode = 'P0001';
  end if;

  insert into public.cmo_runs (user_id, kind, status, input, credits)
  values (p_user, p_kind, 'queued', p_input, v_price) returning * into v_row;
  if v_price > 0 then
    perform public.credit_hold(p_user, 'cmo_run', v_row.id, v_price, 'CMO hold');
  end if;
  return v_row;
end;
$$;


--
-- Name: cmo_expire_planned(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_expire_planned(p_days integer DEFAULT 2) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item record;
  v_order record;
  v_count integer := 0;
begin
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'Invalid number of days.' using errcode = '22023';
  end if;
  for v_item in
    select c.id from public.content_items c
    where c.status = 'planned' and c.department in ('post', 'sales') and c.day < current_date - p_days
      -- A run already named this item: it drafts it, or finds it gone and gives the credit back.
      and not exists (
        select 1 from public.cmo_runs r
        where r.user_id = c.user_id and r.status in ('queued', 'running') and r.input->>'item_id' = c.id::text)
    order by c.day, c.id
    for update of c skip locked
  loop
    for v_order in
      select o.id from public.work_orders o where o.item_id = v_item.id and o.status in ('queued', 'deferred')
    loop
      perform public.work_order_move(v_order.id, 'cancelled', 'Its day passed before it was drafted');
    end loop;
    delete from public.content_items where id = v_item.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;


--
-- Name: cmo_fail_claude_runs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_fail_claude_runs() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_run public.cmo_runs;
  v_count integer := 0;
begin
  for v_run in
    select * from public.cmo_runs where status = 'queued' and input->>'brain' = 'claude' order by created_at for update skip locked
  loop
    -- Through `complete_cmo_run`, like any failed run: its refund and the triggers that fail its work order run too.
    update public.cmo_runs set status = 'running', attempt = attempt + 1, started_at = coalesce(started_at, now())
    where id = v_run.id returning * into v_run;
    perform public.complete_cmo_run(v_run.id, v_run.attempt, false, null,
      'This task was waiting for your own Claude, which OpenCMO no longer uses. Ask for it again.');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;


--
-- Name: cmo_fill_day_slots(uuid, date, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_fill_day_slots(p_user uuid, p_day date, p_items jsonb) RETURNS SETOF jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item jsonb;
  v_slot integer;
  v_targets jsonb;
  v_id uuid;
begin
  if p_user is null or p_day is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 5 then
    raise exception 'These slots are not valid.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cmo_fill_day_slots:' || p_user::text || ':' || p_day::text, 0));
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item->'slot') <> 'number' or (v_item->>'slot')::numeric not in (0, 1, 2, 3, 4) then
      continue;
    end if;
    v_slot := (v_item->>'slot')::int;
    v_targets := public.posting_plan_targets(v_item->'targets');
    if v_targets is null then
      continue;
    end if;
    if exists (select 1 from public.content_items
               where user_id = p_user and department = 'post' and day = p_day
                 and jsonb_typeof(body->'slot') = 'number' and (body->>'slot')::int = v_slot) then
      continue;
    end if;
    insert into public.content_items (user_id, department, platform, day, idea, reason, body)
    values (p_user, 'post', left(coalesce(public.platform_profile(v_targets->>0)->>'label', 'X'), 20), p_day,
      'Today''s post, from your content plan', 'A slot your posting plan has and the week plan did not fill.',
      jsonb_build_object('slot', v_slot, 'targets', v_targets, 'news', 'hook', 'planned_from', 'day_fill'))
    returning id into v_id;
    return next jsonb_build_object('id', v_id, 'slot', v_slot);
  end loop;
  return;
end;
$$;


--
-- Name: cmo_first_draft_after_plan(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_first_draft_after_plan() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind = 'plan_week' and new.status = 'done' and old.status is distinct from 'done'
     and new.input->>'source' = 'onboarding'
     -- A plan that ended in the old Claude inbox wrote no week: nothing to draft from.
     and not (coalesce(new.output, '{}'::jsonb) ? 'waiting_for') then
    begin
      perform public.cmo_enqueue(new.user_id, 'post_draft', jsonb_build_object('source', 'onboarding'));
    exception when others then
      -- A refused draft (paused CMO, no credits, daily limit) must not undo the plan; the daily loop drafts instead.
      raise warning 'first draft not queued for %: %', new.user_id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;


--
-- Name: cmo_first_run_free(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_first_run_free(p_user uuid, p_kind text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_user is not null
    and p_kind in ('plan_week', 'post_draft', 'sales_scan')
    and not public.cmo_paid(p_user)
    -- The free scan searches from the documents onboarding writes: none yet, no free scan.
    and (p_kind <> 'sales_scan' or exists (
      select 1 from public.marketing_documents d where d.user_id = p_user and d.kind = 'product'
    ))
    and (
      not exists (
        select 1 from public.cmo_runs r
        where r.user_id = p_user and r.kind = p_kind and r.status in ('queued', 'running', 'done')
      )
      -- One more free scan after one that found no one (wave 2): the founder edits Strategy and tries again.
      or (p_kind = 'sales_scan'
        and not exists (
          select 1 from public.cmo_runs r
          where r.user_id = p_user and r.kind = 'sales_scan' and r.status in ('queued', 'running', 'done')
            -- coalesce: a done scan with no verdict (an older run) is not one that found no one.
            and not coalesce(r.status = 'done' and r.credits = 0 and r.output->>'verdict' = 'none', false)
        )
        and (select count(*) from public.cmo_runs r
             where r.user_id = p_user and r.kind = 'sales_scan' and r.status = 'done') < 2)
    )
    -- A failed run gives the free run back, at most twice: runs made to fail cannot become free work every day.
    and (select count(*) from public.cmo_runs r where r.user_id = p_user and r.kind = p_kind and r.status = 'failed') < 3;
$$;


--
-- Name: cmo_free_onboard_runs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_free_onboard_runs() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 2 $$;


--
-- Name: cmo_funnel_report(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_funnel_report(p_days integer DEFAULT 30) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_since timestamptz;
  v_result jsonb;
begin
  if not exists (select 1 from public.app_owners where email = v_email) then
    raise exception 'Not available.' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 365 then
    raise exception 'Pick 1 to 365 days.' using errcode = '22023';
  end if;
  v_since := date_trunc('day', now() at time zone 'utc') at time zone 'utc' - make_interval(days => p_days - 1);

  with cohort as (
    select u.id, u.created_at
    from auth.users u
    where u.created_at >= v_since
      and lower(coalesce(u.email, '')) not in (select email from public.app_owners)
  ),
  firsts as (
    select c.id, c.created_at,
      (select min(e.at) from public.product_events e where e.user_id = c.id and e.kind = 'onboarded') as onboarded_at,
      (select min(e.at) from public.product_events e where e.user_id = c.id and e.kind = 'approve') as approved_at,
      (select min(e.at) from public.product_events e where e.user_id = c.id and e.kind = 'schedule') as scheduled_at,
      (select min(e.at) from public.product_events e where e.user_id = c.id and e.kind = 'posted') as posted_at,
      -- Active: approved something in the last 7 days, counted only for accounts at least 7 days old.
      exists (select 1 from public.product_events e where e.user_id = c.id and e.kind = 'approve' and e.at >= now() - interval '7 days')
        as active_7d,
      public.cmo_paid(c.id) as paid,
      exists (select 1 from public.cmo_runs r where r.user_id = c.id and r.kind = 'sales_scan' and r.status = 'done' and r.output->>'free' = 'true') as free_scan,
      exists (select 1 from public.opportunities o where o.user_id = c.id) as found_someone,
      public.first_touch_channel((select p.first_touch from public.profiles p where p.id = c.id)) as channel
    from cohort c
  ),
  median as (
    select
      percentile_cont(0.5) within group (order by extract(epoch from onboarded_at - created_at)) filter (where onboarded_at is not null) as onboarded_s,
      percentile_cont(0.5) within group (order by extract(epoch from approved_at - created_at)) filter (where approved_at is not null) as approved_s,
      percentile_cont(0.5) within group (order by extract(epoch from posted_at - created_at)) filter (where posted_at is not null) as posted_s
    from firsts
  )
  select jsonb_build_object(
    'since', v_since,
    'steps', jsonb_build_array(
      jsonb_build_object('step', 'signed_up', 'users', (select count(*) from firsts)),
      jsonb_build_object('step', 'onboarded', 'users', (select count(*) from firsts where onboarded_at is not null)),
      jsonb_build_object('step', 'free_scan', 'users', (select count(*) from firsts where free_scan)),
      jsonb_build_object('step', 'found', 'users', (select count(*) from firsts where found_someone)),
      jsonb_build_object('step', 'approved', 'users', (select count(*) from firsts where approved_at is not null)),
      jsonb_build_object('step', 'scheduled', 'users', (select count(*) from firsts where scheduled_at is not null)),
      jsonb_build_object('step', 'posted', 'users', (select count(*) from firsts where posted_at is not null)),
      jsonb_build_object('step', 'paid', 'users', (select count(*) from firsts where paid))
    ),
    'median_seconds', (select jsonb_build_object('onboarded', round(onboarded_s), 'approved', round(approved_s), 'posted', round(posted_s)) from median),
    'active_7d', jsonb_build_object(
      'eligible', (select count(*) from firsts where created_at <= now() - interval '7 days'),
      'active', (select count(*) from firsts where created_at <= now() - interval '7 days' and active_7d),
      'paid_eligible', (select count(*) from firsts where created_at <= now() - interval '7 days' and paid),
      'paid_active', (select count(*) from firsts where created_at <= now() - interval '7 days' and paid and active_7d)
    ),
    -- Accounts still here, plus the anonymous outcomes of those deleted since (free accounts go after 30 days).
    'by_channel', coalesce((select jsonb_agg(ch order by ch.signed_up desc) from (
      select channel, sum(signed_up)::integer as signed_up, sum(free_scan)::integer as free_scan,
        sum(found_n)::integer as found, sum(paid)::integer as paid
      from (
        select channel, 1 as signed_up, free_scan::int as free_scan, found_someone::int as found_n, paid::int as paid from firsts
        union all
        select o.channel, 1, o.free_scan::int, (o.people_found > 0)::int, o.paid::int
        from public.signup_outcomes o where o.signup_day >= (v_since at time zone 'utc')::date
      ) x group by channel
    ) ch), '[]'::jsonb),
    'by_week', coalesce((select jsonb_agg(w order by w.week) from (
      select date_trunc('week', created_at at time zone 'utc')::date as week,
        count(*) as signed_up,
        count(onboarded_at) as onboarded,
        count(approved_at) as approved,
        count(posted_at) as posted,
        count(*) filter (where paid) as paid
      from firsts group by 1
    ) w), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;


--
-- Name: cmo_job_daily_limit(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_job_daily_limit(p_kind text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_kind when 'plan_week' then 5 when 'post_draft' then 10 when 'sales_scan' then 3
    when 'competitor_research' then 2 when 'pull_metrics' then 2 when 'summarize_memory' then 1 when 'review_week' then 1
    when 'write_caption' then 20 when 'publish_post' then 100
    -- cmo-review-3 2.2: one rating round a day (`cmo_rate_drafts`), with room for a retry.
    when 'distill_ratings' then 2
    when 'repurpose_post' then 20
    when 'sales_reply_drafts' then 5
    when 'compose_check' then 30
    else 0 end
$$;


--
-- Name: cmo_job_price(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_job_price(p_kind text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_kind when 'plan_week' then 1 when 'post_draft' then 1 when 'sales_scan' then 5
    when 'competitor_research' then 2 when 'pull_metrics' then 0 when 'summarize_memory' then 0 when 'review_week' then 0
    when 'write_caption' then 1 when 'write_video_brief' then 1 when 'publish_post' then 0 when 'niche_video_research' then 2
    when 'repurpose_post' then 1
    when 'photo_caption' then 1
    -- Included in the plan (wave 2); `cmo_enqueue` keeps it paid-only.
    when 'sales_reply_drafts' then 0
    -- The Composer's AI check (2026-11-25).
    when 'compose_check' then 1
    else 0 end
$$;


--
-- Name: cmo_label_outcome(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_label_outcome(p_user uuid, p_item uuid, p_code text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_mode text := case when p_code in ('TOO_SALESY', 'WRONG_VOICE', 'INVENTED_CLAIM', 'TOO_LONG', 'HOOK_REWRITTEN') then p_code end;
begin
  if p_code is null then
    return;
  end if;
  update public.cmo_draft_outcomes
  set reason_code = p_code,
      labelled_by = case when v_mode is not null then 'founder' else labelled_by end,
      edit_mode = coalesce(v_mode, edit_mode),
      classified_at = case when v_mode is not null then now() else classified_at end
  where user_id = p_user and item_id = p_item and department = 'post'
    and (action = 'skip' or edit_mode is distinct from 'NO_MEANINGFUL_EDIT');
end;
$$;


--
-- Name: cmo_library_theme_names(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_library_theme_names(p_user uuid, p_limit integer DEFAULT 30) RETURNS SETOF text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select t.name from public.library_themes t
  left join public.library_entries e on e.theme_id = t.id
  where t.user_id = p_user
  group by t.id, t.name
  order by count(e.opportunity_id) desc, t.name
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
$$;


--
-- Name: cmo_library_top_themes(uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_library_top_themes(p_user uuid, p_days integer DEFAULT 14, p_limit integer DEFAULT 5) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with e as (
    select le.* from public.library_entries le
    where le.user_id = p_user and le.theme_id is not null
      and coalesce(le.posted_at, le.created_at) > now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))
  ), t as (
    select th.id, th.name, count(*)::integer as n
    from public.library_themes th join e on e.theme_id = th.id
    where th.user_id = p_user
    group by th.id, th.name
    order by n desc, th.name
    limit least(greatest(coalesce(p_limit, 5), 1), 20)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'count', t.n, 'entries', (
    select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
      select jsonb_build_object('opportunityId', e.opportunity_id, 'summary', e.summary, 'platform', e.platform,
        'community', e.community, 'postedAt', e.posted_at, 'quotes', e.quotes) j,
        coalesce(e.posted_at, e.created_at) at
      from e where e.theme_id = t.id
      order by coalesce(e.posted_at, e.created_at) desc limit 5
    ) x)) order by t.n desc, t.name), '[]'::jsonb)
  from t;
$$;


--
-- Name: cmo_mark_answered_back(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_mark_answered_back(p_user uuid, p_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.opportunities o set person_status = 'answered_back', status_at = now()
  where o.id = p_id and o.user_id = p_user and o.person_status = 'replied';
  return found;
end;
$$;


--
-- Name: cmo_mark_opportunity_skip(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_mark_opportunity_skip(p_user uuid, p_run uuid, p_id uuid, p_why text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (
    select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind = 'sales_reply_drafts'
  ) then
    raise exception 'Run not found.' using errcode = 'P0002';
  end if;
  update public.opportunities o set
    rule = 'skip',
    rule_why = left(nullif(btrim(coalesce(p_why, '')), ''), 200)
  where o.id = p_id and o.user_id = p_user and o.status = 'in_review' and o.reply = '' and o.rule is distinct from 'skip';
  return found;
end;
$$;


--
-- Name: cmo_mark_posted(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_mark_posted(p_id uuid, p_url text DEFAULT NULL::text) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_url text := nullif(trim(coalesce(p_url, '')), '');
  v_profile text;
begin
  select * into v_row from public.content_items where id = p_id and user_id = v_user and status = 'approved' for update;
  if not found then
    raise exception 'Approve the post before marking it as posted.' using errcode = 'P0001';
  end if;
  v_profile := coalesce(public.platform_profile_id(v_row.platform), 'x');
  if public.platform_profile(v_profile)->>'kind' is distinct from 'post' then
    v_profile := 'x';
  end if;
  if v_url is not null then
    if v_profile = 'threads' and v_url !~ '^https://(www\.)?threads\.(net|com)/@[A-Za-z0-9_.]{1,30}/post/[A-Za-z0-9_-]{1,64}' then
      raise exception 'Paste the link to your post on Threads, like https://www.threads.com/@you/post/abc.' using errcode = '22023';
    elsif v_profile = 'linkedin'
      and v_url !~ '^https://(www\.)?linkedin\.com/(posts/[A-Za-z0-9_%.-]{1,255}|feed/update/urn:li:(activity|share|ugcPost):[0-9]{1,25})' then
      raise exception 'Paste the link to your post on LinkedIn, like https://www.linkedin.com/feed/update/urn:li:activity:123.' using errcode = '22023';
    elsif v_profile = 'facebook' and v_url !~ '^https://(www\.|m\.)?facebook\.com/[A-Za-z0-9_./?=&%-]{1,255}$' then
      raise exception 'Paste the link to your post on Facebook, like https://www.facebook.com/yourpage/posts/123.' using errcode = '22023';
    elsif v_profile = 'x' and v_url !~ '^https://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]{1,15}/status/[0-9]{1,25}' then
      raise exception 'Paste the link to your post on X, like https://x.com/you/status/123.' using errcode = '22023';
    end if;
  end if;
  update public.content_items set status = 'published', external_url = v_url, published_at = now(), updated_at = now()
  where id = v_row.id
  returning * into v_row;
  insert into public.operation_log (user_id, platform, action, target) values (v_user, v_profile, 'publish', p_id::text)
  on conflict do nothing;
  return v_row;
end;
$_$;


--
-- Name: cmo_memories_ban_risk(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_memories_ban_risk() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_message text;
begin
  if tg_op = 'UPDATE' and new.body is not distinct from old.body and new.topic is not distinct from old.topic then
    return new;
  end if;
  v_message := public.sales_ban_risk(new.body, new.topic = 'sales');
  if v_message is null or new.topic not in ('general', 'sales') then
    return new;
  end if;
  -- The founder (or their CMO chat, signed in as them) is told why; a note a job writes is dropped.
  if auth.uid() is not null and new.type in ('user', 'agent') then
    raise exception '%', v_message using errcode = '22023';
  end if;
  return case when tg_op = 'INSERT' then null else old end;
end;
$$;


--
-- Name: cmo_memories_classify(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_memories_classify() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.type = 'feedback' then
    new.kind := 'feedback';
    if new.topic = 'general' then
      new.topic := case
        when new.body like 'Skipped the X post%' then 'post'
        when new.body like 'Dismissed the Reddit thread%' then 'sales'
        else 'general' end;
    end if;
    new.expires_at := coalesce(new.expires_at, now() + interval '90 days');
  end if;
  return new;
end;
$$;


--
-- Name: cmo_news_reserve(uuid, uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_news_reserve(p_user uuid, p_run uuid, p_item uuid, p_topic text, p_story text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_id uuid;
  v_taken record;
begin
  if p_topic is null or p_topic !~ '^[a-z0-9-]{1,60}$' or p_story is null or p_story !~ '^[0-9]{1,19}$' then
    raise exception 'Invalid news key.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.cmo_runs r
    where r.id = p_run and r.user_id = p_user and r.kind = 'post_draft' and r.status = 'running'
      and (r.input->>'item_id' = p_item::text or r.input->>'item_id' is null)
  ) then
    return false;
  end if;
  perform public.lock_credit_owner(p_user);
  select * into v_taken from public.news_taken_by(p_user, p_item);
  if p_topic = any (v_taken.keys) or p_story = any (v_taken.stories) then
    return false;
  end if;
  update public.content_items
  set body = coalesce(body, '{}'::jsonb) || jsonb_build_object('news_topic', p_topic, 'news_story', p_story, 'news_topic_run', p_run,
             'news_topic_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
      updated_at = now()
  where id = p_item and user_id = p_user and department = 'post' and status in ('planned', 'drafting')
  returning id into v_id;
  return v_id is not null;
end;
$_$;


--
-- Name: cmo_news_skip_item(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_news_skip_item(p_user uuid, p_run uuid, p_item uuid, p_reason text DEFAULT 'no_news'::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid;
begin
  if p_reason is null or p_reason not in ('no_news', 'no_source', 'news_unreadable') then
    raise exception 'Unknown skip reason.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.cmo_runs r
    where r.id = p_run and r.user_id = p_user and r.kind = 'post_draft' and r.status = 'running'
      -- A run that names no item drafts the founder's oldest due post, which is theirs (checked below).
      and (r.input->>'item_id' = p_item::text or r.input->>'item_id' is null)
  ) then
    return false;
  end if;
  update public.content_items
  set status = 'skipped', decided_at = now(), updated_at = now(),
      body = coalesce(body, '{}'::jsonb) || jsonb_build_object('skip_reason', p_reason)
  where id = p_item and user_id = p_user and department = 'post' and status = 'planned'
  returning id into v_id;
  return v_id is not null;
end;
$$;


--
-- Name: cmo_news_taken(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_news_taken(p_user uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select jsonb_build_object('keys', to_jsonb(t.keys), 'stories', to_jsonb(t.stories)) from public.news_taken_by(p_user) t; $$;


--
-- Name: cmo_nudges_due(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_nudges_due(p_user uuid, p_limit integer DEFAULT 10) RETURNS TABLE(opportunity_id uuid, url text, platform text, community text, title text, snippet text, reply text, posted_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select o.id, o.url, o.platform, o.community, o.title, o.snippet, o.reply, o.posted_at
  from public.opportunities o
  where o.user_id = p_user and o.person_status = 'replied' and o.nudge_draft is null and o.contacted_via is null
    and o.replied_at < now() - interval '4 days'
  order by o.replied_at
  limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;


--
-- Name: cmo_onboard_step(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_onboard_step(p_run uuid, p_steps jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
begin
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) > 12
     or exists (
       select 1 from jsonb_array_elements(p_steps) e
       where jsonb_typeof(e) <> 'object'
          or coalesce(e->>'id', '') !~ '^[a-z_]{1,40}$'
          or coalesce(e->>'status', '') not in ('running', 'done', 'failed')
          or (select count(*) from jsonb_object_keys(e)) <> 2
     ) then
    raise exception 'These steps are not valid.' using errcode = '22023';
  end if;
  update public.cmo_runs set steps = p_steps
  where id = p_run and user_id = v_user and kind = 'onboard' and status = 'running';
  return found;
end;
$_$;


--
-- Name: cmo_onboarding_answers(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_onboarding_answers(p_answers jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_handle text;
  v_platforms text[];
  v_heard text;
  v_note text;
  v_sells text;
begin
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or octet_length(p_answers::text) > 1024
     or exists (select 1 from jsonb_object_keys(p_answers) k where k not in ('x_handle', 'platforms', 'heard_from', 'heard_from_note', 'sells_to')) then
    raise exception 'These answers are not valid.' using errcode = '22023';
  end if;

  if p_answers ? 'x_handle' then
    v_handle := regexp_replace(btrim(coalesce(p_answers->>'x_handle', '')), '^@', '');
    if v_handle !~ '^[A-Za-z0-9_]{1,15}$' then
      raise exception 'An X handle has 1 to 15 letters, numbers or underscores.' using errcode = '22023';
    end if;
  end if;
  if p_answers ? 'platforms' then
    if jsonb_typeof(p_answers->'platforms') <> 'array' then
      raise exception 'These answers are not valid.' using errcode = '22023';
    end if;
    select array_agg(distinct v) into v_platforms from jsonb_array_elements_text(p_answers->'platforms') v;
    if v_platforms is null or not (v_platforms <@ array['x', 'threads', 'linkedin']) then
      raise exception 'Pick X, Threads or LinkedIn.' using errcode = '22023';
    end if;
  end if;
  if p_answers ? 'heard_from' then
    v_heard := p_answers->>'heard_from';
    if v_heard is null or v_heard not in ('search', 'x', 'reddit', 'linkedin', 'youtube', 'ai_assistant', 'friend', 'newsletter', 'product_hunt',
      'hacker_news', 'threads', 'other') then
      raise exception 'These answers are not valid.' using errcode = '22023';
    end if;
    v_note := nullif(left(btrim(coalesce(p_answers->>'heard_from_note', '')), 100), '');
  elsif p_answers ? 'heard_from_note' then
    raise exception 'These answers are not valid.' using errcode = '22023';
  end if;
  if p_answers ? 'sells_to' then
    v_sells := btrim(regexp_replace(coalesce(p_answers->>'sells_to', ''), '\s+', ' ', 'g'));
    if jsonb_typeof(p_answers->'sells_to') <> 'string' or char_length(v_sells) not between 1 and 160 then
      raise exception 'Say who you sell to in 1 to 160 characters.' using errcode = '22023';
    end if;
  end if;

  update public.profiles set
    x_handle = coalesce(v_handle, x_handle),
    post_platforms = coalesce(v_platforms, post_platforms),
    heard_from = coalesce(v_heard, heard_from),
    heard_from_note = case when v_heard is not null then v_note else heard_from_note end,
    sells_to = coalesce(v_sells, sells_to)
  where id = v_user;

  perform public.cmo_apply_onboarding_answers(v_user, v_handle is not null, v_sells is not null);
end;
$_$;


--
-- Name: cmo_paid(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_paid(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((select p.plan in ('starter', 'creator') or p.credit_balance > 0 from public.profiles p where p.id = p_user), false);
$$;


--
-- Name: cmo_paid_users(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_paid_users(p_users uuid[]) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select u from unnest(p_users) u where public.cmo_paid(u);
$$;


--
-- Name: cmo_pause(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_pause() RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_at timestamptz;
begin
  update public.profiles set cmo_paused_at = coalesce(cmo_paused_at, now()) where id = v_user returning cmo_paused_at into v_at;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  update public.cmo_runs set not_before = 'infinity' where user_id = v_user and status = 'queued';
  return v_at;
end;
$$;


--
-- Name: cmo_paused(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_paused(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select coalesce((select cmo_paused_at is not null from public.profiles where id = p_user), false) $$;


--
-- Name: cmo_plan_required(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_plan_required() RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  raise exception 'Pick a plan to keep going. Your first plan and drafts stay here.' using errcode = 'P0402';
end;
$$;


--
-- Name: cmo_plan_week(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_plan_week(p_user uuid, p_run uuid, p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item jsonb;
  v_count integer := 0;
  v_day date;
  v_targets jsonb;
  v_sources jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 80 then
    raise exception 'This plan is not valid.' using errcode = '22023';
  end if;
  delete from public.content_items where user_id = p_user and status = 'planned' and day >= current_date;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_day := (v_item->>'day')::date;
    if v_day < current_date or v_day > current_date + 13 then
      continue;
    end if;
    v_targets := case when v_item->>'department' = 'post' then public.posting_plan_targets(v_item->'targets') end;
    v_sources := case when v_item->>'department' = 'post' then public.post_sources_clean(p_user, v_item->'sources') end;
    insert into public.content_items (user_id, run_id, department, platform, day, idea, reason, wants_image, body)
    values (
      p_user, p_run, v_item->>'department', left(v_item->>'platform', 20), v_day,
      left(v_item->>'idea', 300), left(coalesce(v_item->>'reason', ''), 300),
      coalesce(v_item->>'department' = 'post' and jsonb_typeof(v_item->'image') = 'boolean' and (v_item->>'image')::boolean, false),
      (case
        when v_targets is null then '{}'::jsonb
        when jsonb_typeof(v_item->'slot') = 'number' and (v_item->>'slot')::numeric in (0, 1, 2, 3, 4)
          then jsonb_build_object('targets', v_targets, 'slot', (v_item->>'slot')::int)
        else jsonb_build_object('targets', v_targets)
      end) || jsonb_strip_nulls(jsonb_build_object(
        'sources', v_sources,
        -- The planner's angle (owner, 2026-11-24): about four posts in five share, one asks to try the product.
        'angle', case when v_item->>'department' = 'post' and v_item->>'angle' in ('share', 'cta') then v_item->>'angle' end,
        -- How the post uses an X News story (owner, 2026-11-27): required, hook or none; anything else is dropped and
        -- the draft reads it as hook.
        'news', case when v_item->>'department' = 'post' and v_item->>'news' in ('required', 'hook', 'none') then v_item->>'news' end,
        -- A post planned with no Library sources from the founder's brief or the first week (onboarding): the draft
        -- writes it without sources instead of refusing it for an empty Library.
        'planned_from', case when v_item->>'department' = 'post' and v_sources is null
                               and v_item->>'planned_from' in ('brief', 'onboarding') then v_item->>'planned_from' end))
    );
    v_count := v_count + 1;
  end loop;
  -- The tree only tracks the plan: a fault in it must not lose the calendar.
  begin
    perform public.work_orders_plan_week(p_user, p_run);
  exception when others then
    raise warning 'work_orders_plan_week failed for run %: %', p_run, sqlerrm;
  end;
  return v_count;
end;
$$;


--
-- Name: cmo_post_myself(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_post_myself(p_approval uuid, p_content_hash text, p_text text DEFAULT NULL::text) RETURNS public.approvals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.approvals;
  v_item public.content_items;
  v_profile text;
begin
  select * into v_row from public.approvals
  where id = p_approval and user_id = v_user and kind = 'post' and ref_kind = 'content_item';
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  select * into v_item from public.content_items where id = v_row.ref_id and user_id = v_user;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  -- The platform as `cmo_decide_post` reads it: a label without a post profile is an X post.
  v_profile := public.platform_profile_id(v_item.platform);
  if v_profile is null or public.platform_profile(v_profile)->>'kind' is distinct from 'post' then
    v_profile := 'x';
  end if;
  -- A thread is approved as written and scheduled from its card; the same rule as the card (`thread_valid`).
  if public.thread_valid(v_item.body) then
    raise exception 'A thread is approved and scheduled from its card.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.social_accounts where user_id = v_user and platform = v_profile and status = 'connected') then
    raise exception 'This post goes out from your connected account. Approve it and pick its time instead.' using errcode = 'P0001';
  end if;

  -- Posted already: the time on the card is not used (`schedule_take_proposal` reads this).
  perform set_config('opencmo.posted_self', 'on', true);
  perform public.approval_decide(p_approval, 'approve',
    jsonb_build_object('content_hash', p_content_hash, 'via', 'app')
      || case when nullif(trim(coalesce(p_text, '')), '') is null then '{}'::jsonb else jsonb_build_object('text', p_text) end);
  perform set_config('opencmo.posted_self', '', true);
  perform public.cmo_mark_posted(v_item.id);

  select * into v_row from public.approvals where id = p_approval;
  return v_row;
end;
$$;


--
-- Name: cmo_propose_correction(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_propose_correction(p_user uuid, p_rule text, p_source_edits jsonb DEFAULT '[]'::jsonb) RETURNS public.cmo_corrections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rule text := trim(coalesce(p_rule, ''));
  v_row public.cmo_corrections;
begin
  if char_length(v_rule) < 3 or char_length(v_rule) > 200 then
    raise exception 'Write the rule in 3 to 200 characters.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cmo_corrections:' || p_user::text, 0));
  select * into v_row from public.cmo_corrections
  where user_id = p_user and status in ('proposed', 'active') and lower(rule) = lower(v_rule)
  limit 1;
  if found then
    return v_row;
  end if;
  if (select count(*) from public.cmo_corrections where user_id = p_user and status = 'proposed') >= 5 then
    raise exception 'Five rules already wait for a decision.' using errcode = 'P0001';
  end if;
  insert into public.cmo_corrections (user_id, rule, source_edits)
  values (p_user, v_rule, coalesce(p_source_edits, '[]'::jsonb))
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: cmo_propose_goal(uuid, uuid, date, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_propose_goal(p_user uuid, p_run uuid, p_week date, p_goal text, p_metric text, p_target integer) RETURNS public.cmo_goals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  return public.cmo_put_goal(p_user, p_run, p_week, p_goal, p_metric, p_target);
end;
$$;


--
-- Name: cmo_propose_rating_rules(uuid, uuid, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_propose_rating_rules(p_user uuid, p_round uuid, p_rules text[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rule text;
  v_n integer := 0;
begin
  if not exists (select 1 from public.cmo_draft_ratings where user_id = p_user and round = p_round) then
    raise exception 'No ratings in this round.' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cmo_corrections:' || p_user::text, 0));
  -- A retried run writes its rules once.
  if exists (select 1 from public.cmo_corrections where user_id = p_user and round_id = p_round) then
    return 0;
  end if;
  -- The sheet shows the latest round only: rules an earlier round proposed and the founder left are set aside, so a
  -- rule proposed again belongs to this round and can still be accepted.
  update public.cmo_corrections set status = 'rejected', decided_at = now()
  where user_id = p_user and source = 'ratings' and status = 'proposed' and round_id is distinct from p_round;
  foreach v_rule in array coalesce(p_rules[1:5], '{}') loop
    v_rule := trim(coalesce(v_rule, ''));
    continue when char_length(v_rule) not between 3 and 200;
    continue when exists (select 1 from public.cmo_corrections where user_id = p_user
      and (status = 'active' or (status = 'proposed' and round_id = p_round)) and lower(rule) = lower(v_rule));
    insert into public.cmo_corrections (user_id, rule, source, round_id) values (p_user, v_rule, 'ratings', p_round);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;


--
-- Name: cmo_put_goal(uuid, uuid, date, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_put_goal(p_user uuid, p_run uuid, p_week date, p_goal text, p_metric text, p_target integer) RETURNS public.cmo_goals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.cmo_goals;
begin
  if p_week is null or extract(isodow from p_week) <> 1 then
    raise exception 'The week must start on a Monday.' using errcode = '22023';
  end if;
  if p_week < date_trunc('week', current_date)::date or p_week > date_trunc('week', current_date)::date + 7 then
    raise exception 'Goals are for this week or next week.' using errcode = '22023';
  end if;
  if p_goal is null or char_length(trim(p_goal)) < 3 or char_length(p_goal) > 300 then
    raise exception 'Describe the goal in 3 to 300 characters.' using errcode = '22023';
  end if;
  if p_metric is null or p_metric not in ('posts', 'replies', 'views') then
    raise exception 'The goal must count posts, replies or views.' using errcode = '22023';
  end if;
  if p_target is null or p_target < 1 or p_target > 1000000 then
    raise exception 'The target must be between 1 and 1,000,000.' using errcode = '22023';
  end if;
  select * into v_row from public.cmo_goals where user_id = p_user and week = p_week for update;
  if found and v_row.status = 'approved' then
    raise exception 'This week''s goal is already approved. Edit it on the goal card.' using errcode = 'P0001';
  end if;
  insert into public.cmo_goals (user_id, run_id, week, goal, metric, target)
  values (p_user, p_run, p_week, trim(p_goal), p_metric, p_target)
  on conflict (user_id, week) do update
    set goal = excluded.goal, metric = excluded.metric, target = excluded.target, run_id = excluded.run_id,
        status = 'proposed', decided_at = null, created_at = now()
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: cmo_rate_drafts(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_rate_drafts(p_ratings jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_round uuid := gen_random_uuid();
  v_r jsonb;
  v_item public.content_items;
  v_version integer;
  v_words text;
  v_code text;
  v_note text;
  v_run public.cmo_runs;
begin
  if p_ratings is null or jsonb_typeof(p_ratings) <> 'array' or jsonb_array_length(p_ratings) not between 1 and 5 then
    raise exception 'Rate one to five drafts.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_ratings', 1713));
  if exists (select 1 from public.cmo_draft_ratings where user_id = v_user and created_at > now() - interval '1 day') then
    raise exception 'You rated drafts today. Rate again tomorrow.' using errcode = 'P0001';
  end if;
  for v_r in select value from jsonb_array_elements(p_ratings) loop
    if jsonb_typeof(v_r) <> 'object' or coalesce(v_r->>'item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_r->'version') is distinct from 'number' or v_r->>'verdict' not in ('up', 'down') then
      raise exception 'A rating is malformed.' using errcode = '22023';
    end if;
    select * into v_item from public.content_items
    where id = (v_r->>'item_id')::uuid and user_id = v_user and department = 'post' and status = 'in_review';
    if not found then
      raise exception 'Only drafts that wait for you can be rated.' using errcode = 'P0002';
    end if;
    v_version := (v_r->>'version')::numeric::integer;
    v_words := case when v_version = 0 then v_item.body->>'text'
      when v_version in (1, 2) and jsonb_typeof(v_item.body->'alternates') = 'array' then v_item.body->'alternates'->>(v_version - 1) end;
    if (v_r->>'version')::numeric <> v_version or coalesce(v_words, '') = '' then
      raise exception 'That version is not on the draft.' using errcode = '22023';
    end if;
    v_code := nullif(v_r->>'reason_code', '');
    if v_code is not null and (public.cmo_reason_label(v_code) is null or v_r->>'verdict' <> 'down') then
      raise exception 'Pick a reason from the list, on a draft you rated down.' using errcode = '22023';
    end if;
    v_note := nullif(trim(coalesce(v_r->>'note', '')), '');
    if char_length(v_note) > 200 then
      raise exception 'A note is up to 200 characters.' using errcode = '22023';
    end if;
    begin
      insert into public.cmo_draft_ratings (user_id, item_id, version, verdict, reason_code, note, words, round)
      values (v_user, v_item.id, v_version, v_r->>'verdict', v_code, v_note, left(v_words, 3000), v_round);
    exception when unique_violation then
      raise exception 'Each version is rated once.' using errcode = '22023';
    end;
  end loop;
  v_run := public.cmo_enqueue(v_user, 'distill_ratings', jsonb_build_object('round', v_round));
  return jsonb_build_object('round', v_round, 'run_id', v_run.id);
end;
$_$;


--
-- Name: cmo_rating_round(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_rating_round(p_user uuid, p_round uuid) RETURNS TABLE(id uuid, item_id uuid, version smallint, verdict text, reason_code text, note text, words text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select r.id, r.item_id, r.version, r.verdict, r.reason_code, r.note, r.words
  from public.cmo_draft_ratings r where r.user_id = p_user and r.round = p_round
  order by r.created_at, r.id
$$;


--
-- Name: cmo_read_hit(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_read_hit(p_bucket text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_limit integer := public.cmo_read_limit(p_bucket);
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / 3600) * 3600);
  v_count integer;
begin
  if v_limit <= 0 then
    raise exception 'Invalid rate limit.' using errcode = '22023';
  end if;
  insert into public.rate_limits (user_id, bucket, window_start, count)
  values (v_user, p_bucket, v_window, 1)
  on conflict (user_id, bucket, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  if v_count > v_limit then
    return false;
  end if;
  -- Social reads spend OpenCMO's ScrapeCreators key and cost the founder nothing: one daily ceiling on top of the
  -- hourly one.
  if p_bucket = 'chat_social' then
    insert into public.rate_limits (user_id, bucket, window_start, count)
    values (v_user, 'social_day', date_trunc('day', now()), 1)
    on conflict (user_id, bucket, window_start) do update set count = public.rate_limits.count + 1
    returning count into v_count;
    return v_count <= 400;
  end if;
  return true;
end;
$$;


--
-- Name: cmo_read_limit(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_read_limit(p_bucket text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_bucket
    -- Review R4: the in-app CMO chat counts here (its in-memory caps start again on every continue).
    when 'chat_social' then 120 when 'chat_site' then 30
    when 'research_credits' then 30
    else 0 end
$$;


--
-- Name: cmo_reason_label(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_reason_label(p_code text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_code
    when 'TOO_SALESY' then 'Too salesy'
    when 'WRONG_VOICE' then 'Doesn''t sound like me'
    when 'INVENTED_CLAIM' then 'Made something up'
    when 'TOO_LONG' then 'Too long'
    when 'HOOK_REWRITTEN' then 'Weak first line'
    when 'OFF_TOPIC' then 'Off topic'
    when 'OTHER' then 'Something else' end
$$;


--
-- Name: cmo_record_goal_result(uuid, date, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_record_goal_result(p_user uuid, p_week date, p_result integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.cmo_goals set result = greatest(0, p_result)
  where user_id = p_user and week = p_week and status = 'approved';
  return found;
end;
$$;


--
-- Name: cmo_refund_run(public.cmo_runs); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_refund_run(p_run public.cmo_runs) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_run.credits > 0 then
    perform public.credit_refund(p_run.user_id, 'cmo_run', p_run.id, 'CMO refund');
  end if;
end;
$$;


--
-- Name: cmo_release_parked_runs(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_release_parked_runs(p_days integer DEFAULT 7) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_run public.cmo_runs;
  v_n integer := 0;
begin
  for v_run in
    select r.* from public.cmo_runs r join public.profiles p on p.id = r.user_id
    where r.status = 'queued' and r.not_before = 'infinity'
      and p.cmo_paused_at is not null and p.cmo_paused_at < now() - make_interval(days => greatest(1, coalesce(p_days, 7)))
    for update of r skip locked
  loop
    update public.cmo_runs set status = 'failed', error = 'Cancelled: your CMO was paused for over a week. Your credits were refunded.',
      finished_at = now()
    where id = v_run.id;
    perform public.cmo_refund_run(v_run);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;


--
-- Name: cmo_memories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_memories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'fact'::text NOT NULL,
    topic text DEFAULT 'general'::text NOT NULL,
    importance smallint DEFAULT 2 NOT NULL,
    expires_at timestamp with time zone,
    source_run uuid,
    source_outcome uuid,
    CONSTRAINT cmo_memories_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 600))),
    CONSTRAINT cmo_memories_importance_check CHECK (((importance >= 1) AND (importance <= 3))),
    CONSTRAINT cmo_memories_kind_check CHECK ((kind = ANY (ARRAY['preference'::text, 'fact'::text, 'feedback'::text, 'result'::text]))),
    CONSTRAINT cmo_memories_topic_check CHECK ((topic = ANY (ARRAY['general'::text, 'post'::text, 'sales'::text, 'video'::text, 'research'::text]))),
    CONSTRAINT cmo_memories_type_check CHECK ((type = ANY (ARRAY['feedback'::text, 'user'::text, 'agent'::text])))
);


--
-- Name: cmo_remember(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_remember(p_body text, p_topic text DEFAULT 'general'::text, p_source text DEFAULT 'user'::text) RETURNS public.cmo_memories
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.cmo_memories;
begin
  if p_body is null or char_length(trim(p_body)) = 0 or char_length(p_body) > 600 then
    raise exception 'Keep the note under 600 characters.' using errcode = '22023';
  end if;
  if p_topic is null or p_topic not in ('general', 'post', 'sales', 'video', 'research') then
    raise exception 'Unknown topic.' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('user', 'agent') then
    raise exception 'Unknown note source.' using errcode = '22023';
  end if;
  -- At the cap, drop the least important, oldest note rather than simply the oldest one.
  if (select count(*) from public.cmo_memories where user_id = v_user) >= 200 then
    delete from public.cmo_memories where id in (
      select id from public.cmo_memories where user_id = v_user order by importance, created_at limit 1
    );
  end if;
  insert into public.cmo_memories (user_id, type, kind, topic, importance, body)
  values (v_user, p_source, case when p_source = 'user' then 'preference' else 'fact' end, p_topic,
    case when p_source = 'user' then 3 else 2 end, trim(p_body))
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: cmo_remove_item(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_remove_item(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  delete from public.content_items where id = p_id and user_id = v_user and status = 'planned';
  if not found then
    raise exception 'This calendar item is no longer open.' using errcode = 'P0002';
  end if;
end;
$$;


--
-- Name: cmo_reply_outcomes_due(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_reply_outcomes_due(p_user uuid, p_limit integer) RETURNS TABLE(outcome_id uuid, opportunity_id uuid, platform text, url text, community text, reply text, outcome_url text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select o.id, p.id, p.platform, p.url, p.community, p.reply, coalesce(p.reply_url, o.outcome_url)
  from public.cmo_draft_outcomes o
  join public.opportunities p on p.id = o.item_id and p.user_id = o.user_id
  where o.user_id = p_user and o.department = 'sales' and o.action = 'replied' and o.outcome_checked_at is null
    and o.decided_at <= now() - interval '3 days' and p.reply is not null and p.contacted_via is null
    and p.platform in ('reddit', 'hn', 'threads')
  order by o.decided_at desc
  limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;


--
-- Name: cmo_require_paid(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_require_paid(p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_user is null or (auth.uid() is not null and auth.uid() <> p_user) then
    raise exception 'Not found.' using errcode = 'P0002';
  end if;
  if not public.cmo_paid(p_user) then
    perform public.cmo_plan_required();
  end if;
end;
$$;


--
-- Name: cmo_resume(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_resume() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  update public.profiles set cmo_paused_at = null where id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  -- A deferred run resumes a little early; that is harmless, and a paused run must not wait forever.
  update public.cmo_runs set not_before = null where user_id = v_user and status = 'queued' and not_before = 'infinity';
end;
$$;


--
-- Name: cmo_run_step(uuid, integer, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_run_step(p_run uuid, p_attempt integer, p_steps jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.cmo_runs set steps = p_steps, lease_until = now() + interval '300 seconds'
  where id = p_run and attempt = p_attempt and status = 'running' and not public.cmo_paused(user_id);
  return found;
end;
$$;


--
-- Name: cmo_runs_budget_gate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_runs_budget_gate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_root public.work_orders;
  v_in_flight integer;
  v_budget integer;
  v_hour integer;
  v_ceiling integer;
begin
  if new.credits <= 0 or new.kind in ('plan_week', 'publish_post') or not public.cmo_brain_started(new.input) then
    return new;
  end if;
  select * into v_root from public.work_orders
  where user_id = new.user_id and parent_id is null and week = date_trunc('week', current_date)::date;
  if not found then
    return new;
  end if;
  -- Runs already holding credits this week count as spent: they settle later.
  select coalesce(sum(credits), 0)::integer into v_in_flight from public.cmo_runs
  where user_id = new.user_id and status in ('queued', 'running') and created_at >= v_root.week::timestamptz;
  if v_root.spent_credits + v_in_flight + new.credits > v_root.budget_credits then
    raise exception 'This week''s credit budget (% credits) is used up. Raise it in Settings, or ask your CMO for this yourself.',
      v_root.budget_credits using errcode = 'P0001';
  end if;

  select weekly_credit_budget into v_budget from public.profiles where id = new.user_id;
  v_ceiling := greatest(10, ceil(coalesce(v_budget, 0) * 0.4)::integer);
  select coalesce(sum(credits), 0)::integer into v_hour from public.cmo_runs
  where user_id = new.user_id and created_at > now() - interval '1 hour' and public.cmo_brain_started(input);
  if v_hour + new.credits > v_ceiling then
    update public.profiles set cmo_paused_at = coalesce(cmo_paused_at, now()) where id = new.user_id;
    perform public.work_order_event(v_root, 'note',
      'Paused: your CMO started ' || (v_hour + new.credits) || ' credits of work within an hour (limit ' || v_ceiling
      || '). Resume it when you are ready.');
  end if;
  return new;
end;
$$;


--
-- Name: cmo_save_account_metrics(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_account_metrics(p_user uuid, p_rows jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_row jsonb;
  v_account public.social_accounts;
  v_count integer := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'These numbers are not valid.' using errcode = '22023';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    select * into v_account from public.social_accounts
    where id = (v_row->>'social_account_id')::uuid and user_id = p_user;
    if not found or coalesce(v_row->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      continue;
    end if;
    insert into public.account_metrics (user_id, social_account_id, platform, handle, day, followers, impressions,
      engagements, video_views, posts, measured_at)
    values (p_user, v_account.id, v_account.platform, v_account.handle, (v_row->>'day')::date,
      public.nonneg((v_row->>'followers')::bigint), public.nonneg((v_row->>'impressions')::bigint),
      public.nonneg((v_row->>'engagements')::bigint), public.nonneg((v_row->>'video_views')::bigint),
      public.nonneg((v_row->>'posts')::bigint)::integer, now())
    on conflict (user_id, platform, handle, day) do update
      set social_account_id = excluded.social_account_id, followers = coalesce(excluded.followers, account_metrics.followers),
          impressions = excluded.impressions, engagements = excluded.engagements, video_views = excluded.video_views,
          posts = excluded.posts, measured_at = now();
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$_$;


--
-- Name: cmo_save_caption(uuid, uuid, uuid, text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_caption(p_user uuid, p_run uuid, p_clip uuid, p_profile text, p_text text, p_title text DEFAULT NULL::text, p_gen jsonb DEFAULT '{}'::jsonb) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_hook text;
  v_text text := trim(coalesce(p_text, ''));
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_row public.content_items;
begin
  select c.hook into v_hook from public.clips c join public.jobs j on j.id = c.job_id where c.id = p_clip and j.user_id = p_user;
  if not found then
    raise exception 'Video not found.' using errcode = 'P0002';
  end if;
  perform public.caption_check(p_profile, v_text, v_title);
  if p_gen is not null and (jsonb_typeof(p_gen) <> 'object' or octet_length(p_gen::text) > 1024) then
    raise exception 'This caption is not valid.' using errcode = '22023';
  end if;
  select * into v_row from public.content_items where clip_id = p_clip and platform = p_profile for update;
  if found and (v_row.body ? 'edited_at' or v_row.status <> 'in_review') then
    return v_row;
  end if;
  insert into public.content_items (user_id, run_id, department, platform, day, idea, status, body, clip_id)
  values (p_user, p_run, 'video', p_profile, current_date, left(coalesce(v_title, nullif(v_hook, ''), 'Caption'), 300), 'in_review',
    jsonb_strip_nulls(jsonb_build_object('text', v_text, 'title', v_title, 'drafted_text', v_text, 'drafted_title', v_title,
      'gen', coalesce(p_gen, '{}'::jsonb))),
    p_clip)
  on conflict (clip_id, platform) where clip_id is not null do update
  set body = excluded.body, idea = excluded.idea, run_id = excluded.run_id, updated_at = now()
  returning * into v_row;
  perform public.caption_cards_refresh(p_clip);
  return v_row;
end;
$$;


--
-- Name: cmo_save_draft(uuid, uuid, uuid, text, jsonb, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_draft(p_user uuid, p_run uuid, p_item uuid, p_idea text, p_body jsonb, p_priority text DEFAULT 'medium'::text, p_platform text DEFAULT NULL::text) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.content_items;
  v_profile jsonb := public.platform_profile(public.platform_profile_id(p_platform));
  v_post boolean := coalesce(v_profile->>'kind' = 'post', false);
  v_platform text := case when v_post then v_profile->>'label' else 'x' end;
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object' or coalesce(p_body->>'text', '') = '' then
    raise exception 'This draft is not valid.' using errcode = '22023';
  end if;
  if p_body ? 'thread' then
    if not public.thread_valid(p_body) then
      raise exception 'A thread has 5 to 8 posts of at most 280 characters, the first being the post.' using errcode = '22023';
    end if;
    if coalesce(public.platform_profile_id(case when p_item is not null
         then (select platform from public.content_items where id = p_item and user_id = p_user) else v_platform end), 'x') <> 'x' then
      raise exception 'Only an X post can be a thread.' using errcode = '22023';
    end if;
  end if;
  if p_item is not null then
    -- The draft's own sources win; a draft that sends none keeps the ones the plan gave its item.
    update public.content_items
    set status = 'in_review',
        body = (p_body - 'targets' - 'slot' - 'sources')
          || jsonb_strip_nulls(jsonb_build_object('targets', body->'targets', 'slot', body->'slot',
               'sources', coalesce(public.post_sources_clean(p_user, p_body->'sources'), public.post_sources_clean(p_user, body->'sources')))),
        priority = coalesce(p_priority, 'medium'), run_id = p_run, updated_at = now()
    where id = p_item and user_id = p_user and status in ('planned', 'drafting')
    returning * into v_row;
    if not found then
      raise exception 'This calendar item is no longer open.' using errcode = 'P0002';
    end if;
  else
    insert into public.content_items (user_id, run_id, department, platform, day, idea, status, priority, body)
    values (p_user, p_run, 'post', v_platform, current_date,
            left(coalesce(nullif(p_idea, ''), 'Post for ' || case when v_post then v_profile->>'label' else 'X' end), 300),
            'in_review', coalesce(p_priority, 'medium'),
            (p_body - 'targets' - 'slot' - 'sources')
              || jsonb_strip_nulls(jsonb_build_object('sources', public.post_sources_clean(p_user, p_body->'sources'))))
    returning * into v_row;
  end if;
  return v_row;
end;
$$;


--
-- Name: cmo_insights; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_insights (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    run_id uuid,
    kind text NOT NULL,
    body jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cmo_insights_body_check CHECK (((jsonb_typeof(body) = 'object'::text) AND (octet_length((body)::text) <= 32768))),
    CONSTRAINT cmo_insights_kind_check CHECK ((kind = ANY (ARRAY['competitors'::text, 'niche_video'::text])))
);


--
-- Name: cmo_save_insight(uuid, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_insight(p_user uuid, p_run uuid, p_kind text, p_body jsonb) RETURNS public.cmo_insights
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.cmo_insights;
begin
  insert into public.cmo_insights (user_id, run_id, kind, body) values (p_user, p_run, p_kind, p_body) returning * into v_row;
  -- Giữ 20 bản gần nhất mỗi loại.
  delete from public.cmo_insights where id in (
    select id from public.cmo_insights where user_id = p_user and kind = p_kind order by created_at desc offset 20
  );
  return v_row;
end;
$$;


--
-- Name: cmo_save_lessons(uuid, uuid, date, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_lessons(p_user uuid, p_run uuid, p_week date, p_lessons jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item jsonb;
  v_count integer := 0;
begin
  if p_week is null or extract(isodow from p_week) <> 1 then
    raise exception 'The week must start on a Monday.' using errcode = '22023';
  end if;
  if p_lessons is null or jsonb_typeof(p_lessons) <> 'array' or jsonb_array_length(p_lessons) > 5 then
    raise exception 'These lessons are not valid.' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_lessons) loop
    if coalesce(v_item->>'topic', '') not in ('general', 'post', 'sales', 'video', 'research')
       or char_length(trim(coalesce(v_item->>'body', ''))) = 0 then
      continue;
    end if;
    insert into public.cmo_lessons (user_id, run_id, week, topic, body)
    values (p_user, p_run, p_week, v_item->>'topic', left(trim(v_item->>'body'), 600))
    on conflict (user_id, week, topic) do update set body = excluded.body, run_id = excluded.run_id, created_at = now();
    v_count := v_count + 1;
  end loop;
  -- Keep a year of lessons; older weeks no longer describe the business.
  delete from public.cmo_lessons where user_id = p_user and week < p_week - 364;
  return v_count;
end;
$$;


--
-- Name: cmo_save_library(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_library(p_user uuid, p_run uuid, p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_item jsonb;
  v_opp public.opportunities;
  v_theme uuid;
  v_name text;
  v_summary text;
  v_quotes jsonb;
  v_count integer := 0;
begin
  if not exists (
    select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind = 'sales_scan'
  ) then
    raise exception 'Run not found.' using errcode = 'P0002';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 then
    raise exception 'These Library entries are not valid.' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    continue when jsonb_typeof(v_item) <> 'object';
    v_summary := left(btrim(coalesce(v_item->>'summary', '')), 200);
    continue when v_summary = '';
    select * into v_opp from public.opportunities o where o.user_id = p_user and o.url = v_item->>'url';
    continue when not found;

    v_name := left(btrim(regexp_replace(coalesce(v_item->>'theme', ''), '\s+', ' ', 'g')), 80);
    if v_name = '' then
      v_name := 'Other';
    end if;
    insert into public.library_themes (user_id, name) values (p_user, v_name)
    on conflict (user_id, lower(name)) do nothing
    returning id into v_theme;
    if v_theme is null then
      select t.id into v_theme from public.library_themes t where t.user_id = p_user and lower(t.name) = lower(v_name);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('kind', q->>'kind', 'text', left(btrim(q->>'text'), 280))), '[]'::jsonb)
    into v_quotes
    from (
      select q from jsonb_array_elements(case when jsonb_typeof(v_item->'quotes') = 'array' then v_item->'quotes' else '[]'::jsonb end) q
      where jsonb_typeof(q) = 'object' and q->>'kind' in ('pain', 'evidence') and btrim(coalesce(q->>'text', '')) <> ''
      limit 4
    ) s;

    insert into public.library_entries (opportunity_id, user_id, theme_id, summary, quotes, platform, community, posted_at)
    values (v_opp.id, p_user, v_theme, v_summary, v_quotes, v_opp.platform, v_opp.community, v_opp.posted_at)
    on conflict (opportunity_id) do update set
      theme_id = excluded.theme_id, summary = excluded.summary, quotes = excluded.quotes;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;


--
-- Name: cmo_save_metrics(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_metrics(p_user uuid, p_rows jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row jsonb;
  v_count integer := 0;
  v_source text;
  v_item uuid;
  v_zernio uuid[];
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then
    raise exception 'These numbers are not valid.' using errcode = '22023';
  end if;
  -- Once per save, not per row.
  if exists (select 1 from jsonb_array_elements(p_rows) r where r->>'source' = 'zernio') then
    v_zernio := array(select z.item_id from public.cmo_zernio_posts_all(p_user, '-infinity') z where z.item_id is not null);
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_source := coalesce(v_row->>'source', 'public');
    if v_source not in ('public', 'zernio') then
      raise exception 'These numbers are not valid.' using errcode = '22023';
    end if;
    v_item := (v_row->>'item_id')::uuid;
    -- Only the founder's own published posts: the job never writes numbers onto someone else's.
    if (v_source = 'public' and exists (select 1 from public.content_items i
          where i.id = v_item and i.user_id = p_user and i.status = 'published'))
       or (v_source = 'zernio' and v_item = any(v_zernio)) then
      if coalesce(v_row->>'views', v_row->>'impressions', v_row->>'likes', v_row->>'replies', v_row->>'reposts', v_row->>'engagements') is null then
        continue;
      end if;
      insert into public.post_metrics (user_id, item_id, url, views, likes, replies, reposts, source, impressions, engagements)
      values (p_user, v_item, left(coalesce(v_row->>'url', ''), 500),
        public.nonneg((v_row->>'views')::bigint), public.nonneg((v_row->>'likes')::bigint),
        public.nonneg((v_row->>'replies')::bigint), public.nonneg((v_row->>'reposts')::bigint),
        v_source, public.nonneg((v_row->>'impressions')::bigint), public.nonneg((v_row->>'engagements')::bigint));
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;


--
-- Name: cmo_save_nudge(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_nudge(p_user uuid, p_run uuid, p_id uuid, p_text text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_text text := left(nullif(btrim(coalesce(p_text, '')), ''), 1000);
begin
  if not exists (select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user) then
    raise exception 'Run not found.' using errcode = 'P0002';
  end if;
  if v_text is null then
    return false;
  end if;
  update public.opportunities o set nudge_draft = v_text, nudge_drafted_at = now()
  where o.id = p_id and o.user_id = p_user and o.person_status = 'replied' and o.nudge_draft is null
    and o.replied_at < now() - interval '4 days';
  return found;
end;
$$;


--
-- Name: cmo_save_opportunities(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_opportunities(p_user uuid, p_run uuid, p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item jsonb;
  v_count integer := 0;
  v_score integer;
  v_gen jsonb;
  v_rule text;
  v_karma integer;
  v_age integer;
  v_platform text;
  v_person text;
  -- The account's free scan (priced 0, 20270131010000) saves its cards without a draft: '' means not drafted yet.
  v_free boolean := exists (
    select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind = 'sales_scan' and r.credits = 0
  );
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 10 then
    raise exception 'These conversations are not valid.' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_score := least(100, greatest(0, coalesce((v_item->>'score')::integer, 0)));
    v_gen := case when jsonb_typeof(v_item->'gen') = 'object' then jsonb_strip_nulls(jsonb_build_object(
      'model', left(v_item->'gen'->>'model', 100),
      'prompt_version', left(v_item->'gen'->>'prompt_version', 40))) else '{}'::jsonb end;
    -- The subreddit's rule the draft was written under (P5 R1, 5.1); a skipped thread is kept without a draft.
    v_rule := case v_item->>'rule'
      when 'mention_ok' then 'safe'
      when 'help_only' then 'no_product_mention'
      else case when v_item->>'rule' in ('safe', 'requires_disclosure', 'no_product_mention', 'not_verified', 'skip') then v_item->>'rule' end
    end;
    if v_rule is distinct from 'skip' and coalesce(v_item->>'reply', '') = '' and not v_free then
      continue;
    end if;
    v_platform := coalesce(v_item->>'platform', 'reddit');
    if v_platform not in ('reddit', 'hn', 'facebook', 'threads') then
      raise exception 'A conversation comes from Reddit, Hacker News, a Facebook group or Threads.' using errcode = '22023';
    end if;
    -- One card per person: the key is the stored author (cut to 100 like the column), trimmed and lower-cased.
    v_person := lower(btrim(left(coalesce(v_item->>'author', ''), 100)));
    if v_person not in ('', '[deleted]', '[removed]', 'u/[deleted]', 'u/[removed]') and exists (
      select 1 from public.opportunities o
      where o.user_id = p_user and o.platform = v_platform and lower(btrim(o.author)) = v_person
    ) then
      continue;
    end if;
    -- Clamped while still numeric: a huge number (1e10) cast to integer first would abort the whole scan's save.
    v_karma := case when jsonb_typeof(v_item->'min_karma') = 'number' and (v_item->>'min_karma')::numeric between 0 and 1000000
      then (v_item->>'min_karma')::numeric::integer end;
    v_age := case when jsonb_typeof(v_item->'min_account_age_days') = 'number' and (v_item->>'min_account_age_days')::numeric between 0 and 3650
      then (v_item->>'min_account_age_days')::numeric::integer end;
    insert into public.opportunities (
      user_id, run_id, platform, url, community, title, author, snippet, posted_at, comments, score, score_parts, reply,
      priority, gen, rule, rule_why, min_karma, min_account_age_days
    ) values (
      p_user, p_run, v_platform, v_item->>'url', left(coalesce(v_item->>'community', ''), 100),
      left(v_item->>'title', 400),
      left(coalesce(v_item->>'author', ''), 100), left(coalesce(v_item->>'snippet', ''), 1200),
      nullif(v_item->>'posted_at', '')::timestamptz, greatest(0, coalesce((v_item->>'comments')::integer, 0)),
      v_score, coalesce(v_item->'score_parts', '[]'::jsonb),
      case when v_rule = 'skip' then null else left(coalesce(v_item->>'reply', ''), 3000) end,
      case when v_score >= 85 then 'high' when v_score >= 70 then 'medium' else 'low' end,
      v_gen, v_rule, left(nullif(trim(coalesce(v_item->>'rule_why', '')), ''), 200),
      case when v_karma between 0 and 1000000 then v_karma end,
      case when v_age between 0 and 3650 then v_age end
    )
    on conflict (user_id, url) do nothing;
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  update public.content_items set status = 'published', published_at = now(), updated_at = now()
  where user_id = p_user and department = 'sales' and status = 'planned' and day <= current_date;
  return v_count;
end;
$$;


--
-- Name: cmo_save_opportunity_reply(uuid, uuid, uuid, text, jsonb, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_opportunity_reply(p_user uuid, p_run uuid, p_id uuid, p_reply text, p_gen jsonb, p_rule text DEFAULT NULL::text, p_rule_why text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_reply text := btrim(coalesce(p_reply, ''), E' \t\n\r');
  v_gen jsonb := case when jsonb_typeof(p_gen) = 'object' then jsonb_strip_nulls(jsonb_build_object(
    'model', left(p_gen->>'model', 100), 'prompt_version', left(p_gen->>'prompt_version', 40))) else '{}'::jsonb end;
begin
  if v_reply = '' or char_length(v_reply) > 3000 then
    raise exception 'A reply is 1 to 3000 characters.' using errcode = '22023';
  end if;
  if p_rule is not null and p_rule <> 'no_product_mention' then
    raise exception 'A reply''s rule can only become help only.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind = 'sales_reply_drafts'
  ) then
    raise exception 'Run not found.' using errcode = 'P0002';
  end if;
  update public.opportunities o set
    reply = v_reply,
    gen = v_gen,
    rule = coalesce(p_rule, o.rule),
    rule_why = case when p_rule is null then o.rule_why else left(nullif(btrim(coalesce(p_rule_why, '')), ''), 200) end
  where o.id = p_id and o.user_id = p_user and o.status = 'in_review' and o.reply = '' and o.rule is distinct from 'skip';
  return found;
end;
$$;


--
-- Name: cmo_save_reach(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_reach(p_user uuid, p_run uuid, p_items jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_item jsonb;
  v_r jsonb;
  v_opp public.opportunities;
  v_dm boolean;
  v_email text;
  v_level text;
  v_reach jsonb;
  v_text text;
  v_today integer;
  v_count integer := 0;
begin
  if not exists (
    select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind in ('sales_scan', 'sales_reply_drafts')
  ) then
    raise exception 'Run not found.' using errcode = 'P0002';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 then
    raise exception 'These reach checks are not valid.' using errcode = '22023';
  end if;
  select count(*)::integer into v_today from public.opportunities o
  where o.user_id = p_user and o.dm_drafted_at > now() - interval '1 day';

  for v_item in select * from jsonb_array_elements(p_items) loop
    continue when jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item->'reach') <> 'object';
    select * into v_opp from public.opportunities o where o.user_id = p_user and o.url = v_item->>'url';
    continue when not found;
    v_r := v_item->'reach';
    v_email := nullif(btrim(coalesce(v_r->>'emailFound', '')), '');
    if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      v_email := null;
    end if;
    v_reach := jsonb_build_object(
      'buyer', coalesce(v_r->'buyer' = 'true'::jsonb, false),
      'wantsNow', coalesce(v_r->'wantsNow' = 'true'::jsonb, false),
      'warm', coalesce(v_r->'warm' = 'true'::jsonb, false),
      'fresh', coalesce(v_r->'fresh' = 'true'::jsonb, false),
      'dmAllowed', coalesce(v_r->'dmAllowed' = 'true'::jsonb, false) and v_opp.platform <> 'hn',
      'asksForTools', coalesce(v_r->'asksForTools' = 'true'::jsonb, false),
      'emailFound', v_email,
      'reasons', coalesce((
        select jsonb_agg(left(btrim(x), 160)) from (
          select x from jsonb_array_elements_text(case when jsonb_typeof(v_r->'reasons') = 'array' then v_r->'reasons' else '[]'::jsonb end) x
          where btrim(x) <> '' limit 8
        ) s), '[]'::jsonb));
    -- Same rule as `reachLevel` (lib/cmo/reach.ts): not a seller, DMs allowed, recent. The rest only orders.
    v_dm := (v_reach->>'buyer')::boolean and (v_reach->>'fresh')::boolean and (v_reach->>'dmAllowed')::boolean;
    v_level := case when not v_dm then 'reply_first' when v_email is not null then 'email_ready' else 'dm_ready' end;
    v_text := left(nullif(btrim(coalesce(v_item->>'dm', '')), ''), 1000);
    if v_text is not null and (not v_dm or v_today >= 20 or v_opp.dm_draft is not null) then
      v_text := null;
    end if;
    update public.opportunities o set
      reach = v_reach,
      reach_level = v_level,
      dm_draft = coalesce(v_text, o.dm_draft),
      dm_drafted_at = case when v_text is not null then now() else o.dm_drafted_at end
    where o.id = v_opp.id;
    if v_text is not null then
      v_today := v_today + 1;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$_$;


--
-- Name: cmo_save_reply_outcome(uuid, uuid, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_reply_outcome(p_user uuid, p_outcome uuid, p_status text, p_votes integer, p_replies integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_row public.cmo_draft_outcomes;
  v_opp public.opportunities;
  v_where text;
begin
  if p_status is null or p_status not in ('found', 'not_found', 'gone')
     or (p_status = 'found' and p_votes is null and p_replies is null)
     or (p_status <> 'found' and (p_votes is not null or p_replies is not null)) then
    raise exception 'This reply check is not valid.' using errcode = '22023';
  end if;
  update public.cmo_draft_outcomes
  set outcome_status = p_status, outcome_votes = p_votes, outcome_replies = case when p_replies is null then null else greatest(0, p_replies) end, outcome_checked_at = now()
  where id = p_outcome and user_id = p_user and department = 'sales' and action = 'replied' and outcome_checked_at is null
  returning * into v_row;
  if not found then
    return false;
  end if;
  if p_status = 'found' then
    select * into v_opp from public.opportunities where id = v_row.item_id;
    v_where := case when v_opp.platform = 'hn' then 'on Hacker News'
                    when coalesce(v_opp.community, '') ~ '^r/[A-Za-z0-9_]{1,40}$' then 'in ' || v_opp.community
                    else 'on Reddit' end;
    insert into public.cmo_memories (user_id, type, body)
    values (p_user, 'feedback', left(format('A reply %s %s got %s and %s three days later.', v_where,
      case when v_row.mentioned_product then 'that named the product' else 'that only helped' end,
      case when p_votes is null then 'no vote count' when p_votes = 1 then '1 vote' else p_votes || ' votes' end,
      case when p_replies is null then 'no reply count' when p_replies = 1 then '1 reply' else p_replies || ' replies' end), 600));
  end if;
  return true;
end;
$_$;


--
-- Name: post_variants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.post_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    item_id uuid NOT NULL,
    platform text NOT NULL,
    text text NOT NULL,
    source_hash text NOT NULL,
    run_id uuid,
    gen jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT post_variants_gen_check CHECK (((jsonb_typeof(gen) = 'object'::text) AND (octet_length((gen)::text) <= 1024))),
    CONSTRAINT post_variants_platform_check CHECK ((platform = ANY (ARRAY['x'::text, 'threads'::text, 'linkedin'::text, 'facebook'::text]))),
    CONSTRAINT post_variants_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 25000)))
);


--
-- Name: cmo_save_variant(uuid, uuid, uuid, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_save_variant(p_user uuid, p_run uuid, p_item uuid, p_platform text, p_text text, p_gen jsonb DEFAULT '{}'::jsonb) RETURNS public.post_variants
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_item public.content_items;
  v_text text := btrim(coalesce(p_text, ''), E' \t\n\r');
  v_limit integer := (public.platform_profile(p_platform)->>'limit')::integer;
  v_row public.post_variants;
begin
  if not exists (select 1 from public.cmo_runs r where r.id = p_run and r.user_id = p_user and r.kind = 'repurpose_post') then
    raise exception 'Run not found.' using errcode = 'P0002';
  end if;
  select * into v_item from public.content_items
  where id = p_item and user_id = p_user and department = 'post' for update;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_item.status not in ('in_review', 'approved') then
    raise exception 'This post can no longer be rewritten.' using errcode = 'P0001';
  end if;
  if public.thread_valid(v_item.body) then
    raise exception 'A thread cannot be rewritten for another platform.' using errcode = 'P0001';
  end if;
  if public.platform_profile(p_platform)->>'kind' is distinct from 'post' or v_limit is null
     or not (p_platform = any (public.post_variant_platforms(v_item))) then
    raise exception 'This post does not go to that platform.' using errcode = '22023';
  end if;
  if v_text = '' or char_length(v_text) > least(v_limit, 25000) then
    raise exception 'The rewrite must be between 1 and % characters.', least(v_limit, 25000) using errcode = '22023';
  end if;
  if p_gen is not null and (jsonb_typeof(p_gen) <> 'object' or octet_length(p_gen::text) > 1024) then
    raise exception 'This rewrite is not valid.' using errcode = '22023';
  end if;
  insert into public.post_variants (user_id, item_id, platform, text, source_hash, run_id, gen)
  values (p_user, p_item, p_platform, v_text, public.post_core_hash(v_item.body->>'text'), p_run, coalesce(p_gen, '{}'::jsonb))
  on conflict (item_id, platform) do update
  set text = excluded.text, source_hash = excluded.source_hash, run_id = excluded.run_id, gen = excluded.gen, updated_at = now()
  returning * into v_row;
  perform public.schedule_variant_changed(p_item, p_platform);
  return v_row;
end;
$$;


--
-- Name: cmo_script_edit_beat(uuid, integer, text, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_script_edit_beat(p_order uuid, p_beat integer, p_say text, p_show text, p_version timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_order public.work_orders;
  v_beats integer;
  v_say text := nullif(trim(coalesce(p_say, '')), '');
  v_show text := nullif(trim(coalesce(p_show, '')), '');
  v_beat jsonb;
begin
  select * into v_order from public.work_orders
  where id = p_order and user_id = v_user and kind = 'write_video_brief' for update;
  if not found or jsonb_typeof(v_order.brief->'storyboard') is distinct from 'array' then
    raise exception 'Script not found.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.approvals where user_id = v_user and ref_kind = 'work_order' and ref_id = v_order.id
                 and kind = 'script' and status in ('approved', 'edited')) then
    raise exception 'Approve the script first.' using errcode = 'P0001';
  end if;
  if p_version is distinct from v_order.updated_at then
    raise exception 'This script changed. Look at it again before editing.' using errcode = 'P0001';
  end if;
  v_beats := jsonb_array_length(v_order.brief->'storyboard');
  if p_beat is null or p_beat < 1 or p_beat > v_beats then
    raise exception 'That beat is not in this script.' using errcode = '22023';
  end if;
  if v_say is null and v_show is null then
    raise exception 'Write what to say or what to show.' using errcode = '22023';
  end if;
  if char_length(coalesce(v_say, '')) > 300 or char_length(coalesce(v_show, '')) > 300 then
    raise exception 'Keep each line of a beat under 300 characters.' using errcode = '22023';
  end if;
  v_beat := (v_order.brief->'storyboard'->(p_beat - 1))
    || case when v_say is not null then jsonb_build_object('say', v_say) else '{}'::jsonb end
    || case when v_show is not null then jsonb_build_object('show', v_show) else '{}'::jsonb end;
  -- The order's brief is capped at 8192 bytes (`work_orders_brief_check`): say so in words before the constraint does.
  if octet_length(jsonb_set(v_order.brief, array['storyboard', (p_beat - 1)::text], v_beat)::text) > 8192 then
    raise exception 'This script is too long to save. Shorten this beat or another one.' using errcode = '22023';
  end if;
  update public.work_orders set brief = jsonb_set(brief, array['storyboard', (p_beat - 1)::text], v_beat), updated_at = clock_timestamp()
  where id = v_order.id
  returning * into v_order;
  insert into public.work_order_events (user_id, order_id, department, kind, text)
  values (v_user, v_order.id, 'writer', 'note', left('You edited beat ' || p_beat || ' of “' || coalesce(v_order.title, 'the script') || '”', 200));
  return jsonb_build_object('version', v_order.updated_at, 'beat', p_beat, 'say', v_beat->>'say', 'show', v_beat->>'show');
end;
$$;


--
-- Name: cmo_seen_authors(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_seen_authors(p_user uuid) RETURNS TABLE(platform text, author text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select distinct o.platform, lower(btrim(o.author))
  from public.opportunities o
  where o.user_id = p_user
    and lower(btrim(o.author)) not in ('', '[deleted]', '[removed]', 'u/[deleted]', 'u/[removed]')
  limit 5000;
$$;


--
-- Name: cmo_set_edit_mode(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_set_edit_mode(p_id uuid, p_mode text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_mode is null or p_mode not in ('NO_MEANINGFUL_EDIT', 'TOO_SALESY', 'WRONG_VOICE', 'INVENTED_CLAIM',
                                      'TOO_LONG', 'HOOK_REWRITTEN', 'CTA_REMOVED', 'FULL_REWRITE') then
    raise exception 'Unknown edit mode.' using errcode = '22023';
  end if;
  -- A founder's label is never overwritten: it sets `classified_at`, and is checked here too.
  update public.cmo_draft_outcomes set edit_mode = p_mode, classified_at = now(), labelled_by = 'model'
  where id = p_id and classified_at is null and labelled_by is distinct from 'founder';
  return found;
end;
$$;


--
-- Name: cmo_set_week_goal(date, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_set_week_goal(p_week date, p_goal text, p_metric text, p_target integer) RETURNS public.cmo_goals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  return public.cmo_put_goal(public.require_user(), null, p_week, p_goal, p_metric, p_target);
end;
$$;


--
-- Name: cmo_unclassified_outcomes(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_unclassified_outcomes(p_limit integer) RETURNS TABLE(id uuid, draft text, final_text text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select o.id,
    case o.chosen_version when 0 then c.body->>'text' else c.body->'alternates'->>(o.chosen_version - 1) end,
    c.final_text
  from public.cmo_draft_outcomes o
  join public.content_items c on c.id = o.item_id and c.user_id = o.user_id
  where o.department = 'post' and o.action = 'approve' and o.classified_at is null
    and o.similarity is not null and o.chosen_version is not null and c.final_text is not null
  order by o.decided_at
  limit least(greatest(coalesce(p_limit, 0), 0), 100)
$$;


--
-- Name: cmo_update_item(uuid, text, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_update_item(p_id uuid, p_idea text, p_day date) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
begin
  if p_idea is null or char_length(trim(p_idea)) = 0 or char_length(p_idea) > 300 then
    raise exception 'Write the idea in 300 characters or fewer.' using errcode = '22023';
  end if;
  if p_day is null or p_day < current_date or p_day > current_date + 13 then
    raise exception 'Pick a day in the next two weeks.' using errcode = '22023';
  end if;
  update public.content_items set idea = trim(p_idea), day = p_day, updated_at = now()
  where id = p_id and user_id = v_user and status = 'planned'
  returning * into v_row;
  if not found then
    raise exception 'This calendar item is no longer open.' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;


--
-- Name: cmo_usage_paused_check(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_usage_paused_check(p_user uuid, p_kind text) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_usage record;
  v_tz text;
begin
  if p_kind not in ('sales_scan', 'competitor_research', 'niche_video_research') then
    return;
  end if;
  select * into v_usage from public.plan_usage_for(p_user);
  if not coalesce(v_usage.paused, false) then
    return;
  end if;
  select p.timezone into v_tz from public.profiles p where p.id = p_user;
  if v_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v_tz) then
    v_tz := 'UTC';
  end if;
  raise exception 'You used this month''s allowance. New scans start again on %.',
    to_char(v_usage.resets_at at time zone v_tz, 'FMDD Mon') using errcode = 'P0001';
end;
$$;


--
-- Name: cmo_video_seconds(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_video_seconds() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 60 $$;


--
-- Name: cmo_voice_rule_event(public.cmo_corrections, public.cmo_corrections, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_voice_rule_event(p_before public.cmo_corrections, p_after public.cmo_corrections, p_source text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if coalesce(current_setting('opencmo.voice_undo', true), '') = 'on' then
    return;
  end if;
  if p_before.status is not distinct from p_after.status and p_before.rule is not distinct from p_after.rule then
    return;
  end if;
  if p_before.status is distinct from 'active' and p_after.status is distinct from 'active' then
    return;
  end if;
  insert into public.cmo_voice_events (user_id, correction_id, source, before, after, before_status, after_status)
  values (p_after.user_id, p_after.id, p_source,
    case when p_before.status = 'active' then to_jsonb(p_before.rule) end, to_jsonb(p_after.rule),
    p_before.status, p_after.status);
end;
$$;


--
-- Name: cmo_voice_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_voice_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    user_id uuid NOT NULL,
    correction_id uuid,
    field text,
    source text NOT NULL,
    document_id uuid,
    before jsonb,
    after jsonb,
    before_status text,
    after_status text,
    undone_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cmo_voice_events_after_status_check CHECK ((after_status = ANY (ARRAY['proposed'::text, 'active'::text, 'rejected'::text]))),
    CONSTRAINT cmo_voice_events_before_status_check CHECK ((before_status = ANY (ARRAY['proposed'::text, 'active'::text, 'rejected'::text]))),
    CONSTRAINT cmo_voice_events_field_check CHECK ((field = ANY (ARRAY['voice'::text, 'avoid'::text]))),
    CONSTRAINT cmo_voice_events_one_target CHECK (((correction_id IS NULL) <> (field IS NULL))),
    CONSTRAINT cmo_voice_events_size CHECK (((octet_length(COALESCE((before)::text, ''::text)) <= 8192) AND (octet_length(COALESCE((after)::text, ''::text)) <= 8192))),
    CONSTRAINT cmo_voice_events_source_check CHECK ((source = ANY (ARRAY['setup'::text, 'you'::text, 'cmo'::text, 'edits'::text, 'ratings'::text])))
);


--
-- Name: cmo_voice_undo(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_voice_undo(p_event uuid) RETURNS public.cmo_voice_events
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_event public.cmo_voice_events;
  v_doc public.marketing_documents;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':voice', 1713));
  select * into v_event from public.cmo_voice_events
  where user_id = v_user and undone_at is null order by seq desc limit 1 for update;
  if not found then
    raise exception 'There is nothing to undo.' using errcode = 'P0002';
  end if;
  if v_event.id is distinct from p_event then
    raise exception 'Your voice changed since this page loaded. Look at the history again before undoing.' using errcode = 'P0001';
  end if;
  perform set_config('opencmo.voice_undo', 'on', true);
  if v_event.correction_id is not null then
    update public.cmo_corrections
    set rule = coalesce(v_event.before #>> '{}', rule),
        status = case v_event.before_status when 'active' then 'active' else 'rejected' end,
        decided_at = now()
    where id = v_event.correction_id and user_id = v_user;
  else
    perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':doc:brand', 1713));
    select * into v_doc from public.marketing_documents
    where user_id = v_user and kind = 'brand' order by version desc limit 1;
    if found then
      insert into public.marketing_documents (user_id, kind, version, body, created_by)
      values (v_user, 'brand', v_doc.version + 1,
        -- The document keeps both fields (BrandSchema): one that had no value before is emptied, not removed.
        jsonb_set(v_doc.body, array[v_event.field],
          coalesce(v_event.before, case v_event.field when 'avoid' then '[]'::jsonb else '""'::jsonb end)), 'user');
    end if;
  end if;
  perform set_config('opencmo.voice_undo', '', true);
  update public.cmo_voice_events set undone_at = now() where id = v_event.id returning * into v_event;
  return v_event;
end;
$$;


--
-- Name: cmo_zernio_posts(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_zernio_posts(p_user uuid, p_since timestamp with time zone) RETURNS TABLE(item_id uuid, external_id text, external_url text, platform text, social_account_id uuid, zernio_account_id text, published_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select * from public.cmo_zernio_posts_all(p_user, p_since) limit 200;
$$;


--
-- Name: cmo_zernio_posts_all(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cmo_zernio_posts_all(p_user uuid, p_since timestamp with time zone) RETURNS TABLE(item_id uuid, external_id text, external_url text, platform text, social_account_id uuid, zernio_account_id text, published_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(case when d.ref_kind = 'content_item' then d.ref_id end, cap.id) as item_id,
    s.external_id, s.external_url, s.platform, s.account_id, a.zernio_account_id, s.publish_at
  from public.schedule_slots s
  join public.deliverables d on d.id = s.deliverable_id
  left join public.social_accounts a on a.id = s.account_id
  left join lateral (
    select i.id from public.content_items i
    where d.ref_kind = 'clip' and i.user_id = p_user and i.clip_id = d.ref_id and i.department = 'video'
      and i.platform = public.platform_profile_id(s.platform)
    order by i.updated_at desc limit 1
  ) cap on true
  where s.user_id = p_user and s.status = 'published' and s.mode = 'publish' and s.external_id is not null
    and s.publish_at >= p_since
  order by s.publish_at desc;
$$;


--
-- Name: competitors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.competitors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    site text NOT NULL,
    name text NOT NULL,
    logo_url text,
    price text,
    offer text,
    added_via text DEFAULT 'url'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT competitors_added_via_check CHECK ((added_via = ANY (ARRAY['url'::text, 'chat'::text]))),
    CONSTRAINT competitors_logo_url_check CHECK (((char_length(logo_url) <= 500) AND (logo_url ~ '^https://'::text))),
    CONSTRAINT competitors_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT competitors_offer_check CHECK ((char_length(offer) <= 300)),
    CONSTRAINT competitors_price_check CHECK ((char_length(price) <= 200)),
    CONSTRAINT competitors_site_check CHECK (((site ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'::text) AND (char_length(site) <= 253)))
);


--
-- Name: competitor_add(text, text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.competitor_add(p_url text, p_name text DEFAULT NULL::text, p_logo_url text DEFAULT NULL::text, p_price text DEFAULT NULL::text, p_offer text DEFAULT NULL::text, p_via text DEFAULT 'url'::text) RETURNS public.competitors
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := public.require_user();
  v_url text := lower(btrim(coalesce(p_url, '')));
  v_site text;
  v_name text;
  v_row public.competitors;
begin
  if v_url !~ '^https?://' then
    v_url := 'https://' || v_url;
  end if;
  v_site := regexp_replace(split_part(split_part(split_part(regexp_replace(v_url, '^https?://', ''), '/', 1), '?', 1), '#', 1), '^www\.', '');
  v_site := split_part(v_site, ':', 1);
  if char_length(v_url) > 500 or v_site !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
     or char_length(v_site) > 253 or v_site ~ '^[0-9.]+$' or v_site ~ '(^|\.)(localhost|local|internal)$' then
    raise exception 'Paste the competitor''s website, like example.com.' using errcode = '22023';
  end if;
  if coalesce(p_via, 'url') not in ('url', 'chat') then
    raise exception 'Unknown source.' using errcode = '22023';
  end if;
  if (select count(*) from public.competitors c where c.user_id = v_user and c.site <> v_site) >= 20 then
    raise exception 'Keep at most 20 competitors.' using errcode = 'P0001';
  end if;
  v_name := left(nullif(btrim(coalesce(p_name, '')), ''), 80);
  insert into public.competitors (user_id, site, name, logo_url, price, offer, added_via)
  values (v_user, v_site, coalesce(v_name, v_site),
    case when btrim(coalesce(p_logo_url, '')) ~ '^https://' and char_length(btrim(p_logo_url)) <= 500 then btrim(p_logo_url) end,
    left(nullif(btrim(coalesce(p_price, '')), ''), 200), left(nullif(btrim(coalesce(p_offer, '')), ''), 300),
    coalesce(p_via, 'url'))
  on conflict (user_id, site) do update set
    name = coalesce(v_name, public.competitors.name),
    logo_url = coalesce(excluded.logo_url, public.competitors.logo_url),
    price = coalesce(excluded.price, public.competitors.price),
    offer = coalesce(excluded.offer, public.competitors.offer),
    updated_at = now()
  returning * into v_row;
  return v_row;
end;
$_$;


--
-- Name: competitor_remove(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.competitor_remove(p_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.competitors c where c.id = p_id and c.user_id = public.require_user();
  return found;
end;
$$;


--
-- Name: complete_caption_translation(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_caption_translation(p_charge_id uuid, p_body text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.caption_translations;
  v_hash text;
begin
  select * into v_row from public.caption_translations
  where id = p_charge_id and user_id = v_user for update;
  if not found or v_row.status <> 'charged' then
    raise exception 'This translation was cancelled. Try again.' using errcode = 'P0001';
  end if;
  perform public.owned_clip(v_row.clip_id, v_user);
  perform public.check_transcript_body(p_body);
  v_hash := encode(sha256(convert_to(p_body, 'UTF8')), 'hex');
  insert into public.editor_transcripts (clip_id, hash, body)
  values (v_row.clip_id, v_hash, p_body)
  on conflict (clip_id, hash) do nothing;
  update public.caption_translations set status = 'done', hash = v_hash where id = v_row.id;
  return v_hash;
end;
$$;


--
-- Name: complete_cmo_run(uuid, integer, boolean, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_cmo_run(p_run uuid, p_attempt integer, p_ok boolean, p_output jsonb DEFAULT NULL::jsonb, p_error text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.cmo_runs;
begin
  update public.cmo_runs
  set status = case when p_ok then 'done' else 'failed' end,
      output = p_output,
      error = case when p_ok then null else left(coalesce(p_error, 'Something went wrong.'), 500) end,
      finished_at = now(), lease_until = null
  where id = p_run and attempt = p_attempt and status = 'running'
  returning * into v_row;
  if not found then
    return false;
  end if;
  -- Lượt xong nhưng không ra gì để bán (W4 không có thread nào đạt): hoàn credit
  -- như lượt hỏng — người dùng không trả tiền cho một lần quét rỗng.
  if not p_ok or coalesce((p_output->>'refund')::boolean, false) then
    perform public.cmo_refund_run(v_row);
  end if;
  return true;
end;
$$;


--
-- Name: complete_generation(uuid, uuid, text, text, numeric, integer, integer, integer, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_generation(p_task_id uuid, p_attempt_id uuid, p_object_name text, p_name text, p_duration numeric, p_width integer, p_height integer, p_credits integer, p_words jsonb DEFAULT NULL::jsonb, p_quality jsonb DEFAULT NULL::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_task public.tasks;
  v_generation public.generations;
  v_asset public.media_assets;
  v_final int;
  v_words jsonb;
  v_quality jsonb;
  v_user uuid;
begin
  -- One lock order with cancel_generation and cancel_job: the founder's credits, then the generation, then the task
  -- (review follow-up C2). Task first here and generation first there could deadlock a cancel against a finish.
  select user_id into v_user from public.tasks where id = p_task_id;
  if not found then return false; end if;
  perform public.lock_credit_owner(v_user);
  select * into v_generation from public.generations where task_id = p_task_id for update;
  if not found then return false; end if;
  select * into v_task from public.tasks
  where id = p_task_id and kind = 'generate' and attempt_id is not distinct from p_attempt_id
  for update;
  if not found then return false; end if;
  if v_task.status = 'done' then
    return v_generation.status = 'done';
  end if;
  if v_task.status <> 'running' then return false; end if;
  -- The worker names the object itself; checked again so a worker bug cannot attach another
  -- project's file to this generation.
  if p_object_name is null
     or p_object_name !~ ('^' || v_task.user_id || '/' || v_task.job_id || '/gen-[0-9a-f-]{36}\.[a-z0-9]{2,5}$') then
    raise exception 'invalid generated object name';
  end if;

  -- Word timings matter for narrated media only: voiceovers and (v2) explainers, whose captions
  -- the editor builds from them. A bad shape is DROPPED, never failing a paid generation: the
  -- media still works, it just has no captions.
  if (v_generation.kind = 'voice'
      or exists (select 1 from public.ai_models m
                 where m.id = v_generation.model and m.provider = 'opencmo-motion'))
     and p_words is not null
     and jsonb_typeof(p_words) = 'array'
     and jsonb_array_length(p_words) <= 20000
     and octet_length(p_words::text) < 524288
     and not exists (
       select 1 from jsonb_array_elements(p_words) w
       where jsonb_typeof(w) <> 'object'
          or jsonb_typeof(w->'text') is distinct from 'string'
          or jsonb_typeof(w->'start') is distinct from 'number'
          or jsonb_typeof(w->'end') is distinct from 'number'
          or (w->>'start')::numeric < 0
          or (w->>'end')::numeric < (w->>'start')::numeric
     ) then
    v_words := p_words;
  end if;

  -- Long take F9: the garbled-text hint on a finished image. A hint, never a verdict: a bad shape is
  -- dropped and the generation still completes.
  if v_generation.kind = 'image' and public.generation_quality_ok(p_quality) then
    v_quality := p_quality;
  end if;

  insert into public.media_assets (user_id, job_id, storage_path, name, duration, width, height, status, words)
  values (v_task.user_id, v_task.job_id, 'media/' || p_object_name, left(coalesce(nullif(btrim(p_name), ''), 'Generated'), 200),
          p_duration, p_width, p_height, 'ready', v_words)
  returning * into v_asset;

  v_final := least(v_generation.credits_reserved, greatest(coalesce(p_credits, v_generation.credits_reserved), 0));
  update public.generations
  set status = 'done', credits_final = v_final, media_asset_id = v_asset.id, error = null, finished_at = now(),
      quality = v_quality
  where id = v_generation.id;
  if v_generation.credits_reserved - v_final > 0 then
    perform public.credit_settle(v_task.user_id, 'generation', v_generation.id, v_final, 'Generate refund', v_task.job_id);
  end if;
  update public.tasks
  set status = 'done', output = jsonb_build_object('media_asset_id', v_asset.id), error = null,
      finished_at = now(), lease_until = null
  where id = p_task_id;
  -- Shots that continue this one, or start or end on this keyframe, can start once every frame they wait on is
  -- done; the worker's sweep claims them.
  update public.tasks set status = 'queued'
  where status = 'awaiting_input'
    and id in (
      select g.task_id from public.generations g
      where v_generation.id in (g.after_id, g.start_after_id, g.end_after_id)
        and not exists (
          select 1 from public.generations p
          where p.id in (g.after_id, g.start_after_id, g.end_after_id) and p.status <> 'done'
        )
    );
  return true;
end;
$_$;


--
-- Name: complete_job(uuid, uuid, text, numeric, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_job(p_job_id uuid, p_attempt_id uuid, p_title text, p_duration_seconds numeric, p_clips jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.jobs
  set status = 'done',
      title = p_title,
      duration_seconds = p_duration_seconds,
      finished_at = now(),
      lease_until = null
  where id = p_job_id
    and status = 'running'
    and attempt_id is not distinct from p_attempt_id;

  if not found then
    return exists (
      select 1 from public.jobs
      where id = p_job_id
        and status = 'done'
        and attempt_id is not distinct from p_attempt_id
    );
  end if;

  insert into public.clips (
    job_id, idx, hook, start_seconds, end_seconds, score, reason, storage_path, preview_path
  )
  select p_job_id, c.idx, c.hook, c.start_seconds, c.end_seconds, c.score, c.reason,
         c.storage_path, c.preview_path
  from jsonb_populate_recordset(null::public.clips, coalesce(p_clips, '[]'::jsonb)) c
  on conflict (job_id, idx) do update
  set hook = excluded.hook,
      start_seconds = excluded.start_seconds,
      end_seconds = excluded.end_seconds,
      score = excluded.score,
      reason = excluded.reason,
      storage_path = excluded.storage_path,
      preview_path = excluded.preview_path;

  return true;
end;
$$;


--
-- Name: complete_job_publication(uuid, uuid, text, numeric, jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_job_publication(p_job_id uuid, p_attempt_id uuid, p_title text, p_duration_seconds numeric, p_clips jsonb, p_revisions jsonb, p_manifest jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_job public.jobs;
  v_previous jsonb;
begin
  -- Khoá hàng job trước mọi kiểm tra: reclaim/cancel chạy song song phải chờ,
  -- không thì attempt có thể bị requeue giữa lúc đang chèn clip.
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found or p_attempt_id is null then
    return false;
  end if;

  -- Fence đứng TRƯỚC validate: attempt cũ về muộn chỉ nhận false, không được
  -- làm worker tưởng mình gửi dữ liệu hỏng.
  if v_job.status = 'done' and v_job.attempt_id = p_attempt_id then
    return true;
  end if;
  if v_job.status <> 'running' or v_job.attempt_id is distinct from p_attempt_id then
    return false;
  end if;

  if p_clips is null or jsonb_typeof(p_clips) <> 'array' then
    raise exception 'Clips must be a list.' using errcode = '22023';
  end if;
  if p_revisions is null or jsonb_typeof(p_revisions) <> 'array' then
    raise exception 'Revisions must be a list.' using errcode = '22023';
  end if;
  if p_manifest is null or jsonb_typeof(p_manifest) <> 'object' then
    raise exception 'The media manifest must be an object.' using errcode = '22023';
  end if;

  -- Kiểm hình dạng trước khi ép kiểu: lỗi cast uuid/numeric của Postgres là
  -- message kỹ thuật, không nên lọt ra màn hình.
  if exists (
    select 1 from jsonb_array_elements(p_clips) c
    where jsonb_typeof(c) <> 'object'
       or coalesce(c ->> 'id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       or jsonb_typeof(c -> 'idx') is distinct from 'number'
       or (c ->> 'idx') !~ '^[0-9]{1,6}$'
       or jsonb_typeof(c -> 'start_seconds') is distinct from 'number'
       or jsonb_typeof(c -> 'end_seconds') is distinct from 'number'
  ) then
    raise exception 'A clip is missing required fields.' using errcode = '22023';
  end if;

  -- Bảng có check `source_end > source_start`, nhưng message constraint là chữ
  -- kỹ thuật; chặn ở đây để lỗi hiện ra còn đọc được.
  if exists (
    select 1 from jsonb_array_elements(p_clips) c
    where (c ->> 'end_seconds')::numeric <= (c ->> 'start_seconds')::numeric
  ) then
    raise exception 'A clip must end after it starts.' using errcode = '22023';
  end if;

  if (select count(distinct c ->> 'id') <> count(*) or count(distinct (c ->> 'idx')::int) <> count(*)
      from jsonb_array_elements(p_clips) c) then
    raise exception 'Clips must have unique ids and positions.' using errcode = '22023';
  end if;

  -- Không thay thế âm thầm clip cũ ở cùng vị trí: editor/task đang trỏ vào id cũ
  -- sẽ thành mồ côi hoặc bị cascade xoá mất lịch sử sửa của người dùng.
  if exists (
    select 1
    from jsonb_array_elements(p_clips) c
    join public.clips old
      on (old.job_id = p_job_id and old.idx = (c ->> 'idx')::int and old.id <> (c ->> 'id')::uuid)
      or (old.id = (c ->> 'id')::uuid and (old.job_id <> p_job_id or old.idx <> (c ->> 'idx')::int))
  ) then
    raise exception 'A different clip already exists at this position.' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_revisions) r
    where jsonb_typeof(r) <> 'object'
       or jsonb_typeof(r -> 'settings') is distinct from 'object'
       or coalesce(r ->> 'settings_hash', '') !~ '^[0-9a-f]{64}$'
  ) then
    raise exception 'Clip settings are invalid.' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_revisions) r
    where not exists (
      select 1 from jsonb_array_elements(p_clips) c where c ->> 'id' = r ->> 'clip_id'
    )
  ) then
    raise exception 'A revision points to a clip that is not being published.' using errcode = '22023';
  end if;

  if (select count(distinct r ->> 'clip_id') <> count(*) from jsonb_array_elements(p_revisions) r) then
    raise exception 'Each clip can have only one starting revision.' using errcode = '22023';
  end if;

  -- Biên nhận khác đầu vào nghĩa là cùng attempt đã ghi settings bằng dữ liệu
  -- khác — ghi tiếp là để hai phiên bản sự thật cùng tồn tại.
  select revisions into v_previous from public.worker_draft_initializations
  where job_id = p_job_id and attempt_id = p_attempt_id;
  if found and v_previous is distinct from p_revisions then
    raise exception 'Drafts were already initialized with different content.' using errcode = '22023';
  end if;

  insert into public.clips (
    id, job_id, idx, hook, start_seconds, end_seconds, score, reason,
    storage_path, preview_path, source_start, source_end
  )
  select (c ->> 'id')::uuid, p_job_id, (c ->> 'idx')::int, c ->> 'hook',
         (c ->> 'start_seconds')::numeric, (c ->> 'end_seconds')::numeric,
         (c ->> 'score')::numeric, c ->> 'reason', c ->> 'storage_path', c ->> 'preview_path',
         (c ->> 'start_seconds')::numeric, (c ->> 'end_seconds')::numeric
  from jsonb_array_elements(p_clips) c
  where not exists (select 1 from public.clips old where old.id = (c ->> 'id')::uuid);

  -- Settings gốc ghi một lần: clip đã có (attempt trước đã công bố) giữ nguyên.
  update public.clips c
  set settings = r -> 'settings', settings_hash = r ->> 'settings_hash'
  from jsonb_array_elements(p_revisions) r
  where c.id = (r ->> 'clip_id')::uuid and c.settings is null;

  if v_previous is null then
    insert into public.worker_draft_initializations (job_id, attempt_id, revisions)
    values (p_job_id, p_attempt_id, p_revisions);
  end if;

  update public.jobs
  set media_manifest = p_manifest,
      title = p_title,
      duration_seconds = p_duration_seconds,
      status = 'done',
      finished_at = now(),
      lease_until = null
  where id = p_job_id;

  return true;
end;
$_$;


--
-- Name: complete_media_captions(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_media_captions(p_task_id uuid, p_attempt_id uuid, p_body text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_task public.tasks;
  v_hash text;
begin
  select * into v_task from public.tasks
  where id = p_task_id and kind = 'transcribe_media' and status = 'running'
    and attempt_id is not distinct from p_attempt_id
  for update;
  if not found then
    select output ->> 'hash' into v_hash from public.tasks
    where id = p_task_id and status = 'done' and attempt_id is not distinct from p_attempt_id;
    return v_hash;
  end if;
  perform public.check_transcript_body(p_body);
  v_hash := encode(sha256(convert_to(p_body, 'UTF8')), 'hex');
  insert into public.editor_transcripts (clip_id, hash, body)
  values (v_task.clip_id, v_hash, p_body)
  on conflict (clip_id, hash) do nothing;
  update public.tasks
  set status = 'done', error = null, finished_at = now(), lease_until = null,
      output = jsonb_build_object('hash', v_hash, 'src', 'assets/transcripts/' || v_hash || '.json')
  where id = p_task_id;
  return v_hash;
end;
$$;


--
-- Name: complete_media_probe(uuid, uuid, numeric, integer, integer, boolean, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_media_probe(p_asset_id uuid, p_attempt_id uuid, p_duration numeric, p_width integer, p_height integer, p_ok boolean, p_error text DEFAULT NULL::text, p_has_audio boolean DEFAULT NULL::boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_task public.tasks;
  v_error text := case when p_ok then null
    else left(coalesce(p_error, 'We could not read this media file.'), 2000) end;
begin
  if p_attempt_id is null or p_ok is null then return false; end if;
  select * into v_task from public.tasks
  where kind = 'probe_media' and asset_id = p_asset_id and attempt_id = p_attempt_id
  for update;
  if not found then return false; end if;
  if v_task.status in ('done', 'failed') then
    return v_task.status = case when p_ok then 'done' else 'failed' end
      and v_task.duration is not distinct from p_duration
      and v_task.width is not distinct from p_width
      and v_task.height is not distinct from p_height
      and v_task.error is not distinct from v_error;
  end if;
  if v_task.status <> 'running' then return false; end if;
  update public.tasks set status = case when p_ok then 'done' else 'failed' end,
    duration = p_duration, width = p_width, height = p_height, error = v_error,
    finished_at = now(), lease_until = null where id = v_task.id;
  update public.media_assets set status = case when p_ok then 'ready' else 'rejected' end,
    duration = p_duration, width = p_width, height = p_height, error = left(v_error, 500),
    has_audio = case when p_ok then p_has_audio end
  where id = p_asset_id;
  if p_ok then
    perform public.queue_asset_transcript(p_asset_id);
  end if;
  return true;
end;
$$;


--
-- Name: complete_media_transcript(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_media_transcript(p_task_id uuid, p_attempt_id uuid, p_body text, p_source text DEFAULT 'scribe'::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_task public.tasks;
  v_asset public.media_assets;
  v_hash text;
begin
  select * into v_task from public.tasks
  where id = p_task_id and kind = 'transcribe_asset' and status = 'running'
    and attempt_id is not distinct from p_attempt_id
  for update;
  if not found then
    select output ->> 'hash' into v_hash from public.tasks
    where id = p_task_id and kind = 'transcribe_asset' and status = 'done'
      and attempt_id is not distinct from p_attempt_id;
    return v_hash;
  end if;
  perform public.check_transcript_body(p_body);
  select * into v_asset from public.media_assets where id = v_task.asset_id and user_id = v_task.user_id;
  if not found then
    raise exception 'This file is no longer stored with this project.' using errcode = 'P0002';
  end if;
  v_hash := encode(sha256(convert_to(p_body, 'UTF8')), 'hex');
  insert into public.media_transcripts (asset_id, user_id, hash, body, seconds, source)
  values (v_asset.id, v_asset.user_id, v_hash, p_body, greatest(v_asset.duration, 0.001), p_source)
  on conflict (asset_id) do update
    set hash = excluded.hash, body = excluded.body, seconds = excluded.seconds,
        source = excluded.source, created_at = now();
  update public.tasks
  set status = 'done', error = null, finished_at = now(), lease_until = null,
      output = jsonb_build_object('hash', v_hash)
  where id = p_task_id;
  return v_hash;
end;
$$;


--
-- Name: complete_page_capture(uuid, uuid, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_page_capture(p_task_id uuid, p_attempt_id uuid, p_title text, p_width integer, p_height integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_task public.tasks;
  v_capture public.page_captures;
  v_prefix text;
begin
  select * into v_task from public.tasks
  where id = p_task_id and kind = 'capture_page' and attempt_id is not distinct from p_attempt_id
  for update;
  if not found then return false; end if;
  if v_task.status = 'done' then return true; end if;
  if v_task.status <> 'running' then return false; end if;
  select * into v_capture from public.page_captures
  where id = (v_task.payload ->> 'capture_id')::uuid and user_id = v_task.user_id and task_id = v_task.id
  for update;
  if not found then
    raise exception 'This capture no longer exists.' using errcode = 'P0002';
  end if;
  if p_width is null or p_width < 1 or p_height is null or p_height < 1 then
    raise exception 'Invalid capture size.' using errcode = '22023';
  end if;
  v_prefix := v_task.user_id::text || '/' || v_capture.id::text || '/';
  update public.page_captures
  set status = 'ready', error = null, title = left(nullif(btrim(coalesce(p_title, '')), ''), 300),
      width = p_width, height = p_height,
      image_path = v_prefix || 'page.png', boxes_path = v_prefix || 'page.boxes.json',
      finished_at = now()
  where id = v_capture.id;
  update public.tasks
  set status = 'done', error = null, finished_at = now(), lease_until = null,
      output = jsonb_build_object('capture_id', v_capture.id, 'width', p_width, 'height', p_height)
  where id = v_task.id;
  return true;
end;
$$;


--
-- Name: complete_task(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_task(p_task_id uuid, p_attempt_id uuid, p_output jsonb DEFAULT NULL::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.tasks
  set status = 'done',
      output = p_output,
      -- Các cột rút ra từ output để truy vấn được mà không phải mở jsonb: UI
      -- hiện kích thước file và độ phân giải ngay trên danh sách.
      output_path = coalesce(p_output ->> 'output_path', output_path),
      bytes = coalesce((p_output ->> 'bytes')::bigint, bytes),
      width = coalesce((p_output ->> 'width')::int, width),
      height = coalesce((p_output ->> 'height')::int, height),
      duration = coalesce((p_output ->> 'duration')::numeric, duration),
      error = null,
      finished_at = now(),
      lease_until = null
  where id = p_task_id and status = 'running'
    and attempt_id is not distinct from p_attempt_id;

  if found then
    return true;
  end if;

  return exists (
    select 1 from public.tasks
    where id = p_task_id and status = 'done'
      and attempt_id is not distinct from p_attempt_id
  );
end;
$$;


--
-- Name: confirm_object_deletions(bigint[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_object_deletions(p_ids bigint[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_rows int;
begin
  if p_ids is null or array_length(p_ids, 1) is null then return 0; end if;
  delete from public.storage_deletions where id = any(p_ids);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;


--
-- Name: consume_upload_reservation(text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.consume_upload_reservation(p_bucket text, p_object_name text, p_project_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
declare
  v_user uuid := public.require_user();
  v_res public.upload_reservations;
  v_size bigint;
begin
  select * into v_res from public.upload_reservations
    where user_id = v_user and bucket = p_bucket and object_name = p_object_name
    for update;
  if not found or v_res.status <> 'reserved' or v_res.expires_at <= now()
     or v_res.project_id is distinct from p_project_id then
    raise exception 'That upload is not ready. Please upload it again.' using errcode = 'P0001';
  end if;
  select coalesce((metadata->>'size')::bigint, 0) into v_size from storage.objects
    where bucket_id = p_bucket and name = p_object_name;
  if not found or v_size <= 0 or v_size > v_res.declared_size then
    raise exception 'That upload is not ready. Please upload it again.' using errcode = 'P0001';
  end if;
  update public.upload_reservations set status = 'consumed' where id = v_res.id;
end;
$$;


--
-- Name: content_items_post_proposal(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.content_items_post_proposal() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_proposed jsonb;
begin
  if new.department <> 'post' or new.status <> 'in_review' then
    return new;
  end if;
  -- Moved to another platform: the old platform's time and account no longer apply, so a new time is picked.
  if tg_op = 'UPDATE' and old.status = 'in_review' and new.platform is not distinct from old.platform then
    if new.body ? 'proposed' then
      if jsonb_typeof(new.body->'proposed') = 'null' then
        new.body := new.body - 'proposed';
      end if;
    elsif old.body ? 'proposed' then
      new.body := coalesce(new.body, '{}'::jsonb) || jsonb_build_object('proposed', old.body->'proposed');
    end if;
    return new;
  end if;
  begin
    v_proposed := public.post_proposal(new.user_id, new.platform, new.id);
  exception when others then
    -- A time is a convenience on the card; never a reason the draft cannot wait for the founder.
    raise warning 'post proposal for content item % failed: %', new.id, sqlerrm;
    v_proposed := null;
  end;
  new.body := coalesce(new.body, '{}'::jsonb) - 'proposed'
    || case when v_proposed is null then '{}'::jsonb else jsonb_build_object('proposed', v_proposed) end;
  return new;
end;
$$;


--
-- Name: content_items_quote_card_gone(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.content_items_quote_card_gone() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.body ? 'quote_card' and not (coalesce(new.body->'quote_card'->>'object', '') = any (coalesce(new.photos, '{}'))) then
    new.body := new.body - 'quote_card';
  end if;
  return new;
end;
$$;


--
-- Name: correction_from_edits(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.correction_from_edits(p_outcome uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_o public.cmo_draft_outcomes;
  v_rule text;
  v_since timestamptz;
  v_n integer;
  v_founder integer;
  v_edits jsonb;
  v_id uuid;
begin
  select * into v_o from public.cmo_draft_outcomes where id = p_outcome;
  v_rule := public.correction_rule(v_o.edit_mode);
  -- An approve's label (the founder's or the model's), or a skip the founder labelled with a chip (cmo-review-3 2.1).
  if v_o.id is null or v_rule is null or v_o.department <> 'post'
     or not (v_o.action = 'approve' or (v_o.action = 'skip' and v_o.labelled_by = 'founder')) then
    return null;
  end if;
  -- The same lock as `cmo_propose_correction`: one proposal at a time per founder.
  perform pg_advisory_xact_lock(hashtextextended('cmo_corrections:' || v_o.user_id::text, 0));
  if exists (select 1 from public.cmo_corrections where user_id = v_o.user_id and edit_mode = v_o.edit_mode and status = 'proposed'
             and source <> 'ratings') then
    return null;
  end if;
  v_since := greatest(now() - interval '14 days', coalesce((
    select max(created_at) from public.cmo_corrections where user_id = v_o.user_id and edit_mode = v_o.edit_mode), '-infinity'));
  select count(*), count(*) filter (where labelled_by = 'founder') into v_n, v_founder from public.cmo_draft_outcomes
  where user_id = v_o.user_id and department = 'post' and edit_mode = v_o.edit_mode and decided_at > v_since
    and (action = 'approve' or (action = 'skip' and labelled_by = 'founder'));
  -- The founder said it twice; the model needs three to be sure.
  if v_founder < 2 and v_n < 3 then
    return null;
  end if;
  -- An approved rule with the same words already holds; five waiting rules are enough for one founder.
  if exists (select 1 from public.cmo_corrections where user_id = v_o.user_id and status = 'active' and lower(rule) = lower(v_rule))
     or (select count(*) from public.cmo_corrections where user_id = v_o.user_id and status = 'proposed' and source <> 'ratings') >= 5 then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('before', left(e.draft, 300), 'after', left(e.final_text, 300), 'at', e.at)
    order by e.decided_at desc, e.id), '[]'::jsonb)
  into v_edits
  from (
    select case o.chosen_version when 0 then c.body->>'text' else c.body->'alternates'->>(o.chosen_version - 1) end as draft,
      c.final_text, to_char(o.decided_at, 'YYYY-MM-DD') as at, o.decided_at, o.id
    from public.cmo_draft_outcomes o
    join public.content_items c on c.id = o.item_id and c.user_id = o.user_id
    where o.user_id = v_o.user_id and o.department = 'post' and o.action = 'approve' and o.edit_mode = v_o.edit_mode
      and o.decided_at > v_since and c.final_text is not null and o.chosen_version is not null
    order by o.decided_at desc, o.id
    limit 3
  ) e
  where e.draft is not null;
  insert into public.cmo_corrections (user_id, rule, source_edits, edit_mode, times)
  values (v_o.user_id, v_rule, v_edits, v_o.edit_mode, least(v_n, 100))
  returning id into v_id;
  return v_id;
end;
$$;


--
-- Name: correction_rule(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.correction_rule(p_mode text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_mode
    when 'TOO_SALESY' then 'Help first: drop the pitch and the hype.'
    when 'WRONG_VOICE' then 'Write the way I talk: plain words, short sentences, no marketing tone.'
    when 'INVENTED_CLAIM' then 'Never state a number, result or story that is not in my documents.'
    when 'TOO_LONG' then 'Keep it short: one idea, no extra lines.'
    when 'HOOK_REWRITTEN' then 'Open with a plain, specific first line.'
    when 'CTA_REMOVED' then 'End on the point itself: no closing ask, no summary line.'
    else null end
$$;


--
-- Name: create_api_key(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_api_key(p_name text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions'
    AS $$
declare
  v_user uuid := public.require_user();
  v_name text := btrim(coalesce(p_name, ''));
  v_key text;
  v_row public.api_keys;
begin
  if not public.is_paid(v_user) then
    -- P0001 so the route shows the message (lib/api/errors.ts passes it through).
    raise exception 'API keys are part of the paid plans.' using errcode = 'P0001';
  end if;
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'Name the key in 1 to 60 characters.' using errcode = '22023';
  end if;
  if (select count(*) from public.api_keys where user_id = v_user and revoked_at is null) >= 10 then
    raise exception 'You already have 10 active keys. Revoke one first.' using errcode = 'P0001';
  end if;
  v_key := 'ocm_' || encode(gen_random_bytes(24), 'hex');
  insert into public.api_keys (user_id, name, prefix, key_hash)
  values (v_user, v_name, left(v_key, 12), encode(digest(v_key, 'sha256'), 'hex'))
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'prefix', v_row.prefix, 'created_at', v_row.created_at, 'key', v_key);
end;
$$;


--
-- Name: create_blank_edit(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_blank_edit(p_name text DEFAULT NULL::text, p_aspect text DEFAULT '9:16'::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_name text := nullif(left(btrim(coalesce(p_name, '')), 120), '');
  v_job uuid;
  v_clip uuid;
begin
  if p_aspect is null or p_aspect not in ('9:16', '1:1', '16:9') then
    raise exception 'Choose a frame: 9:16, 1:1 or 16:9.' using errcode = '22023';
  end if;
  -- Chặn tạo hàng loạt project rỗng: cùng trần với các lượt tạo project khác.
  if (select count(*) from public.jobs where user_id = v_user and kind = 'edit' and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'You have created many edits in the last hour. Try again later.' using errcode = 'P0001';
  end if;

  insert into public.jobs (user_id, kind, source_url, title, status, aspect, clips_requested, duration_seconds, finished_at)
  values (v_user, 'edit', 'editor://blank', coalesce(v_name, 'Untitled edit'), 'done', p_aspect, 0, 0, now())
  returning id into v_job;
  insert into public.clips (job_id, idx, hook, start_seconds, end_seconds, source_start, source_end, kind)
  values (v_job, -1, coalesce(v_name, 'Untitled edit'), 0, 0, null, null, 'blank')
  returning id into v_clip;
  return v_clip;
end;
$$;


--
-- Name: create_clip_drafts(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_clip_drafts(p_job_id uuid, p_attempt_id uuid, p_revisions jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_job public.jobs;
  v_previous jsonb;
  v_created int;
begin
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found or p_attempt_id is null or v_job.attempt_id is distinct from p_attempt_id
     or v_job.status not in ('running', 'done') then
    raise exception 'This processing attempt is no longer active.' using errcode = 'P0001';
  end if;
  if p_revisions is null or jsonb_typeof(p_revisions) <> 'array' then
    raise exception 'Revisions must be an array.' using errcode = '22023';
  end if;
  select revisions into v_previous from public.worker_draft_initializations
  where job_id = p_job_id and attempt_id = p_attempt_id;
  if found then
    if v_previous is distinct from p_revisions then
      raise exception 'Drafts were already initialized with different content.' using errcode = '22023';
    end if;
    return 0;
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_revisions) item
    where not exists (select 1 from public.clips c
      where c.id = (item ->> 'clip_id')::uuid and c.job_id = p_job_id)
  ) then
    raise exception 'A clip does not belong to this project.' using errcode = '22023';
  end if;
  -- Trước đây constraint của `clip_revisions` chặn hash sai; giờ kiểm ở đây để lỗi
  -- còn đọc được.
  if exists (
    select 1 from jsonb_array_elements(p_revisions) item
    where jsonb_typeof(item -> 'settings') is distinct from 'object'
       or coalesce(item ->> 'settings_hash', '') !~ '^[0-9a-f]{64}$'
  ) then
    raise exception 'Clip settings are invalid.' using errcode = '22023';
  end if;
  update public.clips c
  set settings = item -> 'settings', settings_hash = item ->> 'settings_hash'
  from jsonb_array_elements(p_revisions) item
  where c.id = (item ->> 'clip_id')::uuid and c.settings is null;
  get diagnostics v_created = row_count;
  insert into public.worker_draft_initializations values (p_job_id, p_attempt_id, p_revisions);
  return v_created;
end;
$_$;


--
-- Name: create_generation(uuid, uuid, text, jsonb, text, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_generation(p_job_id uuid, p_clip_id uuid, p_model text, p_spec jsonb, p_spec_hash text, p_request_id uuid, p_order_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_model public.ai_models;
  v_generation public.generations;
  v_task public.tasks;
  v_price int;
  v_parent public.generations;
  v_order public.credit_orders;
  v_start public.generations;
  v_end public.generations;
  v_waits boolean;
begin
  if p_request_id is null then
    raise exception 'Missing request id.' using errcode = '22023';
  end if;
  if p_spec_hash is null or p_spec_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid generation request.' using errcode = '22023';
  end if;
  -- One lock per user: the balance, the running cap and a duplicate hash must be read from one state that two
  -- parallel requests cannot both see.
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 2905));
  -- The credit owner before any generation row (keyframes, the shot it continues), the order complete_generation
  -- takes them in.
  perform public.lock_credit_owner(v_user);
  -- The same request id again (the network dropped after the server wrote it) gets that generation back.
  select g.* into v_generation from public.generations g
  join public.tasks t on t.id = g.task_id
  where t.request_id = p_request_id and g.user_id = v_user;
  if found then
    return jsonb_build_object('generation', to_jsonb(v_generation), 'reused', true);
  end if;
  if exists (select 1 from public.tasks where request_id = p_request_id) then
    raise exception 'That request id was already used.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.jobs
    where id = p_job_id and user_id = v_user and purging_at is null
  ) then
    raise exception 'Project not found.' using errcode = 'P0002';
  end if;
  if p_clip_id is not null and not exists (
    select 1 from public.clips where id = p_clip_id and job_id = p_job_id
  ) then
    raise exception 'Clip not found.' using errcode = 'P0002';
  end if;

  select * into v_model from public.ai_models where id = p_model and enabled;
  if not found then
    raise exception 'This model is not available.' using errcode = '22023';
  end if;
  perform public.ai_check_spec(v_model, p_spec);

  -- A finished generation whose file was deleted from the library cannot be reused: Retry would
  -- return it forever, with no file. Its hash is retired (still 64 hex characters) so a new one can
  -- be made; a shot continuing it then waits for the new one like for any parent.
  update public.generations
  set spec_hash = encode(sha256(convert_to(spec_hash || ':retired:' || id::text, 'UTF8')), 'hex')
  where job_id = p_job_id and spec_hash = p_spec_hash and status = 'done' and media_asset_id is null;

  select * into v_generation from public.generations
  where job_id = p_job_id and spec_hash = p_spec_hash and status in ('queued', 'running', 'done');
  if found then
    return jsonb_build_object('generation', to_jsonb(v_generation), 'reused', true);
  end if;

  -- New generations only (reuse returned above): each one runs a paid prompt check on the worker, and a
  -- blocked prompt is refunded in full, so the web's `generations` limit alone left a free loop open.
  if not public.rate_limit_hit('generation_create', 120, 3600) then
    raise exception 'Too many generations started. Wait a while and try again.' using errcode = 'P0001';
  end if;

  if (select count(*) from public.generations
      where user_id = v_user and status in ('queued', 'running')) >= public.generation_active_limit() then
    raise exception 'Too many generations are running. Wait for one to finish.' using errcode = 'P0001';
  end if;

  v_price := public.ai_price(v_model, p_spec);
  if p_order_id is not null then
    -- Part of a job the user confirmed once (charge before running): its price comes out of the job's
    -- hold, never out of a balance that may have been spent since the confirmation.
    select * into v_order from public.credit_orders where id = p_order_id and user_id = v_user;
    if not found then
      raise exception 'Job not found.' using errcode = 'P0002';
    end if;
    if v_order.status <> 'open' then
      raise exception 'This job is closed. Start it again.' using errcode = 'P0001';
    end if;
    if public.credit_held('credit_order', v_order.id) < v_price then
      raise exception 'This job needs more credits than its estimate. Start it again.' using errcode = 'P0001';
    end if;
  elsif public.credit_balance(v_user) < v_price then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_price, public.credit_balance(v_user) using errcode = 'P0001';
  end if;

  -- A shot that continues another (`after`) waits for it: same project and owner, still live.
  -- The row lock orders this against `complete_generation`, which releases waiting children.
  if p_spec ? 'after' then
    select * into v_parent from public.generations
    where job_id = p_job_id and user_id = v_user and spec_hash = p_spec->>'after'
      and status in ('queued', 'running', 'done')
    for update;
    if not found then
      raise exception 'Start the shot before this one first.' using errcode = '22023';
    end if;
  end if;

  -- A shot on keyframes still being made waits for them: same project and owner, images, still live.
  if p_spec ? 'startAfter' then
    select * into v_start from public.generations
    where job_id = p_job_id and user_id = v_user and spec_hash = p_spec->>'startAfter' and kind = 'image'
      and status in ('queued', 'running', 'done')
    for update;
    if not found then
      raise exception 'Start the keyframes of this shot first.' using errcode = '22023';
    end if;
  end if;
  if p_spec ? 'endAfter' then
    select * into v_end from public.generations
    where job_id = p_job_id and user_id = v_user and spec_hash = p_spec->>'endAfter' and kind = 'image'
      and status in ('queued', 'running', 'done')
    for update;
    if not found then
      raise exception 'Start the keyframes of this shot first.' using errcode = '22023';
    end if;
  end if;
  v_waits := (v_parent.id is not null and v_parent.status <> 'done')
    or (v_start.id is not null and v_start.status <> 'done')
    or (v_end.id is not null and v_end.status <> 'done');

  insert into public.generations (user_id, job_id, clip_id, kind, model, spec, spec_hash, credits_reserved, after_id,
                                  start_after_id, end_after_id)
  values (v_user, p_job_id, p_clip_id, v_model.kind, v_model.id, p_spec, p_spec_hash, v_price, v_parent.id,
          v_start.id, v_end.id)
  returning * into v_generation;
  insert into public.tasks (user_id, kind, job_id, clip_id, payload, request_id, status)
  values (v_user, 'generate', p_job_id, p_clip_id, jsonb_build_object('generation_id', v_generation.id), p_request_id,
          case when v_waits then 'awaiting_input' else 'queued' end)
  returning * into v_task;
  update public.generations set task_id = v_task.id where id = v_generation.id returning * into v_generation;
  if v_price > 0 and v_order.id is not null then
    perform public.credit_order_draw(v_order.id, 'generation', v_generation.id, v_price, 'Generate hold', p_job_id);
  elsif v_price > 0 then
    perform public.credit_hold(v_user, 'generation', v_generation.id, v_price, 'Generate hold', p_job_id);
  end if;

  return jsonb_build_object('generation', to_jsonb(v_generation), 'reused', false);
end;
$_$;


--
-- Name: create_slideshow(text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_slideshow(p_name text DEFAULT NULL::text, p_aspect text DEFAULT '9:16'::text, p_order uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_name text := nullif(left(btrim(coalesce(p_name, '')), 120), '');
  v_job uuid;
  v_clip uuid;
begin
  -- One edit per Slideshow order: a retry after a failed render reuses it instead of making another slideshow.
  if p_order is not null then
    if not public.studio_brain_call() then
      raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
    end if;
    select c.id into v_clip
    from public.work_orders o
    join public.clips c on c.kind = 'slideshow'
      and c.id = case when o.brief->>'clip_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (o.brief->>'clip_id')::uuid end
    join public.jobs j on j.id = c.job_id and j.user_id = v_user
    where o.id = p_order and o.user_id = v_user and o.kind = 'build_slideshow';
    if v_clip is not null then
      return v_clip;
    end if;
    if not exists (select 1 from public.work_orders where id = p_order and user_id = v_user and kind = 'build_slideshow'
                   and status not in ('done', 'failed', 'cancelled')) then
      raise exception 'Order not found.' using errcode = 'P0002';
    end if;
  end if;
  if p_aspect is null or p_aspect not in ('9:16', '1:1', '16:9') then
    raise exception 'Choose a frame: 9:16, 1:1 or 16:9.' using errcode = '22023';
  end if;
  -- Same ceiling as every other way of creating a project.
  if (select count(*) from public.jobs where user_id = v_user and kind = 'edit' and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'You have created many edits in the last hour. Try again later.' using errcode = 'P0001';
  end if;
  insert into public.jobs (user_id, kind, source_url, title, status, aspect, clips_requested, duration_seconds, finished_at, watermark)
  values (v_user, 'edit', 'editor://blank', coalesce(v_name, 'Untitled slideshow'), 'done', p_aspect, 0, 0, now(),
    (select coalesce(plan, 'free') = 'free' from public.profiles where id = v_user))
  returning id into v_job;
  insert into public.clips (job_id, idx, hook, start_seconds, end_seconds, source_start, source_end, kind)
  values (v_job, -1, coalesce(v_name, 'Untitled slideshow'), 0, 0, null, null, 'slideshow')
  returning id into v_clip;
  if p_order is not null then
    -- The brief is capped at 4 KB: a full one keeps working, without the reuse.
    update public.work_orders set brief = brief || jsonb_build_object('clip_id', v_clip), updated_at = now()
    where id = p_order and octet_length((brief || jsonb_build_object('clip_id', v_clip))::text) <= 4096;
  end if;
  return v_clip;
end;
$_$;


--
-- Name: create_upload_edit(text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_upload_edit(p_source_url text, p_aspect text DEFAULT '9:16'::text, p_captions boolean DEFAULT true) RETURNS public.jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_hold int := public.job_hold_credits();
  v_balance int;
  v_plan text;
  v_job public.jobs;
  v_source text := btrim(coalesce(p_source_url, ''));
  v_aspect text := coalesce(p_aspect, '9:16');
begin
  if v_source not like 'storage://%' then
    raise exception 'Upload the video file to edit it.' using errcode = '22023';
  end if;
  if v_aspect not in ('9:16', '1:1', '16:9') then
    raise exception 'Unsupported aspect ratio.' using errcode = '22023';
  end if;

  -- The profile lock first, as retry_job takes it: two creates counted 2 in progress at once and both went in.
  perform 1 from public.profiles where id = v_user for update;
  if (select count(*) from public.jobs
      where user_id = v_user and status in ('queued', 'running') and purging_at is null) >= 3
  then
    raise exception 'You already have 3 projects in progress. Please wait for one to finish.'
      using errcode = 'P0001';
  end if;
  if not public.rate_limit_hit('jobs', 10, 3600) then
    raise exception 'Too many projects started. Please wait a while and try again.'
      using errcode = 'P0001';
  end if;

  perform public.consume_upload_reservation('sources', substring(v_source from 11), null);

  perform 1 from public.profiles where id = v_user for update;
  v_balance := public.credit_balance(v_user);
  if v_balance < v_hold then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_hold, v_balance using errcode = 'P0001';
  end if;
  select plan into v_plan from public.profiles where id = v_user;

  insert into public.jobs (user_id, source_url, clips_requested, watermark, aspect, captions)
  values (v_user, v_source, 1, coalesce(v_plan, 'free') = 'free', v_aspect, coalesce(p_captions, true))
  returning * into v_job;

  perform public.credit_hold(v_user, 'job', v_job.id, v_hold, 'Hold for new job', v_job.id);
  return v_job;
end;
$$;


--
-- Name: credit_balance(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_balance(p_user_id uuid) RETURNS integer
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select coalesce((
    select p.credit_balance
    from public.profiles p
    where p.id = p_user_id
  ), 0);
$$;


--
-- Name: credit_held(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_held(p_ref_kind text, p_ref_id uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(-sum(delta), 0)::int from public.credit_ledger
  where (ref_kind = p_ref_kind and ref_id = p_ref_id)
     -- Dòng trước R6 chỉ có `job_id`: thời đó mọi dòng có job_id được tính là của job.
     or (p_ref_kind = 'job' and ref_kind is null and job_id = p_ref_id);
$$;


--
-- Name: credit_hold(uuid, text, uuid, integer, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_hold(p_user uuid, p_ref_kind text, p_ref_id uuid, p_amount integer, p_reason text, p_job_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_amount is null or p_amount <= 0 then
    return 0;
  end if;
  -- Cùng khoá với trigger cập nhật số dư (`profiles`), lấy ở đúng chỗ trigger đã lấy: thứ
  -- tự khoá của các flow không đổi.
  perform public.lock_credit_owner(p_user);
  if public.credit_balance(p_user) < p_amount then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      p_amount, public.credit_balance(p_user) using errcode = 'P0001';
  end if;
  insert into public.credit_ledger (user_id, delta, reason, job_id, ref_kind, ref_id)
  values (p_user, -p_amount, p_reason, p_job_id, p_ref_kind, p_ref_id);
  return p_amount;
end;
$$;


--
-- Name: credit_order_close(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_order_close(p_order_id uuid) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.credit_order_close_for(public.require_user(), p_order_id);
$$;


--
-- Name: credit_order_close_for(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_order_close_for(p_user uuid, p_order_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.credit_orders;
  v_back integer := 0;
begin
  perform public.lock_credit_owner(p_user);
  select * into v_order from public.credit_orders where id = p_order_id and user_id = p_user for update;
  if not found then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;
  if v_order.status = 'closed' then
    return 0;
  end if;
  v_back := greatest(public.credit_held('credit_order', v_order.id), 0);
  perform public.credit_refund(p_user, 'credit_order', v_order.id, 'Job refund');
  update public.credit_orders set status = 'closed', closed_at = now() where id = v_order.id;
  return v_back;
end;
$$;


--
-- Name: credit_order_draw(uuid, text, uuid, integer, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_order_draw(p_order_id uuid, p_ref_kind text, p_ref_id uuid, p_amount integer, p_reason text, p_job_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.credit_orders;
  v_left integer;
begin
  if p_amount is null or p_amount <= 0 then
    return 0;
  end if;
  select * into v_order from public.credit_orders where id = p_order_id;
  if not found then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;
  perform public.lock_credit_owner(v_order.user_id);
  select * into v_order from public.credit_orders where id = p_order_id for update;
  if v_order.status <> 'open' then
    raise exception 'This job is closed. Start it again.' using errcode = 'P0001';
  end if;
  v_left := public.credit_held('credit_order', v_order.id);
  if v_left < p_amount then
    raise exception 'This job needs more credits than its estimate. Start it again.' using errcode = 'P0001';
  end if;
  perform public.credit_settle(v_order.user_id, 'credit_order', v_order.id, v_left - p_amount, 'Job hold moved', p_job_id);
  perform public.credit_hold(v_order.user_id, p_ref_kind, p_ref_id, p_amount, p_reason, p_job_id);
  return p_amount;
end;
$$;


--
-- Name: credit_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    estimate_credits integer NOT NULL,
    source_kind text,
    source_id uuid,
    request_id uuid NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    subject text,
    CONSTRAINT credit_orders_estimate_credits_check CHECK (((estimate_credits > 0) AND (estimate_credits <= 5000))),
    CONSTRAINT credit_orders_kind_check CHECK ((kind = ANY (ARRAY['long_take'::text, 'explainer'::text, 'studio_video'::text]))),
    CONSTRAINT credit_orders_source_kind_check CHECK ((source_kind = ANY (ARRAY['agent_turn'::text, 'work_order'::text, 'mcp'::text]))),
    CONSTRAINT credit_orders_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text]))),
    CONSTRAINT credit_orders_subject_check CHECK (((subject IS NULL) OR (length(subject) <= 200)))
);


--
-- Name: credit_order_open(text, integer, text, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_order_open(p_kind text, p_estimate integer, p_source_kind text, p_source_id uuid, p_request_id uuid, p_subject text DEFAULT NULL::text) RETURNS public.credit_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_order public.credit_orders;
begin
  if p_request_id is null then
    raise exception 'Missing request id.' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('long_take', 'explainer', 'studio_video') then
    raise exception 'Invalid job.' using errcode = '22023';
  end if;
  if p_estimate is null or p_estimate <= 0 or p_estimate > 5000 then
    raise exception 'Invalid job estimate.' using errcode = '22023';
  end if;
  if p_source_kind is not null and p_source_kind not in ('agent_turn', 'work_order', 'mcp') then
    raise exception 'Invalid job.' using errcode = '22023';
  end if;
  if p_subject is not null and length(p_subject) > 200 then
    raise exception 'Invalid job.' using errcode = '22023';
  end if;
  if p_source_kind = 'agent_turn' and not exists (
    select 1 from public.agent_turns t join public.agent_sessions s on s.id = t.session_id
    where t.id = p_source_id and s.user_id = v_user
  ) then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;
  if p_source_kind = 'work_order' and not exists (
    select 1 from public.work_orders where id = p_source_id and user_id = v_user
  ) then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;
  perform public.lock_credit_owner(v_user);
  select * into v_order from public.credit_orders where request_id = p_request_id;
  if found then
    if v_order.user_id <> v_user then
      raise exception 'That request id was already used.' using errcode = '22023';
    end if;
    return v_order;
  end if;
  insert into public.credit_orders (user_id, kind, estimate_credits, source_kind, source_id, request_id, subject)
  values (v_user, p_kind, p_estimate, p_source_kind, p_source_id, p_request_id, p_subject)
  returning * into v_order;
  perform public.credit_hold(v_user, 'credit_order', v_order.id, p_estimate, 'Job hold');
  return v_order;
end;
$$;


--
-- Name: credit_orders_reap(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_orders_reap() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order record;
  v_count integer := 0;
begin
  for v_order in
    select id, user_id from public.credit_orders
    where status = 'open' and created_at < now() - interval '24 hours'
    order by created_at limit 200
  loop
    perform 1 from public.profiles where id = v_order.user_id for update skip locked;
    if not found and exists (select 1 from public.profiles where id = v_order.user_id) then
      continue;
    end if;
    perform public.credit_order_close_for(v_order.user_id, v_order.id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;


--
-- Name: credit_refund(uuid, text, uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_refund(p_user uuid, p_ref_kind text, p_ref_id uuid, p_reason text, p_job_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.lock_credit_owner(p_user);
  -- Không bao giờ thu thêm khi "hoàn": số đang giữ âm (đã hoàn quá) thì thôi.
  if public.credit_held(p_ref_kind, p_ref_id) <= 0 then
    return 0;
  end if;
  return public.credit_settle(p_user, p_ref_kind, p_ref_id, 0, p_reason, p_job_id);
end;
$$;


--
-- Name: credit_settle(uuid, text, uuid, integer, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_settle(p_user uuid, p_ref_kind text, p_ref_id uuid, p_final integer, p_reason text, p_job_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_delta int;
begin
  perform public.lock_credit_owner(p_user);
  v_delta := public.credit_held(p_ref_kind, p_ref_id) - greatest(coalesce(p_final, 0), 0);
  if v_delta = 0 then
    return 0;
  end if;
  if v_delta < 0 and public.credit_balance(p_user) < -v_delta then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      -v_delta, public.credit_balance(p_user) using errcode = 'P0001';
  end if;
  insert into public.credit_ledger (user_id, delta, reason, job_id, ref_kind, ref_id)
  values (p_user, v_delta, p_reason, p_job_id, p_ref_kind, p_ref_id);
  return v_delta;
end;
$$;


--
-- Name: cut_shorts_order(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cut_shorts_order(p_clip_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  return public.cut_shorts_order_for(public.require_user(), p_clip_id, 'founder');
end;
$$;


--
-- Name: cut_shorts_order_for(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cut_shorts_order_for(p_user uuid, p_clip_id uuid, p_created_by text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_clip public.clips := public.owned_clip(p_clip_id, p_user);
  v_project public.editor_projects;
  v_root public.work_orders;
  v_id uuid;
begin
  if v_clip.kind = 'short' then
    raise exception 'A short is not cut into shorts.' using errcode = 'P0001';
  end if;
  select * into v_project from public.editor_projects where clip_id = p_clip_id for update;
  if not found or v_project.finished_hash is null
     or v_project.finished_hash is distinct from public.editor_document_hash(v_project.document) then
    raise exception 'Mark this edit finished first: shorts are cut only from a finished edit.' using errcode = 'P0001';
  end if;
  if public.cmo_paused(p_user) then
    raise exception 'Your CMO is paused. Resume it to start new work.' using errcode = 'P0001';
  end if;
  select id into v_id from public.work_orders
  where user_id = p_user and kind = 'cut_shorts' and brief->>'clip_id' = p_clip_id::text
    and brief->>'finished_hash' = v_project.finished_hash and status not in ('failed', 'cancelled')
  limit 1;
  if found then
    return v_id;
  end if;
  -- Each order runs the Clip editor and renders three shorts: a daily cap keeps re-marking from looping it.
  if (select count(*) from public.work_orders where user_id = p_user and kind = 'cut_shorts'
      and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You can cut shorts 10 times a day. Try again tomorrow.' using errcode = 'P0001';
  end if;
  v_root := public.work_order_week_root(p_user);
  select id into v_id from public.work_order_create(p_user, v_root.week, v_root.id, 'cut_shorts',
    left('Shorts from “' || coalesce(nullif(v_clip.hook, ''), 'your video') || '”', 200),
    jsonb_build_object('objective', 'Cut 3 shorts from the finished edit.', 'clip_id', p_clip_id,
      'finished_hash', v_project.finished_hash, 'done_when', 'The founder approved the shorts batch.'),
    0, null, '{}', p_created_by);
  return v_id;
end;
$$;


--
-- Name: defer_object_deletions(bigint[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.defer_object_deletions(p_ids bigint[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_rows int;
begin
  update public.storage_deletions set attempts = attempts + 1, deferred_at = clock_timestamp()
    where id = any(p_ids);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;


--
-- Name: delete_brand_kit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_brand_kit(p_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.brand_kits;
  v_logo text;
begin
  delete from public.brand_kits where id = p_id and user_id = v_user returning * into v_row;
  if not found then return false; end if;
  v_logo := v_row.kit->'logo'->>'object';
  if v_logo is not null and not exists(
    select 1 from public.brand_kits where user_id = v_user and kit->'logo'->>'object' = v_logo
  ) then
    insert into public.storage_deletions (bucket, path, user_id) values ('brand', v_logo, v_user)
    on conflict (bucket, path) do nothing;
  end if;
  return true;
end;
$$;


--
-- Name: delete_editor_skill(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_editor_skill(p_name text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  delete from public.editor_skills s where s.user_id = v_user and s.name = lower(trim(coalesce(p_name, '')));
  return found;
end;
$$;


--
-- Name: delete_job(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_job(p_job_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_job public.jobs;
begin
  perform public.lock_credit_owner(v_user);
  select * into v_job from public.jobs
  where id = p_job_id and user_id = v_user for update;
  if not found then
    raise exception 'Project not found.' using errcode = 'P0002';
  end if;
  if v_job.status in ('queued', 'running') then
    raise exception 'Stop this project before deleting it.' using errcode = '22023';
  end if;
  if exists (select 1 from public.tasks t where t.status in ('queued', 'running')
    and (t.job_id = p_job_id
      or t.clip_id in (select id from public.clips where job_id = p_job_id)
      or t.asset_id in (select id from public.media_assets where job_id = p_job_id))) then
    raise exception 'Wait for this project’s tasks to finish before deleting it.' using errcode = '22023';
  end if;
  delete from public.jobs where id = p_job_id and user_id = v_user;
  return found;
end;
$$;


--
-- Name: delete_media_asset(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_media_asset(p_asset_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  delete from public.media_assets m
  using public.jobs j
  where m.id = p_asset_id
    and m.user_id = v_user
    and j.id = m.job_id
    and j.user_id = v_user
    and j.purging_at is null;

  if not found then
    raise exception 'That media file was not found.' using errcode = 'P0002';
  end if;
end;
$$;


--
-- Name: deliverables_caption_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.deliverables_caption_rules() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_caption public.content_items;
begin
  if new.ref_kind <> 'clip' or new.kind not in ('video', 'short') then
    return new;
  end if;
  -- The founder's own video: each caption is approved on its platform's schedule card, not with the video.
  if exists (select 1 from public.work_orders where id = new.order_id and kind = 'post_video') then
    return new;
  end if;
  for v_caption in select * from public.content_items where clip_id = new.ref_id and department = 'video' and user_id = new.user_id loop
    perform public.caption_deliver(v_caption);
  end loop;
  return new;
end;
$$;


--
-- Name: deliverables_parent_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.deliverables_parent_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.parent_id is not null and not exists (
    select 1 from public.deliverables p
    where p.id = new.parent_id and p.user_id = new.user_id and p.kind in ('video', 'short')
  ) then
    raise exception 'A caption belongs to one of your videos or shorts.' using errcode = '23514';
  end if;
  return new;
end;
$$;


--
-- Name: editor_projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editor_projects (
    clip_id uuid NOT NULL,
    manifest jsonb DEFAULT '{"assets": [], "folders": [], "version": 1}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    document jsonb NOT NULL,
    generated_document jsonb,
    finished_at timestamp with time zone,
    finished_hash text,
    CONSTRAINT editor_projects_document_check CHECK (((document IS NULL) OR (octet_length((document)::text) < 262144))),
    CONSTRAINT editor_projects_finished_check CHECK (((finished_at IS NULL) = (finished_hash IS NULL))),
    CONSTRAINT editor_projects_finished_hash_check CHECK ((finished_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT editor_projects_generated_document_check CHECK (((generated_document IS NULL) OR (octet_length((generated_document)::text) < 262144))),
    CONSTRAINT editor_projects_manifest_check CHECK ((pg_column_size(manifest) < 65536))
);


--
-- Name: document_hash(public.editor_projects); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.document_hash(p_project public.editor_projects) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select public.editor_document_hash(p_project.document);
$$;


--
-- Name: documents_v2_channels(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.documents_v2_channels(p_platforms text[]) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_agg(c order by array_position(array['x', 'linkedin', 'threads'], c)), '[]'::jsonb)
  from (select distinct c from unnest(coalesce(p_platforms, '{}')) c where c in ('x', 'linkedin', 'threads')) s;
$$;


--
-- Name: documents_v2_migrate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.documents_v2_migrate() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer := 0;
  v_n integer;
begin
  -- Post plan: the pillars' names become topics, the weekly rhythm stays, the rest is kept under `legacy`.
  update public.marketing_documents d set
    kind = 'post_plan',
    body = jsonb_build_object(
      'topics', coalesce((
        select jsonb_agg(left(btrim(p->>'name'), 300)) from (
          select p from jsonb_array_elements(case when jsonb_typeof(d.body->'pillars') = 'array' then d.body->'pillars' else '[]'::jsonb end) p
          where jsonb_typeof(p) = 'object' and btrim(coalesce(p->>'name', '')) <> '' limit 12
        ) s), '[]'::jsonb),
      'channels', public.documents_v2_channels((select pr.post_platforms from public.profiles pr where pr.id = d.user_id)),
      'rhythm', left(coalesce(d.body->>'cadence', ''), 1500),
      'legacy', d.body)
  where d.kind = 'content_strategy'
    and not exists (select 1 from public.marketing_documents x where x.user_id = d.user_id and x.kind = 'post_plan' and x.version = d.version);
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- Brand: one first version per founder with a Strategy, from its newest voice and words to avoid. The voice history
  -- trigger is told to stay quiet: nothing changed for the founder.
  perform set_config('opencmo.voice_undo', 'on', true);
  insert into public.marketing_documents (user_id, kind, version, body, created_by)
  select s.user_id, 'brand', 1, jsonb_build_object(
      'voice', coalesce(case when jsonb_typeof(s.body->'voice') = 'string' then s.body->>'voice' end, ''),
      'voice_samples', '[]'::jsonb,
      'intro_line', '',
      'avoid', case when jsonb_typeof(s.body->'avoid') = 'array' then s.body->'avoid' else '[]'::jsonb end,
      'look', jsonb_build_object('logo_url', '', 'colors', '[]'::jsonb, 'font', '', 'screenshots', '[]'::jsonb, 'image_styles', '[]'::jsonb)),
    s.created_by
  from (
    select distinct on (m.user_id) m.user_id, m.body, m.created_by
    from public.marketing_documents m where m.kind = 'strategy'
    order by m.user_id, m.version desc
  ) s
  where not exists (select 1 from public.marketing_documents b where b.user_id = s.user_id and b.kind = 'brand');
  get diagnostics v_n = row_count;
  perform set_config('opencmo.voice_undo', '', true);
  return v_count + v_n;
end;
$$;


--
-- Name: editor_document_hash(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.editor_document_hash(p_document jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select encode(sha256(convert_to(p_document::text, 'UTF8')), 'hex');
$$;


--
-- Name: editor_document_shape_ok(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.editor_document_shape_ok(p_document jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
  -- `coalesce`: khoá vắng mặt cho NULL, và `not NULL` là NULL — một `if` sẽ
  -- lặng lẽ cho document thiếu `version` đi qua.
  select coalesce(
    jsonb_typeof(p_document) = 'object'
      and jsonb_typeof(p_document->'version') = 'number'
      and (p_document->>'version') ~ '^[1-9][0-9]*$'
      and jsonb_typeof(p_document->'stage') = 'object'
      and octet_length(p_document::text) < 262144,
    false);
$_$;


--
-- Name: editor_json(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.editor_json(p_clip_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object(
    'clip_id',       p.clip_id,
    'document',      p.document,
    'document_hash', public.editor_document_hash(p.document),
    'manifest',      p.manifest,
    'version',       p.version,
    'updated_at',    p.updated_at
  )
  from public.editor_projects p
  where p.clip_id = p_clip_id;
$$;


--
-- Name: editor_projects_clear_finished(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.editor_projects_clear_finished() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.finished_hash is not null and new.document is distinct from old.document
     and public.editor_document_hash(new.document) is distinct from new.finished_hash then
    new.finished_at := null;
    new.finished_hash := null;
  end if;
  return new;
end;
$$;


--
-- Name: editor_projects_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.editor_projects_rules() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  v_order uuid;
begin
  if new.document is distinct from old.document then
    perform public.approval_close('editor_project', new.clip_id, 'cancelled');
    -- The founder's own video changed after they marked it finished: its posting stops; marking it finished again
    -- starts a new one (C2).
    for v_order in
      select id from public.work_orders where kind = 'post_video' and brief->>'clip_id' = new.clip_id::text
        and status in ('running', 'waiting_founder')
    loop
      perform public.work_order_move(v_order, 'cancelled', 'The edit changed after you marked it finished');
    end loop;
  end if;
  if new.finished_hash is not null and new.finished_hash is distinct from old.finished_hash then
    select j.user_id into v_user from public.clips c join public.jobs j on j.id = c.job_id
    where c.id = new.clip_id and c.kind <> 'short';
    if v_user is not null and not public.cmo_paused(v_user) then
      begin
        perform public.cut_shorts_order_for(v_user, new.clip_id, 'event');
      exception when others then
        raise warning 'cut_shorts rule failed for clip %: %', new.clip_id, sqlerrm;
      end;
    end if;
  end if;
  return new;
end;
$$;


--
-- Name: email_log_claim(uuid, text, uuid[], text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_log_claim(p_user uuid, p_kind text, p_approval_ids uuid[], p_subject text DEFAULT NULL::text, p_summary jsonb DEFAULT NULL::jsonb) RETURNS TABLE(log_id uuid, approval_ids uuid[])
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_day date := (now() at time zone public.schedule_timezone(p_user))::date;
  v_ids uuid[];
  v_id uuid;
begin
  if p_kind not in ('digest', 'weekly', 'push', 'expiring') then
    raise exception 'Unknown email kind.' using errcode = '22023';
  end if;
  -- The expiring-card email is gone (wave 2): an old caller gets nothing to send, not an error.
  if p_kind = 'expiring' then
    return;
  end if;
  if p_summary is not null and (jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 4096) then
    raise exception 'An email summary is a small object.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_log:' || p_user::text, 0));
  if p_kind in ('digest', 'weekly') and (
    exists (select 1 from public.notify_settings n where n.user_id = p_user and not n.email_digest)
    or exists (select 1 from public.profiles p where p.id = p_user and p.digest_days = 'off')
  ) then
    return;
  end if;
  -- Only the founder's own cards that still wait.
  select coalesce(array_agg(a.id order by a.created_at), '{}') into v_ids
  from public.approvals a
  where a.id = any(coalesce(p_approval_ids, '{}')) and a.user_id = p_user and a.status = 'waiting';
  if p_kind = 'push' then
    -- One push per card.
    select coalesce(array_agg(i order by i), '{}') into v_ids from unnest(v_ids) i
    where not exists (select 1 from public.email_log l
                      where l.user_id = p_user and l.kind = 'push' and l.status <> 'failed' and i = any(l.approval_ids));
    if cardinality(v_ids) = 0 then
      return;
    end if;
  end if;
  v_ids := v_ids[1:50];
  insert into public.email_log (user_id, kind, day, approval_ids, subject, summary)
  values (p_user, p_kind, v_day, v_ids, left(nullif(btrim(coalesce(p_subject, '')), ''), 200), p_summary)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    return;
  end if;
  return query select v_id, v_ids;
end;
$$;


--
-- Name: email_log_done(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_log_done(p_log uuid, p_provider_id text, p_error text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_error is null then
    update public.email_log set status = 'sent', provider_id = left(p_provider_id, 100), sent_at = now() where id = p_log;
  else
    update public.email_log set status = 'failed', error = left(p_error, 500) where id = p_log;
    delete from public.email_log where id = p_log and kind = 'digest';
  end if;
end;
$$;


--
-- Name: email_log_skip(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_log_skip(p_user uuid, p_kind text, p_summary jsonb DEFAULT NULL::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_id uuid;
begin
  if p_kind not in ('digest', 'weekly') then
    raise exception 'Only a digest or weekly email can be skipped.' using errcode = '22023';
  end if;
  if p_summary is not null and (jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 4096) then
    raise exception 'An email summary is a small object.' using errcode = '22023';
  end if;
  insert into public.email_log (user_id, kind, day, approval_ids, status, summary)
  values (p_user, p_kind, (now() at time zone public.schedule_timezone(p_user))::date, '{}', 'skipped', p_summary)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end;
$$;


--
-- Name: email_unsubscribe(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_unsubscribe(p_token uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.notify_settings
  set email_digest = false, unsubscribed_at = coalesce(unsubscribed_at, now()), updated_at = now()
  where unsubscribe_token = p_token;
  return true;
end;
$$;


--
-- Name: enforce_write_budget(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_write_budget() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_rows int;
  v_bytes bigint;
  v_size bigint;
begin
  if v_user is null then
    return new;
  end if;
  -- Serialised per user and table, so parallel calls cannot all pass the same check.
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':write-budget:' || tg_table_name, 0));
  -- Statements, not a CASE expression: plpgsql resolves every `new.<field>` in an expression on each table.
  if tg_table_name = 'editor_transcripts' then
    v_size := octet_length(new.body);
  elsif tg_table_name = 'editor_revisions' then
    v_size := pg_column_size(new.document);
  else
    v_size := pg_column_size(new.body);
  end if;
  delete from public.write_budget_ledger
  where user_id = v_user and table_name = tg_table_name and created_at <= now() - interval '1 hour';
  select count(*), coalesce(sum(bytes), 0) into v_rows, v_bytes
  from public.write_budget_ledger where user_id = v_user and table_name = tg_table_name;
  if v_rows >= public.write_budget_rows(tg_table_name) or v_bytes + v_size > public.write_budget_bytes() then
    raise exception 'You have saved a lot of changes in the last hour. Wait a few minutes and try again.'
      using errcode = 'P0001';
  end if;
  insert into public.write_budget_ledger (user_id, table_name, bytes) values (v_user, tg_table_name, v_size);
  return new;
end;
$$;


--
-- Name: enqueue_cmo_run(text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enqueue_cmo_run(p_kind text, p_input jsonb DEFAULT '{}'::jsonb) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- Posting is ordered only by Schedule, for a slot whose card the founder approved.
  -- The schedule's own jobs are free and spend provider money (the planner model, ScrapeCreators): only the schedule
  -- queues them (enqueue_cmo_run_for), never a direct call (review R5).
  if p_kind in ('publish_post', 'review_week', 'pull_metrics', 'summarize_memory', 'distill_ratings', 'repurpose_post', 'photo_caption') then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  return public.cmo_enqueue(public.require_user(), p_kind, p_input);
end;
$$;


--
-- Name: enqueue_cmo_run_for(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enqueue_cmo_run_for(p_user uuid, p_kind text, p_input jsonb DEFAULT '{}'::jsonb) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_kind = 'publish_post' then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  return public.cmo_enqueue(p_user, p_kind, p_input);
end;
$$;


--
-- Name: enqueue_expired_object_paths(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enqueue_expired_object_paths(p_limit integer DEFAULT 200) RETURNS TABLE(id bigint, bucket text, path text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_job uuid;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid cleanup batch size.' using errcode = '22023';
  end if;

  -- Job `queued/running` không nằm trong danh sách: worker có thể đang ghi vào
  -- đúng những object này. Job treo được reconciler chuyển sang `failed` trước,
  -- rồi mới tới lượt retention — không có đường tắt.
  for v_job in
    with due as (
      select j.id
      from public.jobs j
      where j.purging_at is null
        and j.expires_at < now()
        and j.status::text in ('done', 'failed', 'cancelled')
        and not exists (
          select 1
          from public.tasks t
          left join public.clips c on c.id = t.clip_id
          where (t.job_id = j.id or c.job_id = j.id)
            and t.status in ('queued', 'running')
        )
      order by j.expires_at, j.id
      limit p_limit
      for update skip locked
    ),
    marked as (
      update public.jobs j set purging_at = now()
      from due where j.id = due.id
      returning j.id
    )
    select marked.id from marked
  loop
    perform public.enqueue_job_objects(v_job);
  end loop;

  return query
    select d.id, d.bucket, d.path
    from public.storage_deletions d
    order by d.attempts, d.id
    limit p_limit;
end;
$$;


--
-- Name: enqueue_job_objects(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enqueue_job_objects(p_job_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_job public.jobs%rowtype;
  v_rows int;
begin
  select * into v_job from public.jobs where id = p_job_id;
  if not found then return 0; end if;

  insert into public.storage_deletions (bucket, path, job_id, user_id)
  select found_path.bucket, found_path.path, p_job_id, v_job.user_id
  from (
    select 'clips'::text as bucket, c.storage_path as path
      from public.clips c where c.job_id = p_job_id
    union
    select 'clips', c.preview_path from public.clips c where c.job_id = p_job_id
    union
    select coalesce(entry.value->>'bucket', 'renders'), entry.value->>'object'
      from public.tasks t
      left join public.clips c on c.id = t.clip_id
      cross join lateral jsonb_each(
        case when jsonb_typeof(t.output->'manifest'->'files') = 'object'
             then t.output->'manifest'->'files' else '{}'::jsonb end) entry
     where t.job_id = p_job_id or c.job_id = p_job_id
    union
    select coalesce(section.value->>'bucket', 'sources'), section.value->>'object'
      from public.tasks t
      left join public.clips c on c.id = t.clip_id
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(t.output->'manifest'->'sections') = 'array'
             then t.output->'manifest'->'sections' else '[]'::jsonb end) section
     where t.job_id = p_job_id or c.job_id = p_job_id
    union
    select 'renders', t.output_path
      from public.tasks t
      left join public.clips c on c.id = t.clip_id
     where t.job_id = p_job_id or c.job_id = p_job_id
    union
    -- A browser upload exists before the worker writes its output manifest; until then the payload is the
    -- only lasting reference to it.
    select coalesce(t.payload->>'bucket', 'exports'), t.payload->>'object'
      from public.tasks t
      left join public.clips c on c.id = t.clip_id
     where (t.job_id = p_job_id or c.job_id = p_job_id)
       and t.kind in ('client_export', 'finalize', 'render_document', 'render_stills')
    union
    -- A still export's PNGs (P5 B2): a crashed attempt has no output manifest, so they are found by the prefix.
    select 'exports', o.name
      from public.tasks t
      left join public.clips c on c.id = t.clip_id
      join storage.objects o on o.bucket_id = 'exports' and o.name like (t.payload->>'still_prefix') || '-%'
     where (t.job_id = p_job_id or c.job_id = p_job_id)
       and t.kind = 'render_stills' and t.payload->>'still_prefix' ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
    union
    select 'media', substring(m.storage_path from 7)
      from public.media_assets m
     where m.job_id = p_job_id and m.storage_path like 'media/%'
    union
    select coalesce(section.value->>'bucket', 'sources'), section.value->>'object'
      from jsonb_array_elements(
        case when jsonb_typeof(v_job.media_manifest->'sections') = 'array'
             then v_job.media_manifest->'sections' else '[]'::jsonb end) section
    union
    select coalesce(proxy.value->>'bucket', 'sources'), proxy.value->>'object'
      from jsonb_each(
        case when jsonb_typeof(v_job.media_manifest->'proxies') = 'object'
             then v_job.media_manifest->'proxies' else '{}'::jsonb end) proxy
    union
    select coalesce(master.value->>'bucket', 'renders'), master.value->>'object'
      from jsonb_each(
        case when jsonb_typeof(v_job.media_manifest->'masters') = 'object'
             then v_job.media_manifest->'masters' else '{}'::jsonb end) master
    union
    select coalesce(master.value->>'bucket', 'renders'), master.value->>'transcript'
      from jsonb_each(
        case when jsonb_typeof(v_job.media_manifest->'masters') = 'object'
             then v_job.media_manifest->'masters' else '{}'::jsonb end) master
    union
    select 'sources', substring(v_job.source_url from 11)
     where v_job.source_url like 'storage://%'
  ) as found_path
  where found_path.path is not null
    and found_path.path <> ''
    and found_path.path not like '%..%'
    and found_path.bucket in ('clips', 'sources', 'renders', 'media', 'exports')
  on conflict (bucket, path) do nothing;

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$_$;


--
-- Name: expired_clip_paths(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expired_clip_paths() RETURNS TABLE(job_id uuid, storage_path text, preview_path text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select c.job_id, c.storage_path, c.preview_path
  from public.clips c
  join public.jobs j on j.id = c.job_id
  where j.expires_at < now();
$$;


--
-- Name: expired_object_paths(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expired_object_paths(p_limit integer DEFAULT 200) RETURNS TABLE(id bigint, bucket text, path text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select * from public.expired_object_paths(p_limit, clock_timestamp()); $$;


--
-- Name: expired_object_paths(integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expired_object_paths(p_limit integer, p_started_at timestamp with time zone) RETURNS TABLE(id bigint, bucket text, path text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_started_at is null then
    raise exception 'Invalid cleanup invocation.' using errcode = '22023';
  end if;
  perform public.enqueue_expired_object_paths(p_limit);
  return query select d.id, d.bucket, d.path from public.storage_deletions d
    where d.deferred_at is null or d.deferred_at < p_started_at
    order by d.attempts, d.id limit p_limit;
end;
$$;


--
-- Name: fail_task(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fail_task(p_task_id uuid, p_attempt_id uuid, p_error text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_task public.tasks;
begin
  update public.tasks
  set status = 'failed',
      error = left(coalesce(p_error, 'Rendering failed. Please try again.'), 2000),
      finished_at = now(),
      lease_until = null
  where id = p_task_id and status = 'running'
    and attempt_id is not distinct from p_attempt_id
  returning * into v_task;

  if found then
    -- An export the worker could not finish gives the day's export back, counted on the day it was asked for.
    if v_task.kind in ('render_document', 'render_stills') then
      perform public.release_rate_limit_for(v_task.user_id, 'export', v_task.created_at);
    end if;
    return true;
  end if;

  return exists (
    select 1 from public.tasks
    where id = p_task_id and status = 'failed'
      and attempt_id is not distinct from p_attempt_id
  );
end;
$$;


--
-- Name: finalize_job_failure(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finalize_job_failure(p_job_id uuid, p_attempt_id uuid, p_error text, p_operation_key text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  v_prev jsonb;
  v_rows int;
  v_refund int := 0;
  v_result jsonb;
begin
  select user_id into v_user from public.jobs where id = p_job_id;
  if v_user is null then
    return jsonb_build_object('transitioned', false, 'refunded', 0);
  end if;

  perform public.lock_credit_owner(v_user);

  select result into v_prev
  from public.worker_operations where operation_key = p_operation_key;
  if found then
    return v_prev;
  end if;

  update public.jobs
  set status = 'failed',
      error = left(p_error, 2000),
      finished_at = now(),
      lease_until = null
  where id = p_job_id
    and status = 'running'
    and attempt_id is not distinct from p_attempt_id;
  get diagnostics v_rows = row_count;

  if v_rows > 0 then
    v_refund := public.credit_refund(v_user, 'job', p_job_id, 'Refund: job failed', p_job_id);
  end if;

  v_result := jsonb_build_object('transitioned', v_rows > 0, 'refunded', v_refund);

  insert into public.worker_operations (operation_key, job_id, kind, result)
  values (p_operation_key, p_job_id, 'fail', v_result);

  return v_result;
end;
$$;


--
-- Name: finish_cmo_run(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finish_cmo_run(p_id uuid, p_ok boolean, p_error text DEFAULT NULL::text) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.cmo_runs;
begin
  update public.cmo_runs
  set status = case when p_ok then 'done' else 'failed' end,
      error = case when p_ok then null else left(coalesce(p_error, 'Something went wrong.'), 500) end,
      finished_at = now()
  where id = p_id and user_id = v_user and status = 'running'
  returning * into v_row;
  if not found then
    raise exception 'This task has already finished.' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;


--
-- Name: first_touch_channel(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.first_touch_channel(p_touch jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select coalesce(
    nullif(p_touch->>'ref', ''),
    nullif(p_touch->>'utm_source', ''),
    nullif(p_touch->>'referrer_host', ''),
    'direct'
  );
$$;


--
-- Name: freeze_clip_revision(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.freeze_clip_revision() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  -- Tiếng Anh: message của trigger đi thẳng qua PostgREST ra màn hình.
  raise exception 'Revisions cannot be changed.' using errcode = 'P0001';
end;
$$;


--
-- Name: generation_active_limit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generation_active_limit() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select 40 $$;


--
-- Name: generation_quality_ok(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generation_quality_ok(p_quality jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select p_quality is not null
     and jsonb_typeof(p_quality) = 'object'
     and (select count(*) from jsonb_object_keys(p_quality)) = 1
     and p_quality->>'text' in ('none', 'minor', 'severe');
$$;


--
-- Name: get_or_create_editor_project(uuid, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_or_create_editor_project(p_clip_id uuid, p_document jsonb, p_manifest jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_manifest jsonb := coalesce(p_manifest, '{"version":1,"folders":[],"assets":[]}'::jsonb);
begin
  if not public.editor_document_shape_ok(p_document) then
    raise exception 'This project could not be read.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_manifest) <> 'object' then
    raise exception 'The project manifest must be an object.' using errcode = '22023';
  end if;
  if pg_column_size(v_manifest) >= 65536 then
    raise exception 'This project has too many assets to save.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);

  insert into public.editor_projects (clip_id, manifest, document, generated_document)
  values (p_clip_id, v_manifest, p_document, p_document)
  on conflict (clip_id) do nothing;

  return public.editor_json(p_clip_id);
end;
$$;


--
-- Name: grant_annual_credits(timestamp with time zone, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.grant_annual_credits(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 1000) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
 r record; v_tran public.creem_transactions%rowtype; v_monthly integer; v_credits integer; v_rows integer;
 v_due timestamptz; v_total integer := 0;
begin
 for r in
  select s.subscription_id,s.customer_id,s.user_id,s.product_id from public.creem_subscriptions s
  where s.interval='year' and s.user_id is not null and s.grant_anchor is not null
    and s.status in ('active','trialing','scheduled_cancel') and s.grants_in_period<12
    and s.grant_anchor + s.grants_in_period * interval '1 month' <= p_now
  order by s.grant_anchor limit p_limit
 loop
  -- The same lock order as `process_creem_event`, so a webhook and this job cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('creem:customer:'||r.customer_id,0));
  perform 1 from public.profiles where id=r.user_id for update;
  perform pg_advisory_xact_lock(hashtextextended('creem:subscription:'||r.subscription_id,0));
  select credits into v_monthly from public.billing_catalog where creem_product_id=r.product_id;
  if v_monthly is null then continue; end if;
  loop
   v_due := null;
   select s.grant_anchor + s.grants_in_period * interval '1 month' into v_due from public.creem_subscriptions s
    where s.subscription_id=r.subscription_id and s.status in ('active','trialing','scheduled_cancel') and s.grants_in_period<12
      and s.grant_anchor + s.grants_in_period * interval '1 month' <= p_now
      and (s.current_period_end is null or s.grant_anchor + s.grants_in_period * interval '1 month' < s.current_period_end);
   exit when v_due is null;
   select t.* into v_tran from public.creem_transactions t join public.creem_subscriptions s on s.current_transaction_id=t.transaction_id
    where s.subscription_id=r.subscription_id for update of t;
   exit when v_tran.transaction_id is null;
   -- Fully refunded or disputed: nothing more is owed. Partly refunded: the rest of the year shrinks with the money.
   exit when v_tran.amount>0 and v_tran.refunded_amount>=v_tran.amount;
   v_credits := case when v_tran.amount>0 then (v_monthly::numeric*(v_tran.amount-v_tran.refunded_amount)/v_tran.amount)::integer else v_monthly end;
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   select r.user_id,v_credits,'Annual plan monthly credits','creem:'||r.subscription_id||':'||to_char(v_due,'YYYY-MM')
   where v_credits>0
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=1 then
    update public.creem_transactions set granted_credits=granted_credits+v_credits where transaction_id=v_tran.transaction_id;
    v_total := v_total+v_credits;
   end if;
   update public.creem_subscriptions set grants_in_period=grants_in_period+1 where subscription_id=r.subscription_id;
  end loop;
 end loop;
 return v_total;
end;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;


--
-- Name: heartbeat_job(uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.heartbeat_job(p_job_id uuid, p_attempt_id uuid, p_lease_seconds integer DEFAULT 120) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with touched as (
    update public.jobs
    set heartbeat_at = now(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    where id = p_job_id and status = 'running' and attempt_id = p_attempt_id
    returning 1
  )
  select exists (select 1 from touched);
$$;


--
-- Name: heartbeat_task(uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.heartbeat_task(p_task_id uuid, p_attempt_id uuid, p_lease_seconds integer DEFAULT 120) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with touched as (
    update public.tasks
    set heartbeat_at = now(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    where id = p_task_id and status = 'running' and attempt_id = p_attempt_id
    returning 1
  )
  select exists (select 1 from touched);
$$;


--
-- Name: is_paid(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_paid(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(
    (select p.plan in ('starter', 'creator')
       from public.profiles p
      where p.id = p_user
        and (auth.uid() is null or auth.uid() = p_user)),
    false);
$$;


--
-- Name: jcs(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.jcs(p jsonb) RETURNS text
    LANGUAGE plpgsql STABLE STRICT
    SET search_path TO 'public'
    AS $$
begin
  case jsonb_typeof(p)
    when 'object' then
      return '{' || coalesce((
        select string_agg(to_jsonb(k)::text || ':' || public.jcs(v), ',' order by k collate "C")
        from jsonb_each(p) as e(k, v)), '') || '}';
    when 'array' then
      return '[' || coalesce((
        select string_agg(public.jcs(v), ',' order by i)
        from jsonb_array_elements(p) with ordinality as a(v, i)), '') || ']';
    else
      return p::text;
  end case;
end;
$$;


--
-- Name: job_credits_spent(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.job_credits_spent(p_job_id uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.credit_held('job', p_job_id);
$$;


--
-- Name: job_hold_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.job_hold_credits() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select 10 $$;


--
-- Name: lapsed_social_accounts(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lapsed_social_accounts(p_limit integer DEFAULT 100) RETURNS TABLE(id uuid, user_id uuid, zernio_account_id text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.id, a.user_id, a.zernio_account_id
  from public.social_accounts a
  where not public.cmo_paid(a.user_id)
  order by a.connected_at nulls first, a.id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;


--
-- Name: library_delete_entry(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.library_delete_entry(p_url text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer;
begin
  delete from public.library_entries le
  using public.opportunities o
  where o.id = le.opportunity_id and o.url = btrim(coalesce(p_url, ''));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


--
-- Name: list_projects(timestamp with time zone, uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_projects(p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 24) RETURNS SETOF public.jobs
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_limit int := least(greatest(coalesce(p_limit, 24), 1), 50);
  v_query text := nullif(trim(coalesce(p_query, '')), '');
  v_pattern text;
begin
  if v_query is not null then
    -- `%` and `_` the user types are text, not wildcards. Escape `\` first, or the next two
    -- replacements escape the backslashes they just added.
    v_pattern := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  select j.*
  from public.projects p
  join public.jobs j on j.id = p.job_id
  where p.user_id = v_user
    and p.kind = 'clip'
    and (
      p_cursor_created_at is null
      or p_cursor_id is null
      or (j.created_at, j.id) < (p_cursor_created_at, p_cursor_id)
    )
    and (
      v_pattern is null
      or coalesce(j.name, '') ilike v_pattern escape '\'
      or coalesce(j.title, '') ilike v_pattern escape '\'
    )
  order by j.created_at desc, j.id desc
  limit v_limit;
end;
$$;


--
-- Name: live_source_paths(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.live_source_paths() RETURNS TABLE(path text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select substring(j.source_url from 11)
  from public.jobs j
  where j.source_url like 'storage://%'
    and (
      j.status in ('queued', 'running')
      or (j.status in ('failed', 'done') and j.expires_at > now())
    );
$$;


--
-- Name: lock_credit_owner(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_credit_owner(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform 1 from public.profiles where id = p_user_id for update;
end;
$$;


--
-- Name: look_check_begin(uuid, text, uuid, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.look_check_begin(p_user uuid, p_ref_kind text, p_ref_id uuid, p_order uuid, p_doc_key text, p_files jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_round smallint;
  v_prior public.look_checks;
  v_task uuid;
begin
  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) not between 1 and 20
     or p_doc_key is null
     or exists (select 1 from jsonb_array_elements(p_files) f where coalesce(f->>'path', '') = '' or coalesce(f->>'clip_id', '') = '') then
    return false;
  end if;
  select * into v_prior from public.look_checks
  where ref_kind = p_ref_kind and coalesce(order_id, ref_id) = coalesce(p_order, p_ref_id) and status <> 'superseded'
  order by round desc limit 1 for update;
  if not found then
    v_round := 0;
  elsif v_prior.status = 'checking' then
    if v_prior.ref_id = p_ref_id and v_prior.doc_key = p_doc_key then
      return true;  -- the same render, already being checked
    end if;
    -- A newer render (an edit made during the check): the old check could only raise a card for a render that is no
    -- longer current, so this one takes its place at the same round. A running task that finishes later finds no
    -- `checking` row and changes nothing.
    update public.look_checks set status = 'superseded', settled_at = now() where id = v_prior.id;
    update public.tasks set status = 'cancelled' where id = v_prior.task_id and status = 'queued';
    v_round := v_prior.round;
  elsif v_prior.round = 0 and v_prior.status in ('sent_back', 'claimed') then
    v_round := 1;
  else
    -- Passed, failed in round 1, or could not run: a later render of the same order is not checked again.
    return false;
  end if;
  insert into public.tasks (user_id, kind, payload, status, request_id)
  values (p_user, 'look_check',
    jsonb_build_object('ref_kind', p_ref_kind, 'ref_id', p_ref_id, 'round', v_round, 'files', p_files),
    'queued', gen_random_uuid())
  returning id into v_task;
  insert into public.look_checks (user_id, ref_kind, ref_id, order_id, round, doc_key, task_id)
  values (p_user, p_ref_kind, p_ref_id, p_order, v_round, p_doc_key, v_task);
  return true;
end;
$$;


--
-- Name: look_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.look_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    ref_kind text NOT NULL,
    ref_id uuid NOT NULL,
    order_id uuid,
    round smallint NOT NULL,
    doc_key text NOT NULL,
    task_id uuid,
    status text DEFAULT 'checking'::text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    claimed_at timestamp with time zone,
    raised_at timestamp with time zone,
    CONSTRAINT look_checks_doc_key_check CHECK ((char_length(doc_key) <= 100)),
    CONSTRAINT look_checks_ref_kind_check CHECK ((ref_kind = ANY (ARRAY['editor_project'::text, 'short_batch'::text, 'studio_step'::text]))),
    CONSTRAINT look_checks_result_check CHECK (((result IS NULL) OR ((jsonb_typeof(result) = 'object'::text) AND (octet_length((result)::text) <= 65536)))),
    CONSTRAINT look_checks_round_check CHECK ((round = ANY (ARRAY[0, 1]))),
    CONSTRAINT look_checks_status_check CHECK ((status = ANY (ARRAY['checking'::text, 'passed'::text, 'failed'::text, 'sent_back'::text, 'claimed'::text, 'error'::text, 'superseded'::text])))
);


--
-- Name: look_check_raise(public.look_checks); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.look_check_raise(p_check public.look_checks) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.work_orders;
begin
  case p_check.ref_kind
    when 'editor_project' then
      -- Only for the edit that was rendered: an edit made during the check gets its own render and card.
      if p_check.doc_key = (select public.editor_document_hash(document) from public.editor_projects where clip_id = p_check.ref_id) then
        select * into v_order from public.work_orders where id = p_check.order_id and kind = 'post_video';
        if found then
          -- The founder's own finished video: no card of its own, each platform asks on its schedule card.
          perform public.post_video_ready(v_order, p_check.ref_id);
        else
          perform public.approval_raise(p_check.user_id, 'editor_project', p_check.ref_id);
          if p_check.order_id is not null then
            perform public.work_order_wait_founder(p_check.order_id, 'Your video is rendered');
          end if;
        end if;
      end if;
    when 'short_batch' then
      update public.short_batches set status = 'waiting_founder' where id = p_check.ref_id and status = 'rendering';
      if found then
        perform public.approval_raise(p_check.user_id, 'short_batch', p_check.ref_id);
        if p_check.order_id is not null then
          perform public.work_order_wait_founder(p_check.order_id, 'Shorts are ready for you');
        end if;
      end if;
    when 'studio_step' then
      -- `studio_steps_sync` raises the card when the step turns `waiting`.
      update public.studio_steps set status = 'waiting' where id = p_check.ref_id and status = 'running';
      if found and p_check.order_id is not null then
        perform public.work_order_wait_founder(p_check.order_id, 'Your slideshow is rendered');
      end if;
  end case;
  update public.look_checks set raised_at = now() where id = p_check.id;
end;
$$;


--
-- Name: look_check_raise_safe(public.look_checks); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.look_check_raise_safe(p_check public.look_checks) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.look_check_raise(p_check);
  return true;
exception when others then
  raise warning 'look check % could not raise its card: %', p_check.id, sqlerrm;
  return false;
end;
$$;


--
-- Name: mark_finished(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_finished(p_clip_id uuid, p_document_hash text) RETURNS public.editor_projects
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.editor_projects;
  v_order uuid;
  v_deliverable uuid;
  v_again boolean;
begin
  perform public.owned_clip(p_clip_id, v_user);
  select * into v_row from public.editor_projects where clip_id = p_clip_id for update;
  if not found then
    raise exception 'This edit has nothing to finish yet.' using errcode = 'P0002';
  end if;
  if p_document_hash is null or p_document_hash is distinct from public.editor_document_hash(v_row.document) then
    raise exception 'This edit changed. Look at it again before marking it finished.' using errcode = 'P0001';
  end if;
  if v_row.finished_hash is distinct from p_document_hash then
    update public.editor_projects set finished_at = now(), finished_hash = p_document_hash
    where clip_id = p_clip_id
    returning * into v_row;
  end if;
  -- Marking it finished in the editor or Studio is the same decision as approving card 3, in either order: the card
  -- closes, and a video order making this edit is done with the edit as its deliverable.
  perform public.approval_close('editor_project', p_clip_id, 'approved');
  -- Only a built video finishes its order (the order reached its render); before that a waiting card 2 still runs.
  select s.order_id into v_order from public.studio_steps s join public.work_orders o on o.id = s.order_id
  where s.clip_id = p_clip_id and o.kind = 'build_video' and o.status not in ('done', 'failed', 'cancelled')
    and s.next->>'tool' = 'render'
  order by s.created_at desc limit 1;
  if v_order is not null then
    insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
    values (v_user, v_order, 'video', 'clip', p_clip_id, 'decided')
    on conflict (ref_kind, ref_id) do nothing;
    perform public.work_order_move(v_order, 'done', 'Finished “' || coalesce(nullif((select hook from public.clips where id = p_clip_id), ''), 'the video') || '”');
  end if;
  -- The founder's own video (C2): approving its rendered card (or marking it finished again while the card waits) is
  -- the decision; the edit becomes the order's `video` deliverable, which Schedule proposes times for.
  for v_order in
    select id from public.work_orders where user_id = v_user and kind = 'post_video' and status = 'waiting_founder'
      and brief->>'clip_id' = p_clip_id::text and brief->>'finished_hash' = p_document_hash
  loop
    -- A video posted before and edited since has its deliverable already: it now belongs to this order, and Schedule
    -- proposes again where nothing waits or went out.
    insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
    values (v_user, v_order, 'video', 'clip', p_clip_id, 'decided')
    on conflict (ref_kind, ref_id) do update set order_id = excluded.order_id, status = 'decided'
    returning id, (xmax <> 0) into v_deliverable, v_again;
    if v_again then
      perform public.schedule_propose(v_deliverable);
    end if;
    perform public.work_order_move(v_order, 'done', 'Approved “' || coalesce(nullif((select hook from public.clips where id = p_clip_id), ''), 'your video') || '”',
      null, 'The founder approved the video.');
  end loop;
  return v_row;
end;
$$;


--
-- Name: mark_generation_sent(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_generation_sent(p_task_id uuid, p_attempt_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rows int;
begin
  -- Locks the task first, as the cancel path does, so a cancel either lands before (false: the worker
  -- stops without paying) or after (the credits stay spent).
  perform 1 from public.tasks
  where id = p_task_id and kind = 'generate' and status = 'running' and attempt_id is not distinct from p_attempt_id
  for update;
  if not found then return false; end if;
  update public.generations set sent_at = coalesce(sent_at, now())
  where task_id = p_task_id and status = 'running';
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;


--
-- Name: marketing_documents_voice_events(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.marketing_documents_voice_events() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_prev jsonb;
  v_field text;
begin
  if new.kind <> 'brand' or coalesce(current_setting('opencmo.voice_undo', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.created_by = 'user' and new.created_by = 'agent' then
      update public.cmo_voice_events set source = 'cmo' where document_id = new.id and source = 'you';
    end if;
    return new;
  end if;
  begin
    select body into v_prev from public.marketing_documents
    where user_id = new.user_id and kind = 'brand' and version < new.version
    order by version desc limit 1;
    foreach v_field in array array['voice', 'avoid'] loop
      continue when (v_prev->v_field) is not distinct from (new.body->v_field);
      continue when v_prev is null and new.body->v_field is null;
      insert into public.cmo_voice_events (user_id, field, source, before, after, document_id)
      values (new.user_id, v_field, case when new.created_by = 'user' then 'you' else 'setup' end,
        v_prev->v_field, new.body->v_field, new.id);
    end loop;
  exception when others then
    -- The history is a view of the change; never a reason a document is not saved.
    raise warning 'voice event for document % failed: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: mcp_admit(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mcp_admit(p_count integer) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_window_start timestamptz;
  v_count int;
begin
  if p_count is null or p_count < 1 or p_count > 20 then
    raise exception 'Send 1 to 20 messages per request.' using errcode = '22023';
  end if;
  v_window_start := to_timestamp(floor(extract(epoch from now()) / 3600) * 3600);
  -- A free account is refused, but its refusals are counted in a bucket of their own (review follow-up S2): past 60
  -- an hour it is told to wait, so a client looping on the refusal stops costing a lookup per request. The paid
  -- bucket below stays untouched, so an upgrade starts with its full hour.
  if not public.is_paid(v_user) then
    insert into public.rate_limits (user_id, bucket, window_start, count)
    values (v_user, 'mcp_free', v_window_start, 1)
    on conflict (user_id, bucket, window_start)
    do update set count = public.rate_limits.count + 1
    returning count into v_count;
    return case when v_count <= 60 then 'free_plan' else 'rate_limited' end;
  end if;

  insert into public.rate_limits (user_id, bucket, window_start, count)
  values (v_user, 'mcp', v_window_start, p_count)
  on conflict (user_id, bucket, window_start)
  do update set count = public.rate_limits.count + p_count
  returning count into v_count;

  return case when v_count <= 600 then 'ok' else 'rate_limited' end;
end;
$$;


--
-- Name: mcp_confirm_use(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mcp_confirm_use(p_nonce uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_count int;
begin
  if p_nonce is null then
    raise exception 'That confirm code is not valid. Ask for the price again.' using errcode = '22023';
  end if;
  delete from public.mcp_confirms where user_id = v_user and used_at < now() - interval '1 day';
  if (select count(*) from public.mcp_confirms where user_id = v_user and used_at > now() - interval '1 hour') >= 600 then
    raise exception 'Too many confirm codes in the last hour. Try again later.' using errcode = 'P0001';
  end if;
  insert into public.mcp_confirms (user_id, nonce) values (v_user, p_nonce) on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;


--
-- Name: mcp_grant_record(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mcp_grant_record(p_client_id text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if p_client_id is null or char_length(p_client_id) not between 1 and 200 then
    raise exception 'This request is not valid.' using errcode = '22023';
  end if;
  -- The consent route checks this too; here it holds for any caller.
  if not public.is_paid(v_user) then
    raise exception 'Connecting apps to OpenCMO is part of the paid plans.' using errcode = 'P0001';
  end if;
  insert into public.mcp_grants (user_id, client_id) values (v_user, p_client_id)
  on conflict (user_id, client_id) do update set created_at = now(), revoked_at = null;
end;
$$;


--
-- Name: mcp_grant_revoke(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mcp_grant_revoke(p_client_id text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  update public.mcp_grants set revoked_at = now()
  where user_id = v_user and client_id = p_client_id and revoked_at is null;
end;
$$;


--
-- Name: my_autopilot_due(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_autopilot_due() RETURNS TABLE(id uuid, platform text, auto_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
begin
  return query
    select d.id, d.platform, d.auto_at
    from public.autopilot_push_due(now(), now() + interval '2 hours') d
    where d.user_id = v_user
    limit 5;
end;
$$;


--
-- Name: my_email_log(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_email_log(p_limit integer DEFAULT 30) RETURNS TABLE(id uuid, kind text, day date, status text, subject text, summary jsonb, created_at timestamp with time zone, sent_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Pick 1 to 100 emails.' using errcode = '22023';
  end if;
  return query
    select l.id, l.kind, l.day, l.status, l.subject, l.summary, l.created_at, l.sent_at
    from public.email_log l
    where l.user_id = v_user and l.status in ('sent', 'skipped') and l.created_at > now() - interval '14 days'
    order by l.created_at desc
    limit p_limit;
end;
$$;


--
-- Name: my_funnel(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_funnel(p_days integer DEFAULT 7) RETURNS TABLE(source text, found integer, replied integer, answered_back integer, signed_up integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_since timestamptz;
begin
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'Pick 1 to 90 days.' using errcode = '22023';
  end if;
  v_since := now() - make_interval(days => p_days);
  return query
  with o as (
    select x.platform, x.created_at, x.replied_at, x.status_at, x.person_status
    from public.opportunities x where x.user_id = v_user
      and (x.created_at > v_since or x.replied_at > v_since or x.status_at > v_since)
  ), counted as (
    select o.platform,
      count(*) filter (where o.created_at > v_since)::integer f,
      count(*) filter (where o.replied_at > v_since)::integer r,
      count(*) filter (where o.status_at > v_since and o.person_status in ('answered_back', 'talking', 'signed_up', 'customer'))::integer a,
      count(*) filter (where o.status_at > v_since and o.person_status in ('signed_up', 'customer'))::integer s
    from o group by rollup (o.platform)
  )
  select coalesce(c.platform, 'all'), coalesce(c.f, 0), coalesce(c.r, 0), coalesce(c.a, 0), coalesce(c.s, 0)
  from (select * from counted union all
        select null, 0, 0, 0, 0 where not exists (select 1 from counted)) c
  order by c.platform is not null, array_position(array['reddit', 'hn', 'facebook', 'threads'], c.platform);
end;
$$;


--
-- Name: my_library(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_library(p_source text DEFAULT NULL::text) RETURNS TABLE(id uuid, name text, count integer, this_week integer, used_in_posts integer, entries jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if p_source is not null and p_source not in ('reddit', 'hn', 'facebook', 'threads') then
    raise exception 'Pick Reddit, Hacker News, Facebook groups or Threads.' using errcode = '22023';
  end if;
  return query
  with e as (
    select le.* from public.library_entries le
    where le.user_id = v_user and le.theme_id is not null and (p_source is null or le.platform = p_source)
  )
  select t.id, t.name,
    (select count(*)::integer from e where e.theme_id = t.id),
    (select count(*)::integer from e where e.theme_id = t.id and e.created_at > now() - interval '7 days'),
    (select count(*)::integer from public.content_items ci
      where ci.user_id = v_user and jsonb_typeof(ci.body->'sources') = 'array'
        and exists (
          select 1 from jsonb_array_elements(ci.body->'sources') s
          join e on e.theme_id = t.id and e.opportunity_id::text = s->>'opportunityId'
        )),
    (select coalesce(jsonb_agg(x.j order by x.ord), '[]'::jsonb) from (
      select jsonb_build_object(
        'opportunityId', e.opportunity_id, 'platform', e.platform, 'community', e.community,
        'postedAt', e.posted_at, 'summary', e.summary, 'quotes', e.quotes, 'themeId', e.theme_id
      ) j, row_number() over (order by e.posted_at desc nulls last, e.created_at desc) ord
      from e where e.theme_id = t.id
      order by ord limit 3
    ) x)
  from public.library_themes t
  where t.user_id = v_user and exists (select 1 from e where e.theme_id = t.id)
  order by 3 desc, t.name;
end;
$$;


--
-- Name: my_published_items(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_published_items(p_since timestamp with time zone) RETURNS TABLE(item_id uuid, platform text, idea text, final_text text, published_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select * from public.published_items(public.require_user(), p_since) order by published_at desc limit 500
$$;


--
-- Name: my_usage_state(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_usage_state() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_usage record;
  v_paid boolean;
  v_free_scan text;
  v_blocked boolean := false;
  v_reason text;
  v_stopped text[] := '{}';
  v_works text[] := array['read', 'edit', 'copy_drafts'];
begin
  select * into v_usage from public.plan_usage_for(v_user);
  v_paid := public.cmo_paid(v_user);

  if v_usage.plan = 'pro' then
    if v_usage.paused then
      -- `cmo_usage_paused_check` refuses these kinds at 100%; drafts of what the founder already has still run.
      v_blocked := true;
      v_reason := 'allowance_used';
      v_stopped := array['sales_scan', 'research'];
      v_works := v_works || array['post_drafts', 'reply_drafts'];
    else
      v_works := v_works || array['sales_scan', 'research', 'post_drafts', 'reply_drafts'];
    end if;
  elsif not v_paid then
    v_free_scan := case
      when exists (select 1 from public.cmo_runs r
                   where r.user_id = v_user and r.kind = 'sales_scan' and r.status in ('queued', 'running'))
        then 'running'
      when public.cmo_first_run_free(v_user, 'sales_scan') then 'available'
      when not exists (select 1 from public.cmo_runs r
                       where r.user_id = v_user and r.kind = 'sales_scan' and r.status = 'done')
           and not exists (select 1 from public.marketing_documents d
                           where d.user_id = v_user and d.kind = 'product')
        -- Onboarding has not written the product document yet: the free scan is still to come.
        then 'not_ready'
      -- Review of #241: three failed runs also end the free run (`cmo_first_run_free`), but nothing was found, so it
      -- is not "used": the screens lock nothing and the scan's own refusal says what happened.
      when not exists (select 1 from public.cmo_runs r
                       where r.user_id = v_user and r.kind = 'sales_scan' and r.status = 'done')
        then 'failed'
      else 'used'
    end;
    if v_free_scan = 'used' then
      v_blocked := true;
      v_reason := 'free_scan_used';
      v_stopped := array['sales_scan', 'reply_drafts'];
    end if;
    if public.cmo_first_run_free(v_user, 'post_draft') then
      v_works := v_works || array['post_drafts'];
    elsif v_blocked then
      v_stopped := v_stopped || array['post_drafts'];
    end if;
  end if;

  return jsonb_build_object(
    'plan', v_usage.plan,
    'interval', v_usage."interval",
    'used', v_usage.used,
    'allowance', v_usage.allowance,
    'percent', v_usage.percent,
    'resets_at', v_usage.resets_at,
    'blocked', v_blocked,
    'reason', v_reason,
    'stopped', to_jsonb(v_stopped),
    'still_works', to_jsonb(v_works),
    'free_scan', v_free_scan
  );
end;
$$;


--
-- Name: news_taken_by(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.news_taken_by(p_user uuid, p_except uuid DEFAULT NULL::uuid) RETURNS TABLE(keys text[], stories text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with taken as (
    select c.body->'news'->>'topicKey' as k, c.body->'news'->>'storyId' as s from public.content_items c
    where c.user_id = p_user and c.department = 'post' and c.id is distinct from p_except
      and c.status in ('in_review', 'approved', 'published') and jsonb_typeof(c.body->'news') = 'object'
      -- The draft's time; a story stored without one counts from the row's last change.
      and coalesce(public.news_time(c.body->'news'->>'at'), c.updated_at) > now() - interval '3 days'
    union all
    select c.body->>'news_topic', c.body->>'news_story' from public.content_items c
    where c.user_id = p_user and c.department = 'post' and c.id is distinct from p_except
      and c.status in ('planned', 'drafting') and coalesce(c.body->>'news_topic', '') <> ''
      -- A running draft holds on a live lease, or for 15 minutes from its reserve: the lease is renewed per step, and
      -- one long writer call must not let a draft beside it take the same story.
      and exists (select 1 from public.cmo_runs h
                  where h.id::text = c.body->>'news_topic_run' and h.status = 'running'
                    and (h.lease_until is null or h.lease_until > now()
                         or public.news_time(c.body->>'news_topic_at') > now() - interval '15 minutes'))
  )
  select coalesce(array_agg(distinct k) filter (where coalesce(k, '') <> ''), '{}'),
         coalesce(array_agg(distinct s) filter (where coalesce(s, '') <> ''), '{}')
  from taken;
$$;


--
-- Name: news_time(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.news_time(p_text text) RETURNS timestamp with time zone
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
begin
  if p_text is null or p_text !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$' then
    return null;
  end if;
  return p_text::timestamptz;
exception when others then
  return null;
end;
$_$;


--
-- Name: nonneg(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.nonneg(p bigint) RETURNS bigint
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select case when p is null then null else greatest(0, p) end $$;


--
-- Name: normalize_capture_url(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_capture_url(p_url text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
declare
  v_url text := btrim(coalesce(p_url, ''));
  v_parts text[];
  v_scheme text;
  v_authority text;
  v_rest text;
  v_host text;
  v_port text;
  v_ip inet;
begin
  if v_url = '' then
    raise exception 'Give the address of the page to capture.' using errcode = '22023';
  end if;
  if char_length(v_url) > 2048 then
    raise exception 'That address is too long.' using errcode = '22023';
  end if;
  if v_url ~ '[[:space:][:cntrl:]]' then
    raise exception 'That address is not allowed.' using errcode = '22023';
  end if;
  v_parts := regexp_match(v_url, '^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#]*)([^#]*)');
  if v_parts is null or lower(v_parts[1]) not in ('http', 'https') then
    raise exception 'Only http and https pages can be captured.' using errcode = '22023';
  end if;
  v_scheme := lower(v_parts[1]);
  v_authority := lower(v_parts[2]);
  v_rest := coalesce(nullif(v_parts[3], ''), '/');
  if v_rest !~ '^[/?]' then
    v_rest := '/' || v_rest;
  end if;
  -- No credentials in the address, no IPv6 literals (a public page has a name).
  if v_authority = '' or position('@' in v_authority) > 0 or position('[' in v_authority) > 0 then
    raise exception 'That address is not allowed.' using errcode = '22023';
  end if;
  v_host := split_part(v_authority, ':', 1);
  v_port := nullif(substr(v_authority, char_length(v_host) + 2), '');
  if v_port is not null and v_port <> (case when v_scheme = 'http' then '80' else '443' end) then
    raise exception 'That address is not allowed.' using errcode = '22023';
  end if;
  v_host := rtrim(v_host, '.');
  if v_host ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' then
    begin
      v_ip := v_host::inet;
    exception when others then
      raise exception 'That address is not allowed.' using errcode = '22023';
    end;
    if v_ip << '0.0.0.0/8' or v_ip << '10.0.0.0/8' or v_ip << '100.64.0.0/10' or v_ip << '127.0.0.0/8'
       or v_ip << '169.254.0.0/16' or v_ip << '172.16.0.0/12' or v_ip << '192.0.0.0/24'
       or v_ip << '192.0.2.0/24' or v_ip << '192.168.0.0/16' or v_ip << '198.18.0.0/15'
       or v_ip << '198.51.100.0/24' or v_ip << '203.0.113.0/24' or v_ip << '224.0.0.0/3' then
      raise exception 'That address is not allowed.' using errcode = '22023';
    end if;
  -- A name with a dot and a real top-level label: no `localhost`, no single-label intranet names,
  -- no numeric tricks like `0x7f.1` that browsers read as an IP address.
  elsif v_host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
     or v_host ~ '(^|\.)(localhost|local|internal|intranet|lan|home\.arpa|onion|test|invalid|example)$' then
    raise exception 'That address is not allowed.' using errcode = '22023';
  end if;
  return v_scheme || '://' || v_host || v_rest;
end;
$_$;


--
-- Name: notify_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notify_settings (
    user_id uuid NOT NULL,
    email_digest boolean DEFAULT true NOT NULL,
    push boolean DEFAULT true NOT NULL,
    unsubscribe_token uuid DEFAULT gen_random_uuid() NOT NULL,
    unsubscribed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notify_settings_for(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_settings_for(p_user uuid) RETURNS public.notify_settings
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.notify_settings;
begin
  insert into public.notify_settings (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_row from public.notify_settings where user_id = p_user;
  return v_row;
end;
$$;


--
-- Name: notify_settings_save(boolean, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_settings_save(p_email_digest boolean, p_push boolean) RETURNS public.notify_settings
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.notify_settings;
begin
  if p_email_digest is null or p_push is null then
    raise exception 'Choose on or off for email and push.' using errcode = '22023';
  end if;
  insert into public.notify_settings (user_id, email_digest, push, unsubscribed_at, updated_at)
  values (v_user, p_email_digest, p_push, case when not p_email_digest then now() end, now())
  on conflict (user_id) do update
    set email_digest = excluded.email_digest, push = excluded.push,
        unsubscribed_at = case when excluded.email_digest then null else coalesce(notify_settings.unsubscribed_at, now()) end,
        updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: opportunities_person_replied(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.opportunities_person_replied() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.status = 'replied' and old.status is distinct from 'replied' and new.person_status = 'found' then
    new.person_status := 'replied';
    new.replied_at := coalesce(new.replied_at, now());
    new.status_at := now();
  end if;
  return new;
end;
$$;


--
-- Name: opportunity_mark_replied(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.opportunity_mark_replied(p_id uuid, p_url text) RETURNS public.opportunities
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_opp public.opportunities;
  v_url text;
begin
  select * into v_opp from public.opportunities o where o.id = p_id and o.user_id = v_user;
  if not found then
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;
  if v_opp.status = 'dismissed' then
    raise exception 'You dismissed this conversation.' using errcode = 'P0001';
  end if;
  v_url := public.reply_url_clean(v_opp.platform, p_url);
  if not public.reply_url_fits(v_opp.platform, v_opp.url, v_url) then
    raise exception 'Paste the link to your reply in this thread.' using errcode = '22023';
  end if;
  if v_opp.status = 'in_review' then
    perform public.cmo_decide_opportunity(p_id, 'replied');
  end if;
  -- A public reply after a DM: the person is now followed as a public reply too.
  update public.opportunities o set
    reply_url = v_url,
    contacted_via = null,
    replied_at = coalesce(o.replied_at, now()),
    person_status = case when o.person_status = 'found' then 'replied' else o.person_status end,
    status_at = case when o.person_status = 'found' then now() else o.status_at end
  where o.id = p_id
  returning * into v_opp;
  update public.cmo_draft_outcomes d set outcome_url = v_url
  where d.user_id = v_user and d.department = 'sales' and d.item_id = p_id and d.action = 'replied';
  return v_opp;
end;
$$;


--
-- Name: opportunity_mark_sent(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.opportunity_mark_sent(p_id uuid, p_via text) RETURNS public.opportunities
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_opp public.opportunities;
begin
  if p_via is null or p_via not in ('dm', 'email') then
    raise exception 'Say whether you sent a DM or an email.' using errcode = '22023';
  end if;
  select * into v_opp from public.opportunities o where o.id = p_id and o.user_id = v_user;
  if not found then
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;
  if v_opp.status = 'dismissed' then
    raise exception 'You dismissed this conversation.' using errcode = 'P0001';
  end if;
  if v_opp.status = 'in_review' then
    perform public.cmo_decide_opportunity(p_id, 'replied');
  end if;
  update public.opportunities o set
    -- A public reply already linked stays the way the person is followed.
    contacted_via = case when o.reply_url is null then p_via else o.contacted_via end,
    replied_at = coalesce(o.replied_at, now()),
    person_status = case when o.person_status = 'found' then 'replied' else o.person_status end,
    status_at = case when o.person_status = 'found' then now() else o.status_at end
  where o.id = p_id
  returning * into v_opp;
  return v_opp;
end;
$$;


--
-- Name: opportunity_reply_url(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.opportunity_reply_url(p_id uuid, p_url text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (
    select 1 from public.opportunities o where o.id = p_id and o.user_id = public.require_user() and o.status = 'replied'
  ) then
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;
  perform public.opportunity_mark_replied(p_id, p_url);
end;
$$;


--
-- Name: opportunity_set_status(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.opportunity_set_status(p_id uuid, p_status text) RETURNS public.opportunities
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_opp public.opportunities;
begin
  if p_status is null or p_status not in ('found', 'replied', 'answered_back', 'talking', 'signed_up', 'customer', 'not_interested') then
    raise exception 'Unknown status.' using errcode = '22023';
  end if;
  select * into v_opp from public.opportunities o where o.id = p_id and o.user_id = v_user;
  if not found then
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;
  if p_status not in ('found', 'not_interested') and v_opp.status <> 'replied' then
    raise exception 'Mark that you replied first.' using errcode = 'P0001';
  end if;
  update public.opportunities o set person_status = p_status, status_at = now()
  where o.id = p_id and o.person_status is distinct from p_status
  returning * into v_opp;
  if not found then
    select * into v_opp from public.opportunities o where o.id = p_id;
  end if;
  return v_opp;
end;
$$;


--
-- Name: ops_failure_groups(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ops_failure_groups(p_since timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_stuck_after interval := interval '10 minutes';
  v_result jsonb;
begin
  if p_since is null then
    raise exception 'A start time is required.' using errcode = '22023';
  end if;

  with raw as (
    select 'jobs'::text as source, j.kind, j.id, j.user_id, coalesce(j.finished_at, j.created_at) as at, j.error, false as stuck
      from public.jobs j where j.status = 'failed' and coalesce(j.finished_at, j.created_at) >= p_since
    union all
    select 'jobs', j.kind, j.id, j.user_id, j.lease_until, null, true
      from public.jobs j where j.status = 'running' and j.lease_until < now() - v_stuck_after
    union all
    select 'tasks', t.kind, t.id, t.user_id, coalesce(t.finished_at, t.created_at), t.error, false
      from public.tasks t where t.status = 'failed' and coalesce(t.finished_at, t.created_at) >= p_since
        and not (t.kind = 'generate' and exists (select 1 from public.generations g where g.task_id = t.id))
    union all
    select 'tasks', t.kind, t.id, t.user_id, t.lease_until, null, true
      from public.tasks t where t.status = 'running' and t.lease_until < now() - v_stuck_after
    union all
    select 'cmo_runs', r.kind, r.id, r.user_id, coalesce(r.finished_at, r.created_at), r.error, false
      from public.cmo_runs r where r.status = 'failed' and coalesce(r.finished_at, r.created_at) >= p_since
    union all
    select 'cmo_runs', r.kind, r.id, r.user_id, r.lease_until, null, true
      from public.cmo_runs r where r.status = 'running' and r.lease_until < now() - v_stuck_after
    union all
    select 'cmo_runs', r.kind, r.id, r.user_id, coalesce(r.started_at, r.created_at), null, true
      from public.cmo_runs r
      where r.status = 'running' and r.kind = 'onboard' and r.lease_until is null
        and coalesce(r.started_at, r.created_at) < now() - interval '30 minutes'
    union all
    select 'generations', g.kind, g.id, g.user_id, coalesce(g.finished_at, g.created_at), g.error, false
      from public.generations g where g.status = 'failed' and coalesce(g.finished_at, g.created_at) >= p_since
    union all
    select 'studio_steps', s.kind || '/' || s.tool, s.id, s.user_id, greatest(s.created_at, s.decided_at, s.claimed_at), s.error, false
      from public.studio_steps s where s.status = 'failed' and greatest(s.created_at, s.decided_at, s.claimed_at) >= p_since
    union all
    select 'work_orders', w.department || '/' || w.kind, w.id, w.user_id, coalesce(w.finished_at, w.updated_at),
        concat_ws(': ', w.error->>'code', w.error->>'message'), false
      from public.work_orders w where w.status = 'failed' and coalesce(w.finished_at, w.updated_at) >= p_since
        and not exists (select 1 from public.cmo_runs r where r.id = w.run_id and r.status = 'failed')
    union all
    select 'schedule_slots', s.platform, s.id, s.user_id, s.updated_at, s.error->>'message', false
      from public.schedule_slots s where s.status = 'failed' and s.updated_at >= p_since
    union all
    select 'schedule_slots', s.platform, s.id, s.user_id, s.lease_until, null, true
      from public.schedule_slots s where s.status = 'publishing' and s.lease_until < now() - v_stuck_after
    union all
    select 'agent_turns', 'assistant', t.id, a.user_id, coalesce(t.finished_at, t.created_at), t.error, false
      from public.agent_turns t join public.agent_sessions a on a.id = t.session_id
      where t.status = 'failed' and coalesce(t.finished_at, t.created_at) >= p_since
  ),
  owners as (
    select u.id from auth.users u join public.app_owners o on o.email = lower(u.email)
  ),
  f as (
    select r.source, r.kind, r.id, r.user_id, r.at, r.stuck,
      coalesce(nullif(btrim(r.error), ''),
        case when r.stuck then 'Stuck: still running past its lease or time limit.' else 'Failed with no error text.' end) as error
    from raw r
    where r.user_id not in (select id from owners)
  ),
  -- One bug is one row: ids (uuids, and long tokens with two digits or more) and numbers are collapsed, whitespace too.
  -- A number keeps its unit (`<n> ms`, `<n>s`, `<n>p`) and a digit inside a word stays (`mp4`, `h264`). A 4xx or 5xx
  -- code stays only where it reads as an HTTP status (after "status", "HTTP", "code", "error", "returned", "answered",
  -- or before a reason phrase such as "Internal Server Error"), so an expired token (401) and an outage (500) are two
  -- rows while "Retried 450 times" and "Retried 37 times" are one. The code is held as `HTTP_<code>` while the numbers
  -- collapse, then put back. The key is cut after it is normalized, so two long errors that differ only by an id's
  -- length still meet.
  k as (
    select f.source, f.kind, f.id, f.user_id, f.at, f.stuck, left(f.error, 300) as error,
      regexp_replace(left(btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
        regexp_replace(regexp_replace(f.error,
        '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'gi'),
        '(?=[A-Za-z_-]*[0-9][A-Za-z_-]*[0-9])[A-Za-z0-9_-]{16,}', '<id>', 'g'),
        '\m(status|http|code|error|returned|responded|answered)(\s+code)?(\s*[:=]?\s*)([45][0-9][0-9])\M',
          '\1\2\3HTTP_\4', 'gi'),
        '\m([45][0-9][0-9])(\s+(bad|unauthorized|forbidden|not|internal|service|gateway|too|conflict|payment|unprocessable|request|precondition|method|gone))',
          'HTTP_\1\2', 'gi'),
        '\m[0-9]+([.,][0-9]+)*(ms|s|m|h|p|px|k|kb|mb|gb|x)\M', '<n>\2', 'gi'),
        '\m[0-9]+([.,][0-9]+)*\M', '<n>', 'g'),
        '\s+', ' ', 'g')), 300), 'HTTP_([45][0-9][0-9])', '\1', 'g') as key
    from f
  ),
  g as (
    select source, kind, key, count(*) as failures, count(distinct user_id) as accounts,
      min(at) as first_seen, max(at) as last_seen, bool_or(stuck) as stuck
    from k group by source, kind, key
    order by count(distinct user_id) desc, count(*) desc, max(at) desc
    limit 100
  ),
  latest as (
    select k.source, k.kind, k.key,
      jsonb_agg(jsonb_build_object('id', k.id, 'user_id', k.user_id, 'at', k.at, 'error', k.error, 'stuck', k.stuck)
        order by k.at desc) as rows
    from (
      select k.*, row_number() over (partition by k.source, k.kind, k.key order by k.at desc) as rn
      from k join g using (source, kind, key)
    ) k
    where k.rn <= 20
    group by k.source, k.kind, k.key
  )
  ,
  -- Uploads published with a fallback (see the header). One row per job and code; a code repeated in one manifest
  -- counts once.
  w as (
    select distinct j.id, j.user_id, j.finished_at as at, c.code
    from public.jobs j
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(j.media_manifest->'warnings') = 'array' then j.media_manifest->'warnings' else '[]'::jsonb end
      ) as c(code)
    where j.status = 'done' and j.media_manifest ? 'warnings' and j.finished_at >= p_since
      and c.code ~ '^[a-z][a-z0-9_]{0,63}$'
      and j.user_id not in (select id from owners)
  ),
  wg as (
    select w.code, count(*) as jobs, count(distinct w.user_id) as accounts, min(w.at) as first_seen,
      max(w.at) as last_seen,
      (array_agg(w.id::text order by w.at desc))[1:5] as latest
    from w group by w.code
  )
  select jsonb_build_object(
    -- Stuck work is listed whatever the window, so it stays out of "failures in the last N days" and is counted
    -- once, under `stuck`.
    'failures', (select count(*) from k where not stuck),
    'accounts', (select count(distinct user_id) from k where not stuck),
    'stuck', (select count(*) from k where stuck),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
          'source', g.source, 'kind', g.kind, 'key', g.key, 'failures', g.failures, 'accounts', g.accounts,
          'first_seen', g.first_seen, 'last_seen', g.last_seen, 'stuck', g.stuck, 'latest', l.rows)
        order by g.accounts desc, g.failures desc, g.last_seen desc)
      from g join latest l using (source, kind, key)
    ), '[]'::jsonb),
    'warnings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'code', wg.code, 'jobs', wg.jobs, 'accounts', wg.accounts, 'first_seen', wg.first_seen,
          'last_seen', wg.last_seen, 'latest', to_jsonb(wg.latest))
        order by wg.accounts desc, wg.jobs desc, wg.last_seen desc)
      from wg
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$_$;


--
-- Name: ops_failures_report(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ops_failures_report(p_days integer DEFAULT 7) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_since timestamptz;
begin
  if not exists (select 1 from public.app_owners where email = v_email) then
    raise exception 'Not available.' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 90 then
    raise exception 'Pick 1 to 90 days.' using errcode = '22023';
  end if;
  v_since := now() - make_interval(days => p_days);
  return jsonb_build_object('since', v_since, 'days', p_days) || public.ops_failure_groups(v_since);
end;
$$;


--
-- Name: ops_is_owner(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ops_is_owner() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.app_owners where email = lower(coalesce(auth.jwt()->>'email', '')));
$$;


--
-- Name: orphan_keep_paths(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.orphan_keep_paths(p_bucket text) RETURNS TABLE(path text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select r.object_name
    from public.upload_reservations r
   where r.bucket = p_bucket and r.expires_at > now() - interval '1 day'
  union
  select s.path from public.live_source_paths() s where p_bucket = 'sources'
  union
  select substring(m.storage_path from 7)
    from public.media_assets m
   where p_bucket = 'media' and m.storage_path like 'media/%';
$$;


--
-- Name: orphan_safe_paths(text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.orphan_safe_paths(p_bucket text, p_paths text[]) RETURNS TABLE(path text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
begin
  if p_bucket not in ('sources', 'media') or p_bucket is null
     or p_paths is null or cardinality(p_paths) > 100 then
    raise exception 'Invalid orphan candidates.' using errcode = '22023';
  end if;
  return query
    select distinct candidate.path from unnest(p_paths) candidate(path)
    where candidate.path is not null
      and not exists (select 1 from public.orphan_keep_paths(p_bucket) k where k.path = candidate.path)
      -- Cả job đã hết hạn nhưng đang đợi task cũng cần nguồn; manifest xử lý sau.
      and not exists (select 1 from public.jobs j
        where p_bucket = 'sources' and j.source_url = 'storage://' || candidate.path)
      -- Giữ bảo thủ khi manifest nhắc cùng object ở bucket khác; không bao giờ
      -- coi đường dẫn có tham chiếu là orphan chỉ vì field bucket còn thiếu.
      and not exists (select 1 from public.jobs j where jsonb_path_exists(
        j.media_manifest, '$.**.object ? (@ == $path)', jsonb_build_object('path',candidate.path)))
      and not exists (select 1 from public.tasks t where jsonb_path_exists(
        t.output, '$.**.object ? (@ == $path)', jsonb_build_object('path',candidate.path)));
end;
$_$;


--
-- Name: orphan_scan_page(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.orphan_scan_page(p_bucket text, p_limit integer DEFAULT 100) RETURNS TABLE(path text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare v_after text; v_paths text[];
begin
  if p_bucket is null or p_bucket not in ('sources','media') or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid orphan scan.' using errcode = '22023';
  end if;
  insert into public.orphan_scan_cursors(bucket) values(p_bucket) on conflict do nothing;
  select c.after_path into v_after from public.orphan_scan_cursors c where c.bucket = p_bucket for update;
  select array_agg(candidate.name order by candidate.name) into v_paths from (
    select o.name from storage.objects o
    where o.bucket_id = p_bucket and o.name > v_after
      -- Khớp hợp đồng reserve_upload: nguồn <uid>/<file>, B-roll
      -- <uid>/<project>/<file>. Artifact lồng sâu vẫn do manifest xử lý.
      and ((p_bucket = 'sources' and o.name ~ '^[^/]+/[^/]+$')
        or (p_bucket = 'media' and o.name ~ '^[^/]+/[^/]+/[^/]+$'))
      and o.created_at < now() - interval '6 hours'
    order by o.name limit p_limit
  ) candidate;
  update public.orphan_scan_cursors set after_path = coalesce(v_paths[cardinality(v_paths)], '')
    where bucket = p_bucket;
  return query select unnest(v_paths);
end;
$_$;


--
-- Name: clips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.clips (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    idx integer NOT NULL,
    hook text,
    start_seconds numeric NOT NULL,
    end_seconds numeric NOT NULL,
    score numeric,
    reason text,
    storage_path text,
    preview_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_start numeric,
    source_end numeric,
    kind text DEFAULT 'full'::text NOT NULL,
    settings jsonb,
    settings_hash text,
    parent_clip_id uuid,
    CONSTRAINT clips_kind_check CHECK ((kind = ANY (ARRAY['full'::text, 'blank'::text, 'short'::text, 'slideshow'::text]))),
    CONSTRAINT clips_parent_short_check CHECK (((parent_clip_id IS NULL) OR (kind = 'short'::text))),
    CONSTRAINT clips_settings_hash_check CHECK ((((settings IS NULL) AND (settings_hash IS NULL)) OR ((jsonb_typeof(settings) = 'object'::text) AND COALESCE((settings_hash ~ '^[0-9a-f]{64}$'::text), false)))),
    CONSTRAINT clips_settings_size_check CHECK (((settings IS NULL) OR (pg_column_size(settings) < 65536))),
    CONSTRAINT clips_source_range_check CHECK ((source_end > source_start))
);


--
-- Name: owned_clip(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owned_clip(p_clip_id uuid, p_user uuid) RETURNS public.clips
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_clip public.clips;
begin
  select c.* into v_clip
  from public.clips c
  join public.jobs j on j.id = c.job_id
  where c.id = p_clip_id and j.user_id = p_user and j.purging_at is null;

  if not found then
    raise exception 'Clip not found.' using errcode = 'P0002';
  end if;
  return v_clip;
end;
$$;


--
-- Name: paywall_on_send(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.paywall_on_send() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old text := case when tg_op = 'UPDATE' then old.status end;
  v_sends boolean;
begin
  if auth.uid() is null or (tg_op = 'UPDATE' and new.status is not distinct from old.status) then
    return new;
  end if;
  if tg_table_name = 'content_items' then
    v_sends := new.department = 'post' and new.status in ('approved', 'published')
      and (v_old is null or v_old not in ('approved', 'published'));
  else
    v_sends := new.status in ('waiting', 'due', 'reminded', 'publishing', 'published')
      and (v_old is null or v_old = 'proposed' or (v_old = 'failed' and new.status <> 'published'));
  end if;
  if v_sends and not public.cmo_paid(new.user_id) then
    perform public.cmo_plan_required();
  end if;
  return new;
end;
$$;


--
-- Name: plan_card_decide(public.approvals, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plan_card_decide(p_row public.approvals, p_action text, p_payload jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_drop jsonb := coalesce(p_payload->'drop', '[]'::jsonb);
  v_id text;
  v_dropped integer := 0;
begin
  if p_action not in ('approve', 'skip') then
    raise exception 'Choose approve or skip.' using errcode = '22023';
  end if;
  if p_action = 'skip' then
    perform public.approval_close('work_order', p_row.ref_id, 'skipped');
    return;
  end if;
  if jsonb_typeof(v_drop) <> 'array' or jsonb_array_length(v_drop) > 30 then
    raise exception 'Say which items to drop.' using errcode = '22023';
  end if;
  for v_id in select jsonb_array_elements_text(v_drop) loop
    if not (p_row.snapshot->'items' @> jsonb_build_array(jsonb_build_object('item_id', v_id))) then
      raise exception 'That item is not on this card.' using errcode = '22023';
    end if;
    delete from public.content_items where id = v_id::uuid and user_id = p_row.user_id and status = 'planned';
    if found then
      v_dropped := v_dropped + 1;
    end if;
  end loop;
  if v_dropped > 0 then
    -- The plan's own cleanup cancels the dropped items' orders and their queued runs; no new card from it.
    perform set_config('opencmo.plan_resync', '1', true);
    perform public.work_orders_plan_week(p_row.user_id, gen_random_uuid());
    perform set_config('opencmo.plan_resync', '', true);
  end if;
  perform public.approval_close('work_order', p_row.ref_id, case when v_dropped > 0 then 'edited' else 'approved' end);
end;
$$;


--
-- Name: plan_quota(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plan_quota(p_plan text) RETURNS TABLE(previews_per_day integer, exports_per_day integer)
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select
    case coalesce(p_plan, 'free')
      when 'creator' then 300
      when 'starter' then 100
      else 20
    end,
    case coalesce(p_plan, 'free')
      when 'creator' then 100
      when 'starter' then 30
      else 5
    end;
$$;


--
-- Name: plan_snapshot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plan_snapshot(p_root uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when count(c.id) = 0 then null else jsonb_build_object(
    'kind', 'plan',
    'week', r.week,
    'title', r.title,
    'goal', g.goal,
    'items', jsonb_agg(jsonb_build_object('item_id', c.id, 'department', c.department, 'platform', c.platform,
      'day', c.day, 'idea', c.idea, 'reason', c.reason) order by c.day, c.created_at, c.id)) end
  from public.work_orders r
  left join public.cmo_goals g on g.user_id = r.user_id and g.week = r.week and g.status = 'approved'
  left join public.content_items c on c.user_id = r.user_id and c.clip_id is null
    and c.day between r.week and r.week + 6 and c.status <> 'skipped'
  where r.id = p_root and r.parent_id is null
  group by r.id, r.week, r.title, g.goal
$$;


--
-- Name: plan_usage(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plan_usage() RETURNS TABLE(plan text, "interval" text, used integer, allowance integer, percent integer, resets_at timestamp with time zone, paused boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select * from public.plan_usage_for(public.require_user());
$$;


--
-- Name: plan_usage_for(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plan_usage_for(p_user uuid) RETURNS TABLE(plan text, "interval" text, used integer, allowance integer, percent integer, resets_at timestamp with time zone, paused boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_plan text;
  v_sub public.creem_subscriptions;
  v_allowance integer;
  v_start timestamptz;
  v_reset timestamptz;
  v_months integer;
  v_used integer;
begin
  select p.plan into v_plan from public.profiles p where p.id = p_user;
  if v_plan is null or v_plan not in ('starter', 'creator') then
    -- A free account's runs are its free ones (they cost 0): nothing to measure, nothing to pause.
    return query select 'free'::text, null::text, 0, 0, 0, null::timestamptz, false;
    return;
  end if;

  -- The subscription `recompute_plan` would pick: the best plan still in force.
  select s.* into v_sub from public.creem_subscriptions s
  where s.user_id = p_user and s.status in ('active', 'trialing', 'scheduled_cancel', 'past_due')
  order by case s.plan when 'creator' then 2 else 1 end desc, s.status_priority, s.provider_event_at desc
  limit 1;

  if v_sub.subscription_id is not null then
    select c.credits into v_allowance from public.billing_catalog c where c.creem_product_id = v_sub.product_id;
  end if;
  if v_allowance is null then
    -- No subscription row (a plan set by hand) or a product no longer listed: the plan's monthly row on sale.
    select c.credits into v_allowance from public.billing_catalog c
    where c.kind = 'plan' and c.plan_id = v_plan and c.on_sale
    order by (c."interval" = 'month') desc, c.sort limit 1;
  end if;

  if v_sub."interval" = 'year' and v_sub.grant_anchor is not null then
    -- Whole months since the year was paid: the current month of the year starts there.
    v_months := (extract(year from age(now(), v_sub.grant_anchor)) * 12 + extract(month from age(now(), v_sub.grant_anchor)))::integer;
    v_start := v_sub.grant_anchor + make_interval(months => greatest(v_months, 0));
    v_reset := v_start + interval '1 month';
  elsif v_sub."interval" = 'year' and v_sub.current_period_end is not null and v_sub.current_period_end > now() then
    -- A year not anchored yet: step back from its end, a month at a time, to the month running now.
    v_reset := v_sub.current_period_end;
    while v_reset - interval '1 month' > now() loop
      v_reset := v_reset - interval '1 month';
    end loop;
    v_start := v_reset - interval '1 month';
  elsif v_sub.current_period_end is not null and v_sub.current_period_end > now() then
    v_reset := v_sub.current_period_end;
    v_start := v_reset - interval '1 month';
  else
    v_start := date_trunc('month', now());
    v_reset := v_start + interval '1 month';
  end if;

  -- A credit pack paid this period raises this period's allowance (owner, 2026-11-19): buying one lifts the pause.
  -- Its credits net of any refund or dispute; a pack bought last month does not carry over.
  v_allowance := coalesce(v_allowance, 0) + coalesce((
    select sum(greatest(t.granted_credits - t.clawed_credits, 0))::integer
    from public.creem_transactions t
    join public.billing_catalog c on c.creem_product_id = t.product_id and c.kind = 'pack'
    where t.user_id = p_user and t.paid_at >= v_start), 0);

  -- Debits of work only (`ref_kind` set); grants, packs and claw-backs carry no ref and are not usage.
  select greatest(coalesce(-sum(l.delta), 0), 0)::integer into v_used
  from public.credit_ledger l
  where l.user_id = p_user and l.ref_kind is not null and l.created_at >= v_start;

  v_allowance := coalesce(v_allowance, 0);
  return query select
    'pro'::text,
    coalesce(v_sub."interval", 'month'),
    v_used,
    v_allowance,
    case when v_allowance > 0 then least(100, (v_used * 100) / v_allowance) else 0 end,
    v_reset,
    v_allowance > 0 and v_used >= v_allowance;
end;
$$;


--
-- Name: plan_usage_limits(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plan_usage_limits(p_plan text) RETURNS TABLE(preview_daily integer, export_daily integer, stored_bytes bigint, stored_objects integer)
    LANGUAGE sql IMMUTABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case coalesce(p_plan, 'free')
    when 'creator' then 300 when 'starter' then 100 else 20 end,
  case coalesce(p_plan, 'free')
    when 'creator' then 100 when 'starter' then 30 else 5 end,
  case coalesce(p_plan, 'free')
    when 'creator' then 26843545600::bigint when 'starter' then 10737418240::bigint else 2147483648::bigint end,
  case coalesce(p_plan, 'free')
    when 'creator' then 2500 when 'starter' then 1000 else 200 end;
$$;


--
-- Name: platform_profile(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_profile(p_id text) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_id
    when 'x' then '{"kind": "post", "limit": 4000, "title": null, "hashtags": 0, "label": "X"}'::jsonb
    when 'threads' then '{"kind": "post", "limit": 500, "title": null, "hashtags": 0, "label": "Threads"}'::jsonb
    when 'linkedin' then '{"kind": "post", "limit": 3000, "title": null, "hashtags": 0, "label": "LinkedIn"}'::jsonb
    when 'facebook' then '{"kind": "post", "limit": 4000, "title": null, "hashtags": 0, "label": "Facebook"}'::jsonb
    when 'core' then '{"kind": "core", "limit": 3000, "title": null, "hashtags": 0, "label": "Post"}'::jsonb
    when 'youtube' then '{"kind": "youtube", "limit": 5000, "title": 100, "hashtags": 3, "label": "YouTube title and description"}'::jsonb
  end
$$;


--
-- Name: platform_profile_id(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_profile_id(p_label text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case lower(trim(coalesce(p_label, '')))
    when 'x' then 'x'
    when 'twitter' then 'x'
    when 'threads' then 'threads'
    when 'linkedin' then 'linkedin'
    when 'facebook' then 'facebook'
    when 'youtube' then 'youtube'
    when 'shorts' then 'youtube'
    when 'youtube shorts' then 'youtube'
    else null end
$$;


--
-- Name: post_autopilot_at(uuid, text, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_autopilot_at(p_user uuid, p_ref_kind text, p_ref_id uuid, p_snapshot jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_p jsonb := p_snapshot->'proposed';
  v_profile public.profiles;
  v_item public.content_items;
  v_at timestamptz;
  v_auto timestamptz;
begin
  if p_snapshot->>'kind' is distinct from 'post' or p_ref_kind <> 'content_item' or p_snapshot ? 'thread'
     or v_p is null or v_p->>'mode' is distinct from 'publish' then
    return null;
  end if;
  select * into v_profile from public.profiles where id = p_user;
  if not found or v_profile.cmo_paused_at is not null or v_profile.autopilot_paused
     or v_profile.plan not in ('starter', 'creator')
     or not (v_p->>'platform' = any (v_profile.autopilot_platforms)) then
    return null;
  end if;
  select * into v_item from public.content_items where id = p_ref_id and user_id = p_user and department = 'post';
  -- A brief the founder wrote in the chat is theirs to read before it goes out. So is a post that opens from X News
  -- (Part B7): the story's summary is written by a model and can be wrong.
  if not found or v_item.status <> 'in_review' or v_item.body->>'source' = 'cmo_chat'
     or (jsonb_typeof(v_item.body->'news') = 'object' and coalesce(v_item.body->'news'->>'name', '') <> '') then
    return null;
  end if;
  if not exists (select 1 from public.social_accounts a
                 where a.user_id = p_user and a.platform = v_p->>'platform' and a.status = 'connected'
                   and a.id::text = v_p->>'account_id') then
    return null;
  end if;
  begin
    v_at := (v_p->>'at')::timestamptz;
  exception when others then
    return null;
  end;
  -- Approved a quarter of an hour before its time at the latest, so the slot is waiting when the sweep looks.
  v_auto := least(now() + make_interval(hours => v_profile.autopilot_hours), v_at - interval '15 minutes');
  if v_auto < now() + public.autopilot_min_window() then
    return null;
  end if;
  return v_auto;
end;
$$;


--
-- Name: post_autopilot_still_on(public.approvals); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_autopilot_still_on(p_card public.approvals) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p_card.kind = 'post' and p_card.ref_kind = 'content_item' and not (p_card.snapshot ? 'thread')
    and p_card.snapshot->'proposed'->>'mode' = 'publish'
    and exists (select 1 from public.profiles p
                where p.id = p_card.user_id and p.cmo_paused_at is null and not p.autopilot_paused
                  and p.plan in ('starter', 'creator')
                  and p_card.snapshot->'proposed'->>'platform' = any (p.autopilot_platforms))
    and exists (select 1 from public.content_items c
                where c.id = p_card.ref_id and c.user_id = p_card.user_id and c.status = 'in_review'
                  and c.body->>'source' is distinct from 'cmo_chat'
                  -- The same test as the card's: a story with a headline (`approval_snapshot_base`).
                  and not (jsonb_typeof(c.body->'news') = 'object' and coalesce(c.body->'news'->>'name', '') <> ''))
    and exists (select 1 from public.social_accounts a
                where a.user_id = p_card.user_id and a.status = 'connected'
                  and a.platform = p_card.snapshot->'proposed'->>'platform'
                  and a.id::text = p_card.snapshot->'proposed'->>'account_id');
$$;


--
-- Name: post_change_proposal(public.approvals, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_change_proposal(p_card public.approvals, p_action text, p_payload jsonb) RETURNS public.approvals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_item public.content_items;
  v_rules jsonb := public.schedule_rules();
  v_p jsonb;
  v_at timestamptz;
  v_account public.social_accounts;
  v_row public.approvals;
begin
  select * into v_item from public.content_items
  where id = p_card.ref_id and user_id = p_card.user_id and department = 'post' for update;
  if not found or v_item.status <> 'in_review' then
    raise exception 'This post was already decided.' using errcode = 'P0001';
  end if;
  if public.post_proposal_snapshot(v_item.body) is null then
    raise exception 'This post gets its time after you approve it.' using errcode = 'P0001';
  end if;
  v_p := v_item.body->'proposed';
  if p_action = 'change_time' then
    begin
      v_at := (p_payload->>'publish_at')::timestamptz;
    exception when others then
      v_at := null;
    end;
    if v_at is null or p_payload->>'publish_at' !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
      raise exception 'Pick a time, with its time zone.' using errcode = '22023';
    end if;
    if v_at < now() + interval '5 minutes' or v_at > now() + interval '60 days' then
      raise exception 'Pick a time between five minutes and 60 days from now.' using errcode = '22023';
    end if;
    if public.schedule_day_count(v_item.user_id, v_p->>'platform', v_at, null)
       >= (v_rules->'platforms'->(v_p->>'platform')->>'dailyCap')::integer then
      raise exception 'That day already has % posts on %.', (v_rules->'platforms'->(v_p->>'platform')->>'dailyCap'),
        public.schedule_platform_label(v_p->>'platform') using errcode = 'P0001';
    end if;
    -- Picked by the founder: kept even next to another post, as a schedule card's moved time is (`picked`).
    v_p := v_p || jsonb_build_object('at', to_char(date_trunc('second', v_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'picked', 'founder');
  else
    if p_payload->>'account_id' is null then
      v_p := v_p || '{"account_id": null, "handle": null, "mode": "intent"}'::jsonb;
    else
      select * into v_account from public.social_accounts
      where id::text = p_payload->>'account_id' and user_id = v_item.user_id and platform = v_p->>'platform' and status = 'connected';
      if not found then
        raise exception 'Choose one of your connected % accounts.', public.schedule_platform_label(v_p->>'platform')
          using errcode = '22023';
      end if;
      v_p := v_p || jsonb_build_object('account_id', v_account.id, 'handle', left(v_account.handle, 100), 'mode', 'publish');
    end if;
  end if;
  -- `approvals_sync` raises the card again for the changed body; the old one is superseded.
  update public.content_items set body = jsonb_set(body, '{proposed}', v_p), updated_at = now() where id = v_item.id;
  select * into v_row from public.approvals
  where ref_kind = 'content_item' and ref_id = v_item.id and status in ('waiting', 'held')
  order by created_at desc limit 1;
  return v_row;
end;
$_$;


--
-- Name: post_core_hash(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_core_hash(p_text text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select md5(coalesce(p_text, '')) $$;


--
-- Name: post_is_threads_chain(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_is_threads_chain(p_item uuid, p_snapshot jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select char_length(btrim(coalesce(p_snapshot->>'text', ''), E' \t\n\r')) > 500
    and (p_snapshot->'proposed'->>'platform' = 'threads'
      or public.platform_profile_id(p_snapshot->>'platform') = 'threads'
      or exists (select 1 from public.content_items c
                 where c.id = p_item and jsonb_typeof(c.body->'targets') = 'array' and c.body->'targets' ? 'threads'));
$$;


--
-- Name: post_photos_save(uuid, text[], text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_photos_save(p_item uuid, p_photos text[], p_previous text[] DEFAULT NULL::text[]) RETURNS public.content_items
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_photos text[] := coalesce(p_photos, '{}');
  v_slot public.schedule_slots;
begin
  select * into v_row from public.content_items where id = p_item and user_id = v_user and department = 'post' for update;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_row.status not in ('in_review', 'approved') then
    raise exception '%', case when v_row.status = 'published' then 'This post is already posted; its photos cannot change.'
      else 'Add photos once the post is written.' end using errcode = 'P0001';
  end if;
  if p_previous is not null and p_previous is distinct from v_row.photos then
    raise exception 'The photos of this post changed elsewhere. Reload the card and try again.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
             where d.ref_kind = 'content_item' and d.ref_id = p_item and s.status in ('due', 'reminded', 'publishing')) then
    raise exception 'This post is being posted right now; its photos cannot change.' using errcode = 'P0001';
  end if;
  if cardinality(v_photos) > 4 then
    raise exception 'A post takes up to 4 photos.' using errcode = '22023';
  end if;
  if (select count(distinct p) from unnest(v_photos) p) <> cardinality(v_photos) then
    raise exception 'The same photo is in the post twice.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_photos) p
             where p not like v_user::text || '/' || p_item::text || '/%'
                or not exists (select 1 from storage.objects o where o.bucket_id = 'photos' and o.name = p))
     or exists (select 1 from public.storage_deletions where bucket = 'photos' and path = any (v_photos)) then
    raise exception 'A photo is missing. Upload it again.' using errcode = '22023';
  end if;
  if v_photos = v_row.photos then
    return v_row;
  end if;
  insert into public.storage_deletions (bucket, path, user_id)
  select 'photos', p, v_user from unnest(v_row.photos) p where p <> all (v_photos)
  on conflict (bucket, path) do nothing;
  update public.content_items set photos = v_photos, updated_at = now() where id = p_item returning * into v_row;
  if v_row.status = 'approved' then
    perform public.schedule_image_changed(p_item);
    -- A failed slot waiting on its Retry card posts the new photos only after the founder sees them.
    for v_slot in
      select s.* from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
      where d.ref_kind = 'content_item' and d.ref_id = p_item and s.status = 'failed'
        and exists (select 1 from public.approvals a where a.ref_kind = 'schedule_slot' and a.ref_id = s.id and a.status = 'waiting')
    loop
      perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
    end loop;
  end if;
  return v_row;
end;
$$;


--
-- Name: post_photos_sweep(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_photos_sweep(p_days integer DEFAULT 7) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
declare
  v_n integer;
begin
  if p_days is null or p_days < 1 or p_days > 365 then
    raise exception 'p_days must be between 1 and 365.' using errcode = '22023';
  end if;
  insert into public.storage_deletions (bucket, path, user_id)
  select 'photos', o.name, f.id
  from storage.objects o
  join public.profiles f on f.id::text = (storage.foldername(o.name))[1]
  where o.bucket_id = 'photos' and o.created_at < now() - make_interval(days => p_days)
    and not exists (select 1 from public.content_items c
                    where c.id::text = (storage.foldername(o.name))[2] and c.status not in ('skipped', 'failed')
                      and o.name = any (c.photos))
    -- The photos of a deleted photo post stay with its row in `legacy_photo_posts`, for support.
    and not exists (select 1 from public.legacy_photo_posts l where o.name = any (l.photos))
    and not exists (select 1 from public.storage_deletions d where d.bucket = 'photos' and d.path = o.name)
  limit 1000
  on conflict (bucket, path) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;


--
-- Name: post_proposal(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_proposal(p_user uuid, p_platform_label text, p_item uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_platform text := public.platform_profile_id(p_platform_label);
  v_at timestamptz;
  v_account public.social_accounts;
begin
  -- The same platforms `schedule_propose` gives a slot to.
  if v_platform is null or v_platform not in ('x', 'threads', 'linkedin', 'facebook') then
    return null;
  end if;
  v_at := public.schedule_pick_time(p_user, v_platform, null, p_item);
  if v_at is null then
    return null;
  end if;
  select * into v_account from public.social_accounts
  where user_id = p_user and platform = v_platform and status = 'connected'
  order by connected_at, id limit 1;
  return jsonb_build_object('platform', v_platform,
    'at', to_char(v_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'account_id', v_account.id, 'handle', left(v_account.handle, 100),
    'mode', case when v_account.id is null then 'intent' else 'publish' end);
end;
$$;


--
-- Name: post_proposal_snapshot(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_proposal_snapshot(p_body jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $$
declare
  v_p jsonb := p_body->'proposed';
  v_publish boolean := v_p->>'mode' = 'publish';
begin
  if public.post_proposed_at(p_body) is null or v_p->>'platform' not in ('x', 'threads', 'linkedin', 'facebook')
     or v_p->>'mode' not in ('publish', 'intent') then
    return null;
  end if;
  return jsonb_build_object('platform', v_p->>'platform', 'at', v_p->>'at',
    'account_id', case when v_publish then v_p->>'account_id' end, 'mode', v_p->>'mode',
    'handle', case when v_publish then left(v_p->>'handle', 100) end);
end;
$$;


--
-- Name: post_proposed_at(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_proposed_at(p_body jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
begin
  if jsonb_typeof(p_body->'proposed') is distinct from 'object'
     or coalesce(p_body->'proposed'->>'at', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$' then
    return null;
  end if;
  return (p_body->'proposed'->>'at')::timestamptz;
end;
$_$;


--
-- Name: post_refresh_proposals(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_refresh_proposals(p_limit integer DEFAULT 500) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_lead interval := make_interval(mins => (public.schedule_rules()->>'leadMinutes')::integer);
  v_row record;
  v_new jsonb;
  v_n integer := 0;
begin
  for v_row in
    select c.id, c.user_id, c.platform from public.content_items c
    where c.department = 'post' and c.status = 'in_review'
      and public.post_proposed_at(c.body) < now() + v_lead
    order by public.post_proposed_at(c.body), c.id
    limit greatest(1, least(coalesce(p_limit, 500), 2000))
    for update of c skip locked
  loop
    begin
      v_new := public.post_proposal(v_row.user_id, v_row.platform, v_row.id);
    exception when others then
      -- A time is a convenience on the card: one founder's failure never stops the others' refresh.
      raise warning 'post proposal refresh for content item % failed: %', v_row.id, sqlerrm;
      v_new := null;
    end;
    -- A null proposal is stripped by the trigger, which then leaves the card without a time.
    update public.content_items set body = jsonb_set(body, '{proposed}', coalesce(v_new, 'null'::jsonb)), updated_at = now()
    where id = v_row.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;


--
-- Name: post_schedules(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_schedules(p_status text, p_deliverable uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p_status = 'approved' or (p_status = 'published' and exists (select 1 from public.schedule_slots s
    where s.deliverable_id = p_deliverable and s.status = 'published'))
$$;


--
-- Name: post_set_quote_card(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_set_quote_card(p_item uuid, p_entry uuid, p_quote text, p_object text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.content_items;
  v_entry public.library_entries;
  v_card jsonb;
begin
  select * into v_row from public.content_items where id = p_item and user_id = v_user and department = 'post' for update;
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if p_entry is null then
    if v_row.body ? 'quote_card' then
      update public.content_items set body = body - 'quote_card', updated_at = now() where id = p_item;
    end if;
    return null;
  end if;
  if v_row.status not in ('in_review', 'approved') then
    raise exception '%', case when v_row.status = 'published' then 'This post is already posted; its images cannot change.'
      else 'Make a quote card once the post is written.' end using errcode = 'P0001';
  end if;
  select * into v_entry from public.library_entries where opportunity_id = p_entry and user_id = v_user;
  if not found then
    raise exception 'This conversation is not in your Library.' using errcode = 'P0002';
  end if;
  if p_quote is null or char_length(p_quote) not between 1 and 280
     or not exists (select 1 from jsonb_array_elements(v_entry.quotes) q where q->>'text' = p_quote) then
    raise exception 'Pick one of the quotes kept from this conversation.' using errcode = '22023';
  end if;
  if p_object is null or not (p_object = any (v_row.photos)) then
    raise exception 'The quote card image is missing. Make it again.' using errcode = '22023';
  end if;
  v_card := jsonb_build_object('entryId', p_entry, 'quote', p_quote, 'community', v_entry.community,
    'platform', v_entry.platform, 'object', p_object);
  update public.content_items set body = body || jsonb_build_object('quote_card', v_card), updated_at = now()
  where id = p_item;
  return v_card;
end;
$$;


--
-- Name: post_sources_clean(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_sources_clean(p_user uuid, p_sources jsonb) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $_$
  select nullif(coalesce(jsonb_agg(jsonb_build_object(
      'opportunityId', s->>'opportunityId', 'summary', btrim(s->>'summary'),
      'platform', s->>'platform', 'community', coalesce(s->>'community', '')) order by n), '[]'::jsonb), '[]'::jsonb)
  from (
    select s, n from jsonb_array_elements(case when jsonb_typeof(p_sources) = 'array' then p_sources else '[]'::jsonb end)
      with ordinality as x(s, n)
    where jsonb_typeof(s) = 'object'
      and coalesce(s->>'opportunityId', '') ~ '^[0-9a-fA-F-]{36}$'
      and char_length(btrim(coalesce(s->>'summary', ''))) between 1 and 200
      and s->>'platform' in ('reddit', 'hn', 'facebook', 'threads')
      and char_length(coalesce(s->>'community', '')) <= 120
      and exists (select 1 from public.opportunities o where o.id = (s->>'opportunityId')::uuid and o.user_id = p_user)
    order by n
    limit 5
  ) y;
$_$;


--
-- Name: post_targets(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_targets(p_item uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case
    when jsonb_typeof(c.body->'targets') = 'array' and jsonb_array_length(c.body->'targets') > 0
      then array(select t from jsonb_array_elements_text(c.body->'targets') with ordinality as u(t, o) order by o)
    else array_remove(array[public.platform_profile_id(c.platform)], null)
  end
  from public.content_items c where c.id = p_item
$$;


--
-- Name: post_variant_platforms(public.content_items); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_variant_platforms(p_item public.content_items) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select case when jsonb_typeof(p_item.body->'targets') = 'array' and jsonb_array_length(p_item.body->'targets') > 0
    then array(select jsonb_array_elements_text(p_item.body->'targets'))
    else array[public.platform_profile_id(p_item.platform)] end;
$$;


--
-- Name: post_variant_text(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_variant_text(p_item uuid, p_platform text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select v.text from public.post_variants v join public.content_items c on c.id = v.item_id
  where v.item_id = p_item and v.platform = p_platform and c.user_id = v.user_id
    and v.source_hash = public.post_core_hash(c.body->>'text') and public.thread_valid(c.body) is not true;
$$;


--
-- Name: work_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    root_id uuid,
    parent_id uuid,
    week date NOT NULL,
    depends_on uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    department text NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    brief jsonb DEFAULT '{}'::jsonb NOT NULL,
    budget_credits integer DEFAULT 0 NOT NULL,
    spent_credits integer DEFAULT 0 NOT NULL,
    due_at timestamp with time zone,
    status text DEFAULT 'queued'::text NOT NULL,
    error jsonb,
    done_reason text,
    run_id uuid,
    item_id uuid,
    created_by text DEFAULT 'loop'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT work_orders_brief_check CHECK (((jsonb_typeof(brief) = 'object'::text) AND (octet_length((brief)::text) <= 8192))),
    CONSTRAINT work_orders_budget_credits_check CHECK ((budget_credits >= 0)),
    CONSTRAINT work_orders_check CHECK (((parent_id IS NULL) = ((root_id IS NULL) OR (root_id = id)))),
    CONSTRAINT work_orders_created_by_check CHECK ((created_by = ANY (ARRAY['loop'::text, 'chat'::text, 'event'::text, 'mcp'::text, 'founder'::text]))),
    CONSTRAINT work_orders_department_check CHECK ((department = ANY (ARRAY['brain'::text, 'research'::text, 'writer'::text, 'studio'::text, 'sales'::text, 'schedule'::text, 'publish'::text]))),
    CONSTRAINT work_orders_depends_on_check CHECK ((cardinality(depends_on) <= 20)),
    CONSTRAINT work_orders_done_reason_check CHECK ((char_length(done_reason) <= 200)),
    CONSTRAINT work_orders_error_check CHECK (((error IS NULL) OR ((jsonb_typeof(error) = 'object'::text) AND (error ? 'code'::text) AND (error ? 'message'::text) AND (octet_length((error)::text) <= 2048)))),
    CONSTRAINT work_orders_kind_check CHECK ((kind ~ '^[a-z_]{1,40}$'::text)),
    CONSTRAINT work_orders_spent_credits_check CHECK ((spent_credits >= 0)),
    CONSTRAINT work_orders_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting_founder'::text, 'waiting_order'::text, 'deferred'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT work_orders_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200))),
    CONSTRAINT work_orders_week_check CHECK ((EXTRACT(isodow FROM week) = (1)::numeric))
);


--
-- Name: post_video_ready(public.work_orders, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_video_ready(p_order public.work_orders, p_clip uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_hash text := p_order.brief->>'finished_hash';
  v_root public.work_orders;
  v_caption public.work_orders;
  v_free integer;
  v_profiles text[];
  v_deliverable uuid;
  v_again boolean;
begin
  if p_order.kind <> 'post_video' or p_order.status not in ('running', 'waiting_founder') then
    return;
  end if;
  if not public.cmo_paused(p_order.user_id) and not exists (select 1 from public.work_orders
      where user_id = p_order.user_id and kind = 'write_caption' and brief->>'ref_id' = p_clip::text
        and brief->>'document_hash' is not distinct from v_hash and status not in ('failed', 'cancelled')) then
    begin
      v_profiles := public.caption_targets(p_order.user_id);
      v_root := public.work_order_week_root(p_order.user_id);
      v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
        select sum(budget_credits - spent_credits) from public.work_orders
        where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
      v_caption := public.work_order_create(p_order.user_id, v_root.week, v_root.id, 'write_caption',
        left('Captions for “' || coalesce(nullif((select hook from public.clips where id = p_clip), ''), 'your video') || '”', 200),
        jsonb_build_object('objective', 'Write the captions for each platform.', 'ref_kind', 'editor_project', 'ref_id', p_clip,
          'clip_ids', jsonb_build_array(p_clip), 'profiles', to_jsonb(v_profiles), 'document_hash', v_hash,
          'done_when', 'Each platform has its caption on its schedule card.'),
        least(public.cmo_job_price('write_caption'), greatest(v_free, 0)), null, '{}', 'event');
      perform public.writer_order_start(v_caption, jsonb_build_object('clip_ids', jsonb_build_array(p_clip),
        'profiles', to_jsonb(v_profiles), 'ref_kind', 'editor_project', 'ref_id', p_clip));
    exception when others then
      raise warning 'captions for video % failed: %', p_clip, sqlerrm;
    end;
  end if;
  -- A video posted before and edited since has its deliverable already: it now belongs to this order.
  insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
  values (p_order.user_id, p_order.id, 'video', 'clip', p_clip, 'decided')
  on conflict (ref_kind, ref_id) do update set order_id = excluded.order_id, status = 'decided'
  returning id, (xmax <> 0) into v_deliverable, v_again;
  if v_again then
    perform public.schedule_propose(v_deliverable);
  end if;
  perform public.work_order_move(p_order.id, 'done', 'Ready: approve it on each platform''s card', null,
    'The video is ready to post; each platform asks on its own card.');
end;
$$;


--
-- Name: post_video_render_settled(public.work_orders, public.tasks); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_video_render_settled(p_order public.work_orders, p_task public.tasks) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- Only the render of the edit as it is still finished: one changed since is not what the founder marked.
  if p_order.status <> 'running' or p_task.settings_hash is distinct from p_order.brief->>'finished_hash'
     or not exists (select 1 from public.editor_projects p where p.clip_id = p_task.clip_id
                    and p.finished_hash = p_task.settings_hash and p.finished_hash = public.editor_document_hash(p.document)) then
    return;
  end if;
  if p_task.status = 'done' then
    if not public.look_check_begin(p_order.user_id, 'editor_project', p_task.clip_id, p_order.id, p_task.settings_hash,
        jsonb_build_array(jsonb_build_object('path', p_task.output_path, 'clip_id', p_task.clip_id))) then
      perform public.post_video_ready(p_order, p_task.clip_id);
    end if;
  elsif p_task.status = 'failed' then
    perform public.work_order_move(p_order.id, 'failed', null, jsonb_build_object('code', 'render_failed',
      'message', left(coalesce(nullif(p_task.error, ''), 'The render failed.'), 200), 'retryable', true,
      'repair_hint', 'Mark the edit finished again to render it again.'));
  end if;
end;
$$;


--
-- Name: post_video_start(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_video_start(p_clip_id uuid, p_task uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_clip public.clips;
  v_project public.editor_projects;
  v_task public.tasks;
  v_root public.work_orders;
  v_order public.work_orders;
begin
  v_clip := public.owned_clip(p_clip_id, v_user);
  if v_clip.kind = 'short' then
    raise exception 'A short goes out with its batch.' using errcode = 'P0001';
  end if;
  select * into v_project from public.editor_projects where clip_id = p_clip_id for update;
  if not found or v_project.finished_hash is null
     or v_project.finished_hash is distinct from public.editor_document_hash(v_project.document) then
    raise exception 'Mark the edit finished first.' using errcode = 'P0001';
  end if;
  select * into v_task from public.tasks
  where id = p_task and user_id = v_user and clip_id = p_clip_id and kind = 'render_document'
    and settings_hash = v_project.finished_hash
  -- Held until this order commits: a render finishing meanwhile settles after, when the task rule can see the order.
  for update;
  if not found then
    raise exception 'That render is not of this edit.' using errcode = 'P0001';
  end if;
  if not public.post_video_wanted(p_clip_id) then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('post_video:' || p_clip_id::text, 0));
  select * into v_order from public.work_orders
  where user_id = v_user and kind = 'post_video' and brief->>'clip_id' = p_clip_id::text
    and status not in ('done', 'failed', 'cancelled')
  order by created_at desc limit 1 for update;
  if found then
    if v_order.brief->>'finished_hash' is distinct from v_project.finished_hash then
      update public.work_orders set brief = brief || jsonb_build_object('finished_hash', v_project.finished_hash), updated_at = now()
      where id = v_order.id returning * into v_order;
    end if;
    if v_order.status <> 'running' then
      v_order := public.work_order_move(v_order.id, 'running', 'Rendering your video');
    end if;
  else
    v_root := public.work_order_week_root(v_user);
    v_order := public.work_order_create(v_user, v_root.week, v_root.id, 'post_video',
      left('Post “' || coalesce(nullif(v_clip.hook, ''), 'your video') || '”', 200),
      jsonb_build_object('clip_id', p_clip_id, 'finished_hash', v_project.finished_hash,
        'done_when', 'The founder approved the finished video.'),
      0, null, '{}', 'founder');
    v_order := public.work_order_move(v_order.id, 'running', 'Rendering your video');
  end if;
  -- The render may be done already (the same edit rendered before): settle it now, the task trigger will not fire.
  if v_task.status in ('done', 'failed') then
    perform public.post_video_render_settled(v_order, v_task);
  end if;
  return v_order.id;
end;
$$;


--
-- Name: post_video_wanted(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_video_wanted(p_clip_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_clip public.clips;
begin
  v_clip := public.owned_clip(p_clip_id, v_user);
  return v_clip.kind <> 'short'
    and exists (select 1 from public.editor_projects p where p.clip_id = p_clip_id and p.finished_hash is not null
                and p.finished_hash = public.editor_document_hash(p.document))
    -- Already rendering, waiting on its card, or approved at this hash: marking it finished again starts nothing.
    and not exists (select 1 from public.work_orders o join public.editor_projects p on p.clip_id = p_clip_id
                    where o.user_id = v_user and o.kind = 'post_video' and o.brief->>'clip_id' = p_clip_id::text
                      and o.brief->>'finished_hash' = p.finished_hash and o.status in ('running', 'waiting_founder', 'done'))
    and not exists (select 1 from public.studio_steps s left join public.work_orders o on o.id = s.order_id
                    where s.clip_id = p_clip_id
                      and (s.kind in ('slideshow', 'post_image')
                           or (o.kind = 'build_video' and o.status not in ('done', 'failed', 'cancelled'))));
end;
$$;


--
-- Name: posting_plan_targets(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.posting_plan_targets(p_targets jsonb) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case
    when jsonb_typeof(p_targets) = 'array'
      and jsonb_array_length(p_targets) between 1 and 4
      and (select bool_and(jsonb_typeof(t) = 'string' and t #>> '{}' in ('x', 'threads', 'linkedin', 'facebook')) from jsonb_array_elements(p_targets) t)
      and (select count(distinct t) from jsonb_array_elements(p_targets) t) = jsonb_array_length(p_targets)
    then p_targets
    else null end
$$;


--
-- Name: process_creem_event(text, text, timestamp with time zone, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_creem_event(p_event_id text, p_event_type text, p_event_at timestamp with time zone, p_object jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
 -- A customer is an object on checkouts and subscriptions, a bare id inside a transaction.
 v_customer text := coalesce(
   nullif(p_object#>>'{customer,id}',''),
   case when jsonb_typeof(p_object->'customer')='string' then nullif(p_object->>'customer','') end,
   nullif(p_object#>>'{transaction,customer}','')
 );
 v_email text := nullif(p_object#>>'{customer,email}','');
 -- Set by our checkout route. It decides the account: the email is what the buyer typed on Creem's page.
 v_external text := coalesce(
   nullif(p_object#>>'{metadata,user_id}',''),
   nullif(p_object#>>'{customer,metadata,user_id}',''),
   nullif(p_object#>>'{checkout,metadata,user_id}','')
 );
 v_external_user uuid; v_user uuid; v_link text; v_result jsonb; v_rows integer;
 v_product text := nullif(p_object#>>'{product,id}',''); v_stored_product text;
 v_catalog public.billing_catalog%rowtype;
 v_tran public.creem_transactions%rowtype;
 v_tran_id text; v_order_id text; v_amount bigint; v_currency text;
 v_sub_id text; v_status text; v_priority integer; v_plan text; v_interval text;
 v_granted integer := 0; v_clawed integer := 0;
 v_refund bigint; v_target integer; v_balance integer; v_key text;
begin
 if coalesce(p_event_id,'')='' or p_event_at is null or jsonb_typeof(p_object) is distinct from 'object' then
  raise exception 'Invalid billing event.' using errcode='22023';
 end if;
 if p_event_type not in ('checkout.completed','subscription.paid','subscription.active','subscription.trialing',
   'subscription.update','subscription.past_due','subscription.unpaid','subscription.paused',
   'subscription.scheduled_cancel','subscription.canceled','subscription.expired','refund.created','dispute.created') then
  return jsonb_build_object('ok',true,'ignored',p_event_type);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('creem:event:'||p_event_id,0));
 select result into v_result from public.creem_webhook_receipts where event_id=p_event_id;
 if found then return v_result || jsonb_build_object('duplicate',true,'credits',0); end if;

 if p_event_type in ('refund.created','dispute.created') then
  v_tran_id := nullif(p_object#>>'{transaction,id}','');
  if v_tran_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
  select user_id,customer_id into v_user,v_customer from public.creem_transactions where transaction_id=v_tran_id;
  -- Raising answers 5xx, so Creem delivers it again: the payment's own event may simply not have arrived yet.
  if not found then raise exception 'Unknown billing transaction.' using errcode='22023'; end if;
  if v_user is null then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
  perform pg_advisory_xact_lock(hashtextextended('creem:customer:'||v_customer,0));
  select credit_balance into v_balance from public.profiles where id=v_user for update;
  if not found then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
  select * into v_tran from public.creem_transactions where transaction_id=v_tran_id for update;
  if p_event_type='refund.created' then
   v_refund := (p_object->>'refund_amount')::bigint;
   if v_refund is null or v_refund<0 then raise exception 'Invalid refund amount.' using errcode='22023'; end if;
   v_refund := least(v_tran.amount, v_tran.refunded_amount+v_refund);
   v_key := 'creem:refund:'||coalesce(nullif(p_object->>'id',''),p_event_id);
  else
   v_refund := v_tran.amount;
   v_key := 'creem:dispute:'||v_tran_id;
   raise warning 'creem: dispute on transaction % for user %', v_tran_id, v_user;
  end if;
  v_target := case when v_tran.amount>0 then (v_tran.granted_credits::numeric*v_refund/v_tran.amount)::integer else v_tran.granted_credits end;
  -- The balance never goes negative: spent credits stay spent, and Creem has already taken the money back.
  v_clawed := least(greatest(v_target-v_tran.clawed_credits,0), greatest(coalesce(v_balance,0),0));
  if v_clawed>0 then
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   values(v_user,-v_clawed,case when p_event_type='refund.created' then 'Refund' else 'Payment dispute' end,v_key)
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=0 then v_clawed:=0; end if;
  end if;
  update public.creem_transactions set refunded_amount=v_refund,clawed_credits=clawed_credits+v_clawed where transaction_id=v_tran_id;
  v_result := jsonb_build_object('ok',true,'credits',-v_clawed);
  insert into public.creem_webhook_receipts(event_id,event_type,occurred_at,user_id,result) values(p_event_id,p_event_type,p_event_at,v_user,v_result);
  return v_result;
 end if;

 if v_customer is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('creem:customer:'||v_customer,0));
 select user_id into v_user from public.creem_customers where customer_id=v_customer;
 if found then
  if v_user is null then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
  perform 1 from public.profiles where id=v_user for update;
  if not found then return jsonb_build_object('ok',true,'skipped','account no longer exists'); end if;
 else
  -- The regex guards the cast: a stray value would throw 22P02, which is a 5xx and a retry that can never succeed.
  if v_external ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
   select id,creem_customer_id into v_external_user,v_link from public.profiles where id=v_external::uuid for update;
   if found then v_user := v_external_user; end if;
  end if;
  if v_user is null then
   if v_email is null then return jsonb_build_object('ok',true,'skipped','no email on event'); end if;
   if (select count(*) from public.profiles where lower(email)=lower(v_email))<>1 then
    return jsonb_build_object('ok',true,'skipped','no matching account');
   end if;
   select id,creem_customer_id into v_user,v_link from public.profiles where lower(email)=lower(v_email) for update;
  end if;
  if v_link is not null and v_link<>v_customer then
   -- Matched by email, a second customer proves nothing. Matched by the id our checkout set, the payment is the
   -- account's: credit it, keep the first link, and map this customer so its later events find the account.
   if v_external_user is null then return jsonb_build_object('ok',true,'skipped','account already linked'); end if;
   raise warning 'creem: user % pays from customer %, account is linked to %', v_user, v_customer, v_link;
  else
   update public.profiles set creem_customer_id=v_customer where id=v_user;
  end if;
  insert into public.creem_customers(customer_id,user_id) values(v_customer,v_user) on conflict (customer_id) do nothing;
 end if;

 if v_product is not null then
  select * into v_catalog from public.billing_catalog where creem_product_id=v_product;
 end if;
 -- Money came in for a product we cannot map: 5xx, so Creem retries once the row exists.
 if v_catalog.creem_product_id is null and p_event_type in ('checkout.completed','subscription.paid') then
  raise exception 'Unknown billing product.' using errcode='22023';
 end if;

 if p_event_type='checkout.completed' then
  -- A subscription's first checkout only links the customer: `subscription.paid` grants, so credits come once.
  if v_catalog.kind='pack' then
   v_order_id := nullif(p_object#>>'{order,id}','');
   v_tran_id := nullif(p_object#>>'{order,transaction}','');
   if v_order_id is null or v_tran_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
   if exists(select 1 from public.creem_transactions where transaction_id=v_tran_id and user_id is distinct from v_user) then
    raise exception 'Purchase belongs to another account.' using errcode='22023';
   end if;
   v_amount := coalesce((p_object#>>'{order,amount_paid}')::bigint,(p_object#>>'{order,amount}')::bigint,0);
   insert into public.creem_transactions(transaction_id,order_id,customer_id,user_id,product_id,amount,currency,paid_at)
   values(v_tran_id,v_order_id,v_customer,v_user,v_product,v_amount,p_object#>>'{order,currency}',p_event_at)
   on conflict(transaction_id) do nothing;
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   values(v_user,v_catalog.credits,'Credit pack purchase','creem:order:'||v_order_id)
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=1 then
    v_granted := v_catalog.credits;
    update public.creem_transactions set granted_credits=granted_credits+v_granted where transaction_id=v_tran_id;
   end if;
  end if;
 else
  v_sub_id := nullif(p_object->>'id','');
  v_status := coalesce(nullif(p_object->>'status',''),substr(p_event_type,length('subscription.')+1));
  if v_sub_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
  if v_status not in ('active','trialing','paused','past_due','unpaid','scheduled_cancel','canceled','expired') then
   v_result := jsonb_build_object('ok',true,'skipped','unknown subscription status');
   insert into public.creem_webhook_receipts(event_id,event_type,occurred_at,user_id,result) values(p_event_id,p_event_type,p_event_at,v_user,v_result);
   return v_result;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('creem:subscription:'||v_sub_id,0));
  if exists(select 1 from public.creem_subscriptions where subscription_id=v_sub_id and (customer_id<>v_customer or user_id is distinct from v_user)) then
   raise exception 'Subscription belongs to another account.' using errcode='22023';
  end if;
  -- `into` clears its targets when no row is found, so the stored product goes through its own variable.
  select plan,interval,product_id into v_plan,v_interval,v_stored_product from public.creem_subscriptions where subscription_id=v_sub_id;
  v_product := coalesce(v_product,v_stored_product);
  if v_catalog.kind='plan' then v_plan:=v_catalog.plan_id; v_interval:=v_catalog.interval; end if;
  -- A retired or foreign product with no stored subscription has no entitlement to change.
  if v_plan is null or v_product is null then return jsonb_build_object('ok',true,'skipped','unmapped subscription product'); end if;
  v_priority := case v_status when 'active' then 0 when 'trialing' then 0 when 'scheduled_cancel' then 1 when 'past_due' then 1
    when 'unpaid' then 2 when 'paused' then 2 else 3 end;
  insert into public.creem_subscriptions(subscription_id,customer_id,user_id,product_id,plan,interval,status,current_period_end,provider_event_at,status_priority,event_id)
  values(v_sub_id,v_customer,v_user,v_product,v_plan,v_interval,v_status,(p_object->>'current_period_end_date')::timestamptz,p_event_at,v_priority,p_event_id)
  on conflict(subscription_id) do update set product_id=excluded.product_id,plan=excluded.plan,interval=excluded.interval,status=excluded.status,
   current_period_end=coalesce(excluded.current_period_end,creem_subscriptions.current_period_end),
   provider_event_at=excluded.provider_event_at,status_priority=excluded.status_priority,event_id=excluded.event_id
  where (excluded.provider_event_at,excluded.status_priority)>(creem_subscriptions.provider_event_at,creem_subscriptions.status_priority);

  if p_event_type='subscription.paid' then
   if v_catalog.kind is distinct from 'plan' then raise exception 'Invalid paid product.' using errcode='22023'; end if;
   v_tran_id := coalesce(nullif(p_object->>'last_transaction_id',''),nullif(p_object#>>'{last_transaction,id}',''));
   if v_tran_id is null then raise exception 'Invalid billing event.' using errcode='22023'; end if;
   if exists(select 1 from public.creem_transactions where transaction_id=v_tran_id and user_id is distinct from v_user) then
    raise exception 'Purchase belongs to another account.' using errcode='22023';
   end if;
   v_amount := coalesce((p_object#>>'{last_transaction,amount_paid}')::bigint,(p_object#>>'{last_transaction,amount}')::bigint,0);
   v_currency := p_object#>>'{last_transaction,currency}';
   v_order_id := nullif(p_object#>>'{last_transaction,order}','');
   insert into public.creem_transactions(transaction_id,order_id,customer_id,user_id,product_id,subscription_id,amount,currency,paid_at)
   values(v_tran_id,v_order_id,v_customer,v_user,v_product,v_sub_id,v_amount,v_currency,p_event_at)
   on conflict(transaction_id) do nothing;
   insert into public.credit_ledger(user_id,delta,reason,external_id)
   values(v_user,v_catalog.credits,'Plan payment','creem:tran:'||v_tran_id)
   on conflict(external_id) where external_id is not null do nothing;
   get diagnostics v_rows=row_count;
   if v_rows=1 then
    v_granted := v_catalog.credits;
    update public.creem_transactions set granted_credits=granted_credits+v_granted where transaction_id=v_tran_id;
    update public.creem_subscriptions set current_transaction_id=v_tran_id,grant_anchor=p_event_at,grants_in_period=1 where subscription_id=v_sub_id;
   end if;
  end if;
  perform public.recompute_plan(v_user);
 end if;

 v_result := jsonb_build_object('ok',true,'credits',v_granted);
 insert into public.creem_webhook_receipts(event_id,event_type,occurred_at,user_id,result) values(p_event_id,p_event_type,p_event_at,v_user,v_result);
 return v_result;
end;
$_$;


--
-- Name: product_event(uuid, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_event(p_user uuid, p_kind text, p_platform text, p_ref uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.product_events (user_id, kind, platform, paid, ref_id)
  values (p_user, p_kind, nullif(lower(regexp_replace(coalesce(p_platform, ''), '[^A-Za-z_]', '', 'g')), ''), public.cmo_paid(p_user), p_ref)
  on conflict (kind, ref_id) do nothing;
exception when others then
  raise warning 'product event % not recorded for %: %', p_kind, p_user, sqlerrm;
end;
$$;


--
-- Name: product_events_approve(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_events_approve() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind in ('post', 'reply') and new.status in ('approved', 'edited') and old.status not in ('approved', 'edited') then
    perform public.product_event(new.user_id, 'approve', new.snapshot->>'platform', new.id);
  end if;
  return new;
end;
$$;


--
-- Name: product_events_onboarded(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_events_onboarded() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind = 'onboard' and new.status = 'done' and old.status is distinct from 'done' then
    perform public.product_event(new.user_id, 'onboarded', null, new.user_id);
  end if;
  return new;
end;
$$;


--
-- Name: product_events_posted(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_events_posted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    perform public.product_event(new.user_id, 'posted', new.platform, new.id);
  end if;
  return new;
end;
$$;


--
-- Name: product_events_reply(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_events_reply() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.status = 'replied' and old.status is distinct from 'replied' then
    perform public.product_event(new.user_id, 'reply_copied', new.platform, new.id);
  end if;
  return new;
end;
$$;


--
-- Name: product_events_slot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_events_slot() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.status = 'waiting' and (tg_op = 'INSERT' or old.status is distinct from 'waiting') then
    perform public.product_event(new.user_id, 'schedule', new.platform, new.id);
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published')
     and not exists (select 1 from public.deliverables d where d.id = new.deliverable_id and d.ref_kind = 'content_item') then
    perform public.product_event(new.user_id, 'posted', new.platform, new.id);
  end if;
  return new;
end;
$$;


--
-- Name: product_mentioned(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_mentioned(p_user uuid, p_text text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_name text;
begin
  select nullif(trim(body->>'name'), '') into v_name from public.marketing_documents
  where user_id = p_user and kind = 'product' order by version desc, created_at desc limit 1;
  if v_name is null or char_length(v_name) < 3 or p_text is null then
    return false;
  end if;
  return p_text ~* ('(^|[^[:alnum:]])' || regexp_replace(v_name, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^[:alnum:]])');
end;
$_$;


--
-- Name: profile_set_first_touch(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_set_first_touch(p_touch jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := (select auth.uid());
  v_clean jsonb := '{}'::jsonb;
  v_key text;
  v_value text;
begin
  if v_user is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_touch is null or jsonb_typeof(p_touch) <> 'object' then
    return false;
  end if;
  foreach v_key in array array['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'referrer_host', 'landing_path', 'day'] loop
    v_value := p_touch->>v_key;
    if v_value is not null and char_length(v_value) between 1 and 100 and v_value ~ '^[A-Za-z0-9/._-]+$' then
      v_clean := v_clean || jsonb_build_object(v_key, v_value);
    end if;
  end loop;
  if v_clean = '{}'::jsonb then
    return false;
  end if;
  update public.profiles p set first_touch = v_clean
  where p.id = v_user and p.first_touch is null
    and exists (select 1 from auth.users u where u.id = v_user and u.created_at > now() - interval '1 day');
  return found;
end;
$_$;


--
-- Name: profile_timezone_detect(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_timezone_detect(p_timezone text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_zone text;
begin
  -- An unknown name is ignored, not an error: this runs unattended on app load.
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    return (select timezone from public.profiles where id = v_user);
  end if;
  update public.profiles
  set timezone = p_timezone, timezone_source = 'browser'
  where id = v_user and timezone_source = 'default'
  returning timezone into v_zone;
  return coalesce(v_zone, (select timezone from public.profiles where id = v_user));
end;
$$;


--
-- Name: project_from_job(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.project_from_job() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.projects (user_id, job_id, kind, created_at)
  values (new.user_id, new.id, case when new.kind = 'edit' then 'edit' else 'clip' end, new.created_at)
  on conflict (job_id) do nothing;
  return new;
end;
$$;


--
-- Name: provider_price(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_price(p_provider text, p_unit text) RETURNS numeric
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select micro_usd from public.provider_prices
  where provider = p_provider and unit = p_unit and valid_from <= now()
  order by valid_from desc limit 1
$$;


--
-- Name: provider_spend_allowed(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_spend_allowed() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select public.provider_spend_allowed_for(public.require_user()) $$;


--
-- Name: provider_spend_allowed_for(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_spend_allowed_for(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select public.provider_spend_today(p_user) < (select micro_usd from public.provider_spend_cap) $$;


--
-- Name: provider_spend_report(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_spend_report(p_days integer DEFAULT 7) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_since timestamptz;
  v_result jsonb;
begin
  if not exists (select 1 from public.app_owners where email = v_email) then
    raise exception 'Not available.' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 90 then
    raise exception 'Pick 1 to 90 days.' using errcode = '22023';
  end if;
  v_since := date_trunc('day', now() at time zone 'utc') at time zone 'utc' - make_interval(days => p_days - 1);
  with spend as (
    select user_id, provider, coalesce(ref_kind, 'other') as kind, micro_usd, priced, created_at from public.provider_usage where created_at >= v_since
    union all
    select s.user_id, 'assistant', 'agent_turn', u.micro_usd, true, u.created_at
    from public.agent_usage u join public.agent_turns t on t.id = u.turn_id join public.agent_sessions s on s.id = t.session_id
    where u.created_at >= v_since
  ),
  approved as (
    select count(*) as n from public.approvals where status in ('approved', 'edited') and decided_at >= v_since
  )
  select jsonb_build_object(
    'since', v_since,
    'total_micro_usd', (select coalesce(sum(micro_usd), 0) from spend),
    'unpriced_calls', (select count(*) from spend where not priced),
    'by_day', coalesce((select jsonb_agg(row_to_json(d) order by d.day) from (
      select (created_at at time zone 'utc')::date as day, provider, sum(micro_usd)::bigint as micro_usd from spend group by 1, 2) d), '[]'::jsonb),
    'by_provider', coalesce((select jsonb_agg(row_to_json(p) order by p.micro_usd desc) from (
      select provider, sum(micro_usd)::bigint as micro_usd, count(*) as calls from spend group by provider) p), '[]'::jsonb),
    'by_kind', coalesce((select jsonb_agg(row_to_json(k) order by k.micro_usd desc) from (
      select kind, sum(micro_usd)::bigint as micro_usd, count(*) as calls from spend group by kind) k), '[]'::jsonb),
    'top_founders', coalesce((select jsonb_agg(row_to_json(f) order by f.micro_usd desc) from (
      select s.user_id, coalesce(au.email, '(deleted)') as email, sum(s.micro_usd)::bigint as micro_usd
      from spend s left join auth.users au on au.id = s.user_id
      group by s.user_id, au.email order by 3 desc limit 20) f), '[]'::jsonb),
    'approved_cards', (select n from approved),
    'micro_usd_per_approved', case when (select n from approved) > 0
      then ((select coalesce(sum(micro_usd), 0) from spend) / (select n from approved))::bigint end
  ) into v_result;
  return v_result;
end;
$$;


--
-- Name: provider_spend_today(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_spend_today(p_user uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(sum(micro_usd), 0)::bigint from public.provider_usage
  where user_id = p_user and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
$$;


--
-- Name: provider_usage_record(uuid, text, text, jsonb, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_usage_record(p_user uuid, p_provider text, p_model text, p_units jsonb, p_ref_kind text DEFAULT NULL::text, p_ref_id uuid DEFAULT NULL::uuid) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_units jsonb := coalesce(p_units, '{}'::jsonb);
  v_micro numeric := 0;
  v_priced boolean := true;
  v_key text;
  v_count numeric;
  v_price numeric;
begin
  if jsonb_typeof(v_units) <> 'object' then
    raise exception 'Usage units must be an object.' using errcode = '22023';
  end if;
  if p_provider in ('anthropic', 'gemini', 'groq', 'openai_compat') then
    v_micro := public.agent_micro_usd(
      p_model,
      greatest(coalesce((v_units->>'input')::bigint, 0), 0),
      greatest(coalesce((v_units->>'output')::bigint, 0), 0),
      greatest(coalesce((v_units->>'cache_read')::bigint, 0), 0),
      greatest(coalesce((v_units->>'cache_write')::bigint, 0), 0));
  else
    for v_key, v_count in select key, (value #>> '{}')::numeric from jsonb_each(v_units) loop
      v_price := public.provider_price(p_provider, v_key);
      if v_price is null then
        v_priced := false;
      else
        v_micro := v_micro + greatest(v_count, 0) * v_price;
      end if;
    end loop;
  end if;
  insert into public.provider_usage (user_id, provider, model_or_endpoint, units, micro_usd, priced, ref_kind, ref_id)
  values (p_user, p_provider, left(coalesce(nullif(btrim(p_model), ''), 'unknown'), 120), v_units, ceil(v_micro)::bigint, v_priced, p_ref_kind, p_ref_id);
  return ceil(v_micro)::bigint;
end;
$$;


--
-- Name: provider_usage_record_mine(text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_usage_record_mine(p_endpoint text, p_calls integer, p_ref_kind text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
begin
  if p_calls is null or p_calls not in (0, 1) then
    raise exception 'One lookup at a time.' using errcode = '22023';
  end if;
  if p_endpoint is null or p_endpoint !~ '^/[a-z0-9/_-]{1,100}$' then
    raise exception 'Unknown endpoint.' using errcode = '22023';
  end if;
  if p_ref_kind is not null and p_ref_kind not in ('agent_turn', 'mcp') then
    raise exception 'Unknown reference.' using errcode = '22023';
  end if;
  return public.provider_usage_record(v_user, 'scrapecreators', p_endpoint, jsonb_build_object('call', p_calls), p_ref_kind, null);
end;
$_$;


--
-- Name: publish_media_queue(uuid, uuid, uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publish_media_queue(p_slot uuid, p_user uuid, p_order uuid, p_object text, p_upload_url text, p_public_url text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_slot public.schedule_slots := public.publish_slot_guard(p_slot, p_user, p_order);
  v_task uuid;
begin
  if v_slot.status <> 'publishing' then
    raise exception 'This post is not being published.' using errcode = 'P0001';
  end if;
  if p_object is null or p_object !~ ('^' || p_user::text || '/[0-9a-f-]{36}/[0-9a-f-]{36}(\.mp4|-[0-9]{2}\.png)$') then
    raise exception 'That export is not this founder''s.' using errcode = '22023';
  end if;
  if p_upload_url !~ '^https://' or char_length(p_upload_url) > 2048
     or p_public_url !~ '^https://' or char_length(p_public_url) > 2048 then
    raise exception 'The upload address is not valid.' using errcode = '22023';
  end if;
  insert into public.tasks (user_id, kind, clip_id, payload, request_id, status)
  values (p_user, 'publish_media', coalesce(public.approval_snapshot('schedule_slot', p_slot)->>'clip_id',
      public.approval_snapshot('schedule_slot', p_slot)->'image'->>'clip_id')::uuid,
    jsonb_build_object('bucket', 'exports', 'object', p_object, 'upload_url', p_upload_url, 'public_url', p_public_url,
      'content_type', case when p_object like '%.png' then 'image/png' else 'video/mp4' end, 'slot_id', p_slot),
    gen_random_uuid(), 'queued')
  returning id into v_task;
  update public.schedule_slots set media_task_id = v_task, updated_at = now() where id = p_slot;
  return v_task;
end;
$_$;


--
-- Name: schedule_slots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schedule_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    deliverable_id uuid NOT NULL,
    platform text NOT NULL,
    account_id uuid,
    mode text DEFAULT 'publish'::text NOT NULL,
    publish_at timestamp with time zone NOT NULL,
    jitter_seconds integer DEFAULT 0 NOT NULL,
    window_ends_at timestamp with time zone NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    approval_id uuid,
    options jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key text DEFAULT (gen_random_uuid())::text NOT NULL,
    lease_until timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    external_id text,
    external_url text,
    error jsonb,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    media_task_id uuid,
    CONSTRAINT schedule_slots_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT schedule_slots_check CHECK ((window_ends_at > publish_at)),
    CONSTRAINT schedule_slots_error_check CHECK (((error IS NULL) OR ((jsonb_typeof(error) = 'object'::text) AND (error ? 'message'::text) AND (octet_length((error)::text) <= 2048)))),
    CONSTRAINT schedule_slots_external_id_check CHECK ((char_length(external_id) <= 200)),
    CONSTRAINT schedule_slots_external_url_check CHECK (((external_url ~ '^https://'::text) AND (char_length(external_url) <= 1000))),
    CONSTRAINT schedule_slots_jitter_seconds_check CHECK (((jitter_seconds >= '-240'::integer) AND (jitter_seconds <= 240))),
    CONSTRAINT schedule_slots_mode_check CHECK ((mode = ANY (ARRAY['publish'::text, 'intent'::text]))),
    CONSTRAINT schedule_slots_options_check CHECK (((jsonb_typeof(options) = 'object'::text) AND (octet_length((options)::text) <= 1024))),
    CONSTRAINT schedule_slots_platform_check CHECK ((platform = ANY (ARRAY['x'::text, 'threads'::text, 'linkedin'::text, 'facebook'::text, 'tiktok'::text, 'youtube'::text, 'instagram'::text]))),
    CONSTRAINT schedule_slots_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'waiting'::text, 'due'::text, 'reminded'::text, 'publishing'::text, 'published'::text, 'missed'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: publish_slot_guard(uuid, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publish_slot_guard(p_slot uuid, p_user uuid, p_order uuid) RETURNS public.schedule_slots
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots;
begin
  select * into v_slot from public.schedule_slots where id = p_slot and user_id = p_user for update;
  if not found or not exists (select 1 from public.work_orders
      where id = p_order and user_id = p_user and kind = 'publish_post' and brief->>'slot_id' = p_slot::text) then
    raise exception 'Slot not found.' using errcode = 'P0002';
  end if;
  return v_slot;
end;
$$;


--
-- Name: publish_slot_read(uuid, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publish_slot_read(p_slot uuid, p_user uuid, p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots := public.publish_slot_guard(p_slot, p_user, p_order);
  v_account public.social_accounts;
  v_approval public.approvals;
  v_current jsonb := public.schedule_content(v_slot.deliverable_id, v_slot.platform);
  v_export jsonb;
  v_task public.tasks;
  v_media jsonb := '{"state": "none"}'::jsonb;
begin
  select * into v_account from public.social_accounts where id = v_slot.account_id;
  select * into v_approval from public.approvals where id = v_slot.approval_id;
  if v_current->>'clip_id' is not null then
    select jsonb_build_object('object', t.output_path, 'bytes', t.bytes, 'contentType', 'video/mp4') into v_export
    from public.tasks t join public.editor_projects p on p.clip_id = t.clip_id
    where t.clip_id = (v_current->>'clip_id')::uuid and t.kind = 'render_document' and t.status = 'done'
      and t.settings_hash = public.editor_document_hash(p.document) and t.output_path is not null
    order by t.finished_at desc nulls last limit 1;
  elsif v_current->'image'->>'object' is not null then
    v_export := jsonb_build_object('object', v_current->'image'->>'object', 'bytes', v_current->'image'->'bytes', 'contentType', 'image/png');
  end if;
  select * into v_task from public.tasks where id = v_slot.media_task_id;
  if v_task.id is not null then
    v_media := case v_task.status
      when 'done' then jsonb_build_object('state', 'done', 'publicUrl', v_task.payload->>'public_url',
        'contentType', coalesce(v_task.payload->>'content_type', 'video/mp4'))
      when 'failed' then jsonb_build_object('state', 'failed', 'error', coalesce(v_task.error, 'The video could not be uploaded.'))
      when 'cancelled' then jsonb_build_object('state', 'failed', 'error', 'The video upload was cancelled.')
      else jsonb_build_object('state', 'running', 'startedAt', to_jsonb(coalesce(v_task.started_at, v_task.created_at))) end;
  end if;
  return jsonb_build_object('id', v_slot.id, 'status', v_slot.status, 'platform', v_slot.platform, 'mode', v_slot.mode,
    'accountId', v_slot.account_id, 'zernioAccountId', v_account.zernio_account_id, 'accountStatus', v_account.status,
    'publishAt', to_jsonb(v_slot.publish_at), 'windowEndsAt', to_jsonb(v_slot.window_ends_at), 'options', v_slot.options,
    -- One key per attempt: a re-run inside an attempt repeats safely; a Retry is a new post, not Zernio's cached answer.
    'idempotencyKey', v_slot.idempotency_key || ':' || v_slot.attempts, 'approvalStatus', v_approval.status, 'snapshot', v_approval.snapshot,
    'current', v_current, 'export', v_export, 'media', v_media);
end;
$$;


--
-- Name: publish_slot_start(uuid, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publish_slot_start(p_slot uuid, p_user uuid, p_order uuid) RETURNS public.schedule_slots
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots := public.publish_slot_guard(p_slot, p_user, p_order);
begin
  if v_slot.status = 'publishing' then
    return v_slot;
  end if;
  if v_slot.status <> 'due' then
    raise exception 'This post is not due (it is %).', v_slot.status using errcode = 'P0001';
  end if;
  if now() >= v_slot.window_ends_at then
    raise exception 'This post missed its time window.' using errcode = 'P0001';
  end if;
  if public.cmo_paused(v_slot.user_id) then
    raise exception 'Your CMO is paused.' using errcode = 'P0001';
  end if;
  if not public.schedule_approval_holds(v_slot) then
    raise exception 'This post changed after it was approved.' using errcode = 'P0001';
  end if;
  -- A new attempt uploads again: the export of what is approved now, never an earlier attempt's file.
  update public.schedule_slots set status = 'publishing', attempts = attempts + 1, media_task_id = null, updated_at = now()
  where id = v_slot.id returning * into v_slot;
  return v_slot;
end;
$$;


--
-- Name: publish_status(uuid, text, text, text, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publish_status(p_slot uuid, p_status text, p_external_id text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_error jsonb DEFAULT NULL::jsonb, p_zernio_account_id text DEFAULT NULL::text) RETURNS public.schedule_slots
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots;
  v_d public.deliverables;
  v_url text := case when p_url ~ '^https://' and char_length(p_url) <= 500 then p_url end;
begin
  if char_length(p_external_id) > 200 then
    raise exception 'The post id is too long.' using errcode = '22023';
  end if;
  if p_slot is not null then
    select * into v_slot from public.schedule_slots where id = p_slot for update;
  elsif nullif(trim(coalesce(p_external_id, '')), '') is not null then
    select * into v_slot from public.schedule_slots where external_id = p_external_id order by updated_at desc limit 1 for update;
  end if;
  if v_slot.id is null then
    raise exception 'Slot not found.' using errcode = 'P0002';
  end if;
  if p_zernio_account_id is not null and not exists (select 1 from public.social_accounts
      where id = v_slot.account_id and zernio_account_id = p_zernio_account_id) then
    raise exception 'That post is not on this account.' using errcode = 'P0001';
  end if;
  if v_slot.status in ('published', 'cancelled') then
    return v_slot;
  end if;
  case p_status
    when 'publishing', 'accepted' then
      if v_slot.status in ('due', 'publishing') then
        update public.schedule_slots set status = 'publishing', external_id = coalesce(p_external_id, external_id),
          updated_at = now()
        where id = v_slot.id returning * into v_slot;
      end if;
    when 'published' then
      update public.schedule_slots
      set status = 'published', external_id = coalesce(p_external_id, external_id),
          external_url = coalesce(v_url, external_url), published_at = now(), lease_until = null, updated_at = now()
      where id = v_slot.id returning * into v_slot;
      -- Live: a Retry card left from an earlier failure is done with.
      perform public.approval_close('schedule_slot', v_slot.id, 'approved');
      select * into v_d from public.deliverables where id = v_slot.deliverable_id;
      if v_d.ref_kind = 'content_item' then
        -- The first platform to post makes the post published (F1); the flag tells `schedule_follow_content` that a
        -- slot posted, so the other platforms keep their slots.
        perform set_config('opencmo.slot_published', 'on', true);
        update public.content_items set status = 'published', published_at = coalesce(published_at, now()),
          external_url = coalesce(v_url, external_url), updated_at = now()
        where id = v_d.ref_id and status <> 'published';
        perform set_config('opencmo.slot_published', '', true);
      end if;
    when 'failed' then
      if v_slot.status <> 'failed' then
        if p_error is null or jsonb_typeof(p_error) <> 'object' or jsonb_typeof(p_error->'message') <> 'string' then
          raise exception 'Say why it failed.' using errcode = '22023';
        end if;
        update public.schedule_slots
        set status = 'failed', lease_until = null, updated_at = now(),
            error = jsonb_build_object('code', left(coalesce(p_error->>'code', 'failed'), 40),
              'message', left(p_error->>'message', 500), 'retryable', coalesce(p_error->'retryable', 'true'::jsonb))
        where id = v_slot.id returning * into v_slot;
        perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
      end if;
    when 'intent' then
      if v_slot.status <> 'failed' then
        update public.schedule_slots
        set status = 'failed', mode = 'intent', account_id = null, lease_until = null, updated_at = now(),
            error = jsonb_build_object('code', 'no_account', 'retryable', true,
              'message', 'No connected ' || public.schedule_platform_label(v_slot.platform)
                || ' account: copy it and post it yourself, or connect the account and retry.')
        where id = v_slot.id returning * into v_slot;
        perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
      end if;
    else
      raise exception 'Unknown post status.' using errcode = '22023';
  end case;
  return v_slot;
end;
$$;


--
-- Name: published_items(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.published_items(p_user uuid, p_since timestamp with time zone) RETURNS TABLE(item_id uuid, platform text, idea text, final_text text, published_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p.id, p.platform, p.idea, p.final_text, p.at
  from (
    select i.id, i.platform, i.idea, i.final_text, i.status, coalesce(i.published_at, (
        select max(coalesce(s.published_at, s.publish_at)) from public.schedule_slots s
        join public.deliverables d on d.id = s.deliverable_id
        where s.user_id = p_user and s.status = 'published'
          and ((d.ref_kind = 'content_item' and d.ref_id = i.id)
            or (d.ref_kind = 'clip' and d.ref_id = i.clip_id and s.platform = public.slot_platform_of(i.platform)))
      )) as at
    from public.content_items i
    where i.user_id = p_user and (i.status = 'published' or (i.department = 'video' and i.clip_id is not null))
  ) p
  where p.at is not null and p.at >= p_since
$$;


--
-- Name: purge_expired_jobs(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_expired_jobs(p_job_ids uuid[] DEFAULT NULL::uuid[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_rows int;
begin
  -- Cờ này tắt trigger ghi manifest cho ĐÚNG transaction purge: đường dẫn đã
  -- nằm trong hàng đợi từ lúc tombstone và đã được xác nhận xoá xong.
  perform set_config('opencmo.purge', 'on', true);
  delete from public.jobs j
  where j.purging_at is not null
    and (p_job_ids is null or j.id = any(p_job_ids))
    and not exists (select 1 from public.storage_deletions d where d.job_id = j.id);
  get diagnostics v_rows = row_count;
  -- Trả cờ về ngay sau lệnh xoá: mọi trigger cascade đã chạy xong, và hàm này
  -- có thể được gọi giữa một transaction còn làm việc khác sau đó.
  perform set_config('opencmo.purge', 'off', true);
  return v_rows;
end;
$$;


--
-- Name: purge_in_progress(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_in_progress() RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(current_setting('opencmo.purge', true), '') = 'on';
$$;


--
-- Name: purge_stale_rate_limits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_stale_rate_limits() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_rows int;
begin
  delete from public.rate_limits where window_start < now() - interval '2 days';
  get diagnostics v_rows = row_count;
  delete from public.upload_reservations
   where status = 'reserved' and expires_at < now() - interval '1 day';
  delete from public.creem_webhook_receipts where received_at < now() - interval '90 days';
  return v_rows;
end;
$$;


--
-- Name: purge_unpaid_accounts(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_unpaid_accounts(p_limit integer DEFAULT 50) RETURNS SETOF uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  v_left integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'p_limit must be between 1 and 500.';
  end if;
  v_left := p_limit;

  for v_user in
    select d.user_id
    from public.account_deletions d
    where d.done_at is null and d.source = 'self'
      and exists (select 1 from auth.users u where u.id = d.user_id)
      -- Work still running (the worker holds a lease): leave it to the next cron run.
      and not exists (
        select 1 from public.tasks t
        where t.user_id = d.user_id and t.status in ('queued', 'running')
      )
    order by d.requested_at
    limit v_left
    for update of d skip locked
  loop
    -- A retry after a failed deleteUser must not count the account twice.
    if not exists (select 1 from public.account_deletions d where d.user_id = v_user and d.done_at is null and d.outcome_recorded) then
      perform public.record_signup_outcome(v_user, 'self');
      update public.account_deletions set outcome_recorded = true where user_id = v_user and done_at is null;
    end if;
    -- Files uploaded after the founder asked are queued too.
    perform public.account_purge_files(v_user);
    v_left := v_left - 1;
    return next v_user;
  end loop;

  if v_left < 1 then
    return;
  end if;

  for v_user in
    select p.id
    from public.profiles p
    where p.retention_from + interval '30 days' < now()
      and not public.account_is_paid(p.id)
      and not exists (
        select 1 from public.tasks t
        where t.user_id = p.id and t.status in ('queued', 'running')
      )
      -- An unpaid pick whose `deleteUser` failed is checked again here, so an account that paid since is kept.
      and not exists (
        select 1 from public.account_deletions d where d.user_id = p.id and d.done_at is null and d.source = 'self'
      )
    order by p.retention_from
    limit v_left
    for update of p skip locked
  loop
    if not exists (select 1 from public.account_deletions d where d.user_id = v_user and d.done_at is null and d.outcome_recorded) then
      perform public.record_signup_outcome(v_user, 'unpaid');
    end if;
    perform public.account_purge_files(v_user);
    insert into public.account_deletions (user_id, source, outcome_recorded) values (v_user, 'unpaid', true)
    on conflict (user_id) where done_at is null do update set outcome_recorded = true;
    return next v_user;
  end loop;
end;
$$;


--
-- Name: push_done(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_done(p_subscription uuid, p_status integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_status in (404, 410) then
    delete from public.push_subscriptions where id = p_subscription;
    return false;
  end if;
  if p_status between 200 and 299 then
    update public.push_subscriptions set last_pushed_at = now(), failed_at = null, failures = 0 where id = p_subscription;
    return true;
  end if;
  -- The third refusal in a row: the push service will not take this subscription, so stop retrying it every hour.
  delete from public.push_subscriptions where id = p_subscription and failures >= 2;
  if found then
    return false;
  end if;
  update public.push_subscriptions set failed_at = now(), failures = failures + 1 where id = p_subscription;
  return true;
end;
$$;


--
-- Name: push_due(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_due(p_limit integer) RETURNS TABLE(subscription_id uuid, user_id uuid, endpoint text, waiting integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.id, s.user_id, s.endpoint,
    (select count(*)::integer from public.approvals a where a.user_id = s.user_id and a.status = 'waiting')
  from public.push_subscriptions s
  where public.push_endpoint_allowed(s.endpoint)
    and not exists (select 1 from public.notify_settings n where n.user_id = s.user_id and not n.push)
    and exists (select 1 from public.approvals a where a.user_id = s.user_id and a.status = 'waiting'
                and coalesce(a.released_at, a.created_at) > coalesce(s.last_pushed_at, s.created_at))
  -- Healthy subscriptions first: failing ones cannot crowd them out of the limit.
  order by s.failures, s.user_id
  limit greatest(1, least(coalesce(p_limit, 200), 1000));
$$;


--
-- Name: push_endpoint_allowed(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_endpoint_allowed(p_endpoint text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
  select p_endpoint is not null and char_length(p_endpoint) <= 1000
    and p_endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^\s]+$';
$_$;


--
-- Name: push_subscribe(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_id uuid;
begin
  if not public.push_endpoint_allowed(p_endpoint) then
    raise exception 'This browser''s push service is not supported.' using errcode = '22023';
  end if;
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{20,200}={0,2}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{8,100}={0,2}$' then
    raise exception 'The push keys are not valid.' using errcode = '22023';
  end if;
  if (select count(*) from public.push_subscriptions where user_id = v_user and endpoint <> p_endpoint) >= 10 then
    raise exception 'Push is on in 10 browsers already. Turn it off in one first.' using errcode = 'P0001';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (v_user, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, failed_at = null
  returning id into v_id;
  return v_id;
end;
$_$;


--
-- Name: push_unsubscribe(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_unsubscribe(p_endpoint text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = v_user;
  return found;
end;
$$;


--
-- Name: artifacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artifacts (
    job_id uuid NOT NULL,
    kind text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    data jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    attempt_id uuid,
    CONSTRAINT artifacts_data_check CHECK ((pg_column_size(data) < 8000000)),
    CONSTRAINT artifacts_kind_check CHECK ((kind = ANY (ARRAY['source'::text, 'transcript'::text, 'moments'::text, 'render_settings'::text, 'face_track'::text])))
);


--
-- Name: put_artifact(uuid, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.put_artifact(p_job_id uuid, p_attempt_id uuid, p_kind text, p_data jsonb) RETURNS public.artifacts
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_job public.jobs;
  v_artifact public.artifacts;
begin
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found or p_attempt_id is null or v_job.attempt_id is distinct from p_attempt_id
     or v_job.status not in ('running', 'done') then
    raise exception 'This processing attempt is no longer active.' using errcode = 'P0001';
  end if;
  select * into v_artifact from public.artifacts
  where job_id = p_job_id and kind = p_kind and attempt_id = p_attempt_id;
  if found then
    if v_artifact.data is distinct from p_data then
      raise exception 'This artifact was already saved with different content.' using errcode = '22023';
    end if;
    return v_artifact;
  end if;
  insert into public.artifacts(job_id, kind, version, data, attempt_id)
  select p_job_id, p_kind, coalesce(max(version), 0) + 1, p_data, p_attempt_id
  from public.artifacts where job_id = p_job_id and kind = p_kind
  returning * into v_artifact;
  return v_artifact;
end;
$$;


--
-- Name: put_editor_transcript(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.put_editor_transcript(p_clip_id uuid, p_body text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_json jsonb;
  v_hash text;
begin
  if p_body is null or octet_length(p_body) >= 524288 then
    raise exception 'This transcript is too large to save.' using errcode = '22023';
  end if;

  begin
    v_json := p_body::jsonb;
  exception when others then
    raise exception 'This transcript is not valid JSON.' using errcode = '22023';
  end;

  -- Hình dạng mà `resolveTranscript` của DS đọc thẳng bằng `JSON.parse`: một
  -- mảng đoạn, mỗi đoạn có `text` và mảng `words`. Sai hình dạng thì phụ đề
  -- rỗng, không lỗi nào — nên chặn ở đây.
  if jsonb_typeof(v_json) <> 'array' or exists (
    select 1 from jsonb_array_elements(v_json) as segment
    where jsonb_typeof(segment) <> 'object'
       or jsonb_typeof(segment -> 'text') is distinct from 'string'
       or jsonb_typeof(segment -> 'words') is distinct from 'array'
  ) then
    raise exception 'This transcript has an unexpected shape.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);

  v_hash := encode(sha256(convert_to(p_body, 'UTF8')), 'hex');

  insert into public.editor_transcripts (clip_id, hash, body)
  values (p_clip_id, v_hash, p_body)
  on conflict (clip_id, hash) do nothing;

  return v_hash;
end;
$$;


--
-- Name: queue_asset_transcript(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_asset_transcript(p_asset_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_asset public.media_assets;
  v_used numeric;
  v_status text;
begin
  select * into v_asset from public.media_assets where id = p_asset_id for update;
  if not found then return null; end if;
  if v_asset.transcript_status in ('queued', 'running', 'ready') then
    return v_asset.transcript_status;
  end if;
  if v_asset.status <> 'ready' or v_asset.storage_path not like 'media/%' then
    return v_asset.transcript_status;
  end if;
  if v_asset.has_audio is distinct from true or v_asset.duration is null or v_asset.duration < 0.5 then
    v_status := 'none';
  elsif v_asset.duration > public.captions_max_seconds() then
    v_status := 'skipped';
  else
    -- Lock per user so two uploads finishing together cannot both slip under the cap.
    perform public.lock_credit_owner(v_asset.user_id);
    select coalesce(sum(a.duration), 0) into v_used
    from public.tasks t join public.media_assets a on a.id = t.asset_id
    where t.user_id = v_asset.user_id and t.kind = 'transcribe_asset'
      and t.status in ('queued', 'running', 'done')
      and t.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
    if v_used + v_asset.duration > public.auto_transcript_daily_seconds() then
      v_status := 'skipped';
    else
      insert into public.tasks (user_id, kind, job_id, asset_id, payload, status, request_id)
      values (v_asset.user_id, 'transcribe_asset', v_asset.job_id, v_asset.id,
              jsonb_build_object('scope', 'file', 'auto', true, 'credits', 0), 'queued', gen_random_uuid());
      v_status := 'queued';
    end if;
  end if;
  update public.media_assets set transcript_status = v_status where id = v_asset.id;
  return v_status;
end;
$$;


--
-- Name: agent_turn_ratings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_turn_ratings (
    session_id uuid NOT NULL,
    turn_number integer NOT NULL,
    user_id uuid NOT NULL,
    rating text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_turn_ratings_rating_check CHECK ((rating = ANY (ARRAY['up'::text, 'down'::text]))),
    CONSTRAINT agent_turn_ratings_reason_check CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 300)))),
    CONSTRAINT agent_turn_ratings_turn_number_check CHECK ((turn_number >= 1))
);


--
-- Name: rate_agent_turn(uuid, integer, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rate_agent_turn(p_session uuid, p_turn integer, p_rating text, p_reason text DEFAULT NULL::text) RETURNS public.agent_turn_ratings
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.agent_turn_ratings;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_rating is not null and p_rating not in ('up', 'down') then
    raise exception 'A rating is up or down.' using errcode = '22023';
  end if;
  if v_reason is not null and char_length(v_reason) > 300 then
    raise exception 'Keep the reason under 300 characters.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.agent_turns t
    join public.agent_sessions s on s.id = t.session_id
    where s.id = p_session and s.user_id = v_user and t.number = p_turn
  ) then
    raise exception 'Answer not found.' using errcode = 'P0002';
  end if;
  if p_rating is null then
    delete from public.agent_turn_ratings where session_id = p_session and turn_number = p_turn returning * into v_row;
    return v_row;
  end if;
  insert into public.agent_turn_ratings (session_id, turn_number, user_id, rating, reason)
  values (p_session, p_turn, v_user, p_rating, v_reason)
  on conflict (session_id, turn_number)
  do update set rating = excluded.rating, reason = excluded.reason, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: rate_limit_hit(text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rate_limit_hit(p_bucket text, p_limit integer, p_window_seconds integer) RETURNS boolean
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
      or (p_bucket = 'composer-read' and p_limit = 30 and p_window_seconds = 86400);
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


--
-- Name: reclaim_expired_jobs(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reclaim_expired_jobs(p_max_attempts integer DEFAULT 3) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  r record;
  v_requeued int := 0;
  v_failed int := 0;
begin
  for r in
    select id, user_id, attempt, attempt_id
    from public.jobs
    where status = 'running' and attempt_id is not null and lease_until < now()
    order by lease_until
    limit 50
  loop
    if r.attempt < p_max_attempts then
      update public.jobs
      set status = 'queued', attempt_id = null, lease_until = null,
          heartbeat_at = null, call_id = null
      where id = r.id and status = 'running'
        and attempt_id = r.attempt_id and lease_until < now();
      if found then
        v_requeued := v_requeued + 1;
      end if;
    else
      perform public.lock_credit_owner(r.user_id);

      update public.jobs
      set status = 'failed',
          error = 'Processing was interrupted too many times.',
          finished_at = now(),
          lease_until = null
      where id = r.id and status = 'running'
        and attempt_id = r.attempt_id and lease_until < now();

      if found then
        perform public.credit_refund(r.user_id, 'job', r.id, 'Refund: job failed', r.id);
        v_failed := v_failed + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('requeued', v_requeued, 'failed', v_failed);
end;
$$;


--
-- Name: reclaim_expired_tasks(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reclaim_expired_tasks(p_max_attempts integer DEFAULT 3) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  r record;
  v_requeued int := 0;
  v_failed int := 0;
begin
  for r in
    select id, attempt, attempt_id, kind, asset_id
    from public.tasks
    where status = 'running' and attempt_id is not null and lease_until < now()
    order by lease_until
    limit 50
  loop
    if r.attempt < p_max_attempts then
      update public.tasks
      set status = 'queued', attempt_id = null, lease_until = null, heartbeat_at = null
      where id = r.id and status = 'running'
        and attempt_id = r.attempt_id and lease_until < now();
      if found then
        v_requeued := v_requeued + 1;
      end if;
    else
      update public.tasks
      set status = 'failed',
          -- The users of each kind see this sentence: "Rendering" only where something was rendered.
          error = case r.kind
            when 'render_document' then 'Rendering stopped unexpectedly. Please try again.'
            when 'render_stills' then 'Rendering stopped unexpectedly. Please try again.'
            when 'probe_media' then 'We could not check this file. Upload it again.'
            when 'generate' then 'Generation failed. Your credits were refunded.'
            when 'publish_media' then 'Preparing the post stopped unexpectedly. Please try again.'
            when 'capture_page' then 'Capturing the page stopped unexpectedly. Please try again.'
            when 'transcribe_media' then 'Making the captions stopped unexpectedly. Please try again.'
            when 'transcribe_asset' then 'Transcribing stopped unexpectedly. Please try again.'
            else 'This stopped unexpectedly. Please try again.'
          end,
          finished_at = now(),
          lease_until = null
      where id = r.id and status = 'running'
        and attempt_id = r.attempt_id and lease_until < now();
      if found then
        v_failed := v_failed + 1;
        -- probe_media has no status trigger: without this its asset stayed 'pending' with no error, forever.
        if r.kind = 'probe_media' and r.asset_id is not null then
          update public.media_assets set status = 'rejected', error = 'We could not check this file. Upload it again.'
          where id = r.asset_id and status = 'pending';
        end if;
      end if;
    end if;
  end loop;

  return jsonb_build_object('requeued', v_requeued, 'failed', v_failed);
end;
$$;


--
-- Name: recompute_plan(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.recompute_plan(p_user uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_plan text;
begin
  select s.plan into v_plan from public.creem_subscriptions s
   where s.user_id = p_user and s.status in ('active', 'trialing', 'scheduled_cancel', 'past_due')
   order by case s.plan when 'creator' then 2 else 1 end desc limit 1;
  update public.profiles set plan = coalesce(v_plan, 'free') where id = p_user;
  return coalesce(v_plan, 'free');
end;
$$;


--
-- Name: record_clip_storage_deletions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_clip_storage_deletions() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.purge_in_progress() then
    insert into public.storage_deletions (bucket, path, job_id)
    select 'clips', p, old.job_id
    from unnest(array[old.storage_path, old.preview_path]) as p
    where p is not null and p <> '' and p not like '%..%'
    on conflict (bucket, path) do nothing;
  end if;
  return old;
end;
$$;


--
-- Name: record_job_storage_deletions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_job_storage_deletions() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.purge_in_progress() then
    insert into public.storage_deletions (bucket, path, job_id, user_id)
    select source.bucket, source.path, old.id, old.user_id
    from (
      select coalesce(section.value->>'bucket', 'sources') as bucket, section.value->>'object' as path
        from jsonb_array_elements(
          case when jsonb_typeof(old.media_manifest->'sections') = 'array'
               then old.media_manifest->'sections' else '[]'::jsonb end) section
      union
      select coalesce(proxy.value->>'bucket', 'sources'), proxy.value->>'object'
        from jsonb_each(
          case when jsonb_typeof(old.media_manifest->'proxies') = 'object'
               then old.media_manifest->'proxies' else '{}'::jsonb end) proxy
      union
      select 'sources', substring(old.source_url from 11) where old.source_url like 'storage://%'
    ) as source
    where source.path is not null and source.path <> '' and source.path not like '%..%'
      and source.bucket in ('clips', 'sources', 'renders', 'media')
    on conflict (bucket, path) do nothing;
  end if;
  return old;
end;
$$;


--
-- Name: record_media_storage_deletions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_media_storage_deletions() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.purge_in_progress() and old.storage_path like 'media/%' then
    insert into public.storage_deletions (bucket, path, job_id, user_id)
    values ('media', substring(old.storage_path from 7), old.job_id, old.user_id)
    on conflict (bucket, path) do nothing;
  end if;
  return old;
end;
$$;


--
-- Name: record_signup_outcome(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_signup_outcome(p_user uuid, p_source text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.signup_outcomes (signup_day, channel, heard_from, free_scan, people_found, paid, deleted_as)
  select
    (coalesce(u.created_at, now()) at time zone 'utc')::date,
    public.first_touch_channel(p.first_touch),
    p.heard_from,
    exists (select 1 from public.cmo_runs r where r.user_id = p_user and r.kind = 'sales_scan' and r.status = 'done' and r.output->>'free' = 'true'),
    (select count(*)::integer from public.opportunities o where o.user_id = p_user),
    public.account_is_paid(p_user),
    p_source
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = p_user;
$$;


--
-- Name: record_task_storage_deletions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_task_storage_deletions() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare v_job uuid;
begin
  if public.purge_in_progress() then return old; end if;
  v_job := old.job_id;
  if v_job is null and old.clip_id is not null then
    select c.job_id into v_job from public.clips c where c.id = old.clip_id;
  end if;

  insert into public.storage_deletions (bucket, path, job_id, user_id)
  select source.bucket, source.path, v_job, old.user_id
  from (
    select coalesce(entry.value->>'bucket', 'renders') as bucket, entry.value->>'object' as path
      from jsonb_each(
        case when jsonb_typeof(old.output->'manifest'->'files') = 'object'
             then old.output->'manifest'->'files' else '{}'::jsonb end) entry
    union
    select coalesce(section.value->>'bucket', 'sources'), section.value->>'object'
      from jsonb_array_elements(
        case when jsonb_typeof(old.output->'manifest'->'sections') = 'array'
             then old.output->'manifest'->'sections' else '[]'::jsonb end) section
    union
    select 'renders', old.output_path
    union
    select coalesce(old.payload->>'bucket', 'exports'), old.payload->>'object'
      where old.kind in ('client_export', 'finalize', 'render_document', 'render_stills')
    union
    select 'exports', o.name from storage.objects o
     where old.kind = 'render_stills' and old.payload->>'still_prefix' ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
       and o.bucket_id = 'exports' and o.name like (old.payload->>'still_prefix') || '-%'
  ) as source
  where source.path is not null and source.path <> '' and source.path not like '%..%'
    and source.bucket in ('clips', 'sources', 'renders', 'media', 'exports')
  on conflict (bucket, path) do nothing;
  return old;
end;
$_$;


--
-- Name: refund_caption_translation(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_caption_translation(p_charge_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.caption_translations;
begin
  -- Called by the web server (service role) after its own LLM call failed. A user who could call it
  -- would refund a translation while the paid LLM call was still running.
  select * into v_row from public.caption_translations where id = p_charge_id for update;
  if not found or v_row.status <> 'charged' then
    return false;
  end if;
  update public.caption_translations set status = 'refunded' where id = v_row.id;
  perform public.credit_refund(v_row.user_id, 'caption_translation', v_row.id, 'Caption translation refund',
    (select job_id from public.clips where id = v_row.clip_id));
  return true;
end;
$$;


--
-- Name: refund_job(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_job(p_job_id uuid, p_reason text DEFAULT 'Refund: job failed'::text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
begin
  select user_id into v_user from public.jobs where id = p_job_id;
  if v_user is null then
    return 0;
  end if;

  perform public.lock_credit_owner(v_user);

  return public.credit_refund(v_user, 'job', p_job_id, p_reason, p_job_id);
end;
$$;


--
-- Name: refund_media_captions_from_task(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_media_captions_from_task() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_credits int := coalesce((new.payload ->> 'credits')::int, 0);
begin
  if new.kind = 'transcribe_media' and new.status in ('failed', 'cancelled')
     and old.status not in ('failed', 'cancelled', 'done') and v_credits > 0 then
    perform public.credit_refund(new.user_id, 'captions', new.id, 'Captions refund', new.job_id);
  end if;
  return new;
end;
$$;


--
-- Name: refund_stale_caption_translations(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_stale_caption_translations() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  for v_id in select id from public.caption_translations where status = 'charged' and created_at < now() - interval '15 minutes' loop
    if public.refund_caption_translation(v_id) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;


--
-- Name: refuse_email_signup(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_email_signup(event jsonb) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select case
    when event #>> '{user,app_metadata,provider}' = 'email'
      then jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'New accounts sign up with Google.'))
    else '{}'::jsonb
  end;
$$;


--
-- Name: media_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    job_id uuid NOT NULL,
    storage_path text NOT NULL,
    name text NOT NULL,
    duration numeric,
    width integer,
    height integer,
    status text DEFAULT 'pending'::text NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    words jsonb,
    has_audio boolean,
    transcript_status text DEFAULT 'none'::text NOT NULL,
    CONSTRAINT media_assets_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'rejected'::text]))),
    CONSTRAINT media_assets_transcript_status_check CHECK ((transcript_status = ANY (ARRAY['none'::text, 'queued'::text, 'running'::text, 'ready'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT media_assets_words_check CHECK (((words IS NULL) OR ((jsonb_typeof(words) = 'array'::text) AND (octet_length((words)::text) < 524288))))
);


--
-- Name: register_media_asset(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_media_asset(p_job_id uuid, p_storage_path text, p_name text) RETURNS public.media_assets
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare v_user uuid := public.require_user(); v_segments text[]; v_name text:=trim(coalesce(p_name,'')); v_count int; v_asset public.media_assets; v_object text;
begin
  perform 1 from public.jobs where id=p_job_id and user_id=v_user for update;
  if not found then raise exception 'Project not found.' using errcode='P0002'; end if;
  v_segments:=string_to_array(coalesce(p_storage_path,''),'/');
  if array_length(v_segments,1) is distinct from 4 or v_segments[1]<>'media' or v_segments[2]<>v_user::text or v_segments[3]<>p_job_id::text or v_segments[4]!~'^[0-9a-fA-F-]{36}\.[a-zA-Z0-9]{2,5}$'
    then raise exception 'That media file is no longer available. Please try again.' using errcode='22023'; end if;
  if v_name='' then raise exception 'This media file needs a name.' using errcode='22023'; end if;
  v_name:=left(v_name,200);
  select * into v_asset from public.media_assets where storage_path=p_storage_path and user_id=v_user and job_id=p_job_id;
  if found then return v_asset; end if;
  select count(*) into v_count from public.media_assets where job_id=p_job_id;
  if v_count>=50 then raise exception 'This project already has 50 media files.' using errcode='P0001'; end if;
  v_object:=substring(p_storage_path from 7);
  perform public.consume_upload_reservation('media',v_object,p_job_id);
  insert into public.media_assets(user_id,job_id,storage_path,name) values(v_user,p_job_id,p_storage_path,v_name)
    on conflict(storage_path) do nothing returning * into v_asset;
  if not found then select * into v_asset from public.media_assets where storage_path=p_storage_path and user_id=v_user and job_id=p_job_id; end if;
  if not found then raise exception 'That media file is no longer available. Please try again.' using errcode='22023'; end if;
  return v_asset;
end; $_$;


--
-- Name: register_media_asset(uuid, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_media_asset(p_job_id uuid, p_storage_path text, p_name text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_user uuid:=public.require_user(); v_asset public.media_assets; v_task public.tasks;
begin
  if p_request_id is null then raise exception 'Missing request id.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text||':'||p_request_id::text,1704));
  v_asset:=public.register_media_asset(p_job_id,p_storage_path,p_name);
  select * into v_task from public.tasks where asset_id=v_asset.id and kind='probe_media' order by created_at desc limit 1;
  if not found then
    perform 1 from public.tasks where request_id=p_request_id;
    if found then
      raise exception 'That request id was already used for a different media file.' using errcode='22023';
    end if;
    insert into public.tasks(user_id,kind,asset_id,job_id,request_id)
      values(v_user,'probe_media',v_asset.id,p_job_id,p_request_id) returning * into v_task;
  end if;
  if v_task.user_id is distinct from v_user or v_task.kind<>'probe_media' or v_task.asset_id is distinct from v_asset.id or v_task.job_id is distinct from p_job_id
    then raise exception 'That request id was already used for a different media file.' using errcode='22023'; end if;
  return jsonb_build_object('asset',to_jsonb(v_asset),'task_id',v_task.id);
end; $$;


--
-- Name: reject_credit_ledger_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_credit_ledger_change() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if tg_op = 'UPDATE'
     and pg_trigger_depth() > 1
     and old.user_id is not null
     and new.user_id is null
     and new.id is not distinct from old.id
     and new.delta is not distinct from old.delta
     and new.reason is not distinct from old.reason
     and new.job_id is not distinct from old.job_id
     and new.external_id is not distinct from old.external_id
     and new.created_at is not distinct from old.created_at
     and not exists(select 1 from auth.users where id = old.user_id) then
    return new;
  end if;
  raise exception 'Credit ledger entries cannot be changed or deleted.' using errcode = '55000';
end;
$$;


--
-- Name: release_rate_limit(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_rate_limit(p_bucket text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  return public.release_rate_limit_for(public.require_user(), p_bucket, now());
end;
$$;


--
-- Name: release_rate_limit_for(uuid, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_rate_limit_for(p_user_id uuid, p_bucket text, p_at timestamp with time zone) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_window_seconds int;
  v_window_start timestamptz;
begin
  if p_user_id is null or p_bucket not in ('preview', 'export') or p_at is null then
    raise exception 'Invalid rate limit release.' using errcode = '22023';
  end if;
  v_window_seconds := 86400;
  v_window_start := to_timestamp(
    floor(extract(epoch from p_at) / v_window_seconds) * v_window_seconds
  );
  update public.rate_limits
  set count = greatest(count - 1, 0)
  where user_id = p_user_id
    and bucket = p_bucket
    and window_start = v_window_start
    and count > 0;
  return found;
end;
$$;


--
-- Name: remove_video_pack_leftovers(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_video_pack_leftovers() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rows int;
begin
  perform public.refund_job(j.id, 'Refund: video packs were removed')
  from public.jobs j
  where j.status in ('queued', 'running')
    and not exists (select 1 from public.projects p where p.job_id = j.id);
  delete from public.jobs j
  where not exists (select 1 from public.projects p where p.job_id = j.id);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;


--
-- Name: rename_blank_edit(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rename_blank_edit(p_clip_id uuid, p_name text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_clip public.clips;
begin
  if v_name = '' then
    raise exception 'Give the edit a name.' using errcode = '22023';
  end if;
  v_clip := public.owned_clip(p_clip_id, v_user);
  if v_clip.kind not in ('blank', 'slideshow') then
    raise exception 'Only edits started from a blank canvas can be renamed here.' using errcode = '22023';
  end if;
  update public.clips set hook = v_name where id = v_clip.id;
  -- A post image edit lives in the job of the video it was cut from: its name must not rename the founder's upload.
  if not exists (select 1 from public.clips where job_id = v_clip.job_id and id <> v_clip.id) then
    update public.jobs set title = v_name where id = v_clip.job_id;
  end if;
  return v_name;
end;
$$;


--
-- Name: rename_project(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rename_project(p_job_id uuid, p_name text) RETURNS public.jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_name text := trim(coalesce(p_name, ''));
  v_job public.jobs;
begin
  if v_name = '' then
    raise exception 'Name this project before saving it.' using errcode = '22023';
  end if;
  if char_length(v_name) > 120 then
    raise exception 'Keep the project name under 120 characters.' using errcode = '22023';
  end if;

  update public.jobs set name = v_name
  where id = p_job_id and user_id = v_user
  returning * into v_job;

  if not found then
    raise exception 'Project not found.' using errcode = 'P0002';
  end if;
  return v_job;
end;
$$;


--
-- Name: reply_url_clean(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reply_url_clean(p_platform text, p_url text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select case
    -- HN's only form is `?id=`; a Facebook comment link names the comment in its query (`?comment_id=`).
    when p_platform in ('hn', 'facebook') then btrim(coalesce(p_url, ''))
    when p_platform = 'threads' then regexp_replace(
      rtrim(regexp_replace(btrim(coalesce(p_url, '')), '[?#].*$', ''), '/'),
      '^https://(www\.)?threads\.(com|net)/', 'https://www.threads.com/', 'i')
    else rtrim(regexp_replace(btrim(coalesce(p_url, '')), '[?#].*$', ''), '/')
  end;
$_$;


--
-- Name: reply_url_fits(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reply_url_fits(p_platform text, p_thread text, p_url text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select char_length(p_url) <= 500 and p_url !~ '\s' and case p_platform
    when 'reddit' then p_url ~* '^https://(www\.|old\.|new\.|m\.)?reddit\.com/r/'
      and (
        -- A comment or post link: the same subreddit and post id as the thread.
        coalesce(lower(substring(p_url from '(?i)/r/[^/]+/comments/[a-z0-9]+'))
          = lower(substring(p_thread from '(?i)/r/[^/]+/comments/[a-z0-9]+')), false)
        -- A phone share link names no post: it must at least be in the thread's subreddit.
        or (p_url ~* '^https://(www\.)?reddit\.com/r/[^/]+/s/[A-Za-z0-9]+$'
            and coalesce(lower(substring(p_url from '(?i)/r/[^/]+/')) = lower(substring(p_thread from '(?i)/r/[^/]+/')), false))
      )
    when 'hn' then p_url ~ '^https://news\.ycombinator\.com/item\?id=[0-9]{1,12}$'
    when 'facebook' then p_url ~ '^https://www\.facebook\.com/groups/'
      and split_part(regexp_replace(p_url, '^https://www\.facebook\.com/groups/', ''), '/', 1)
        = split_part(regexp_replace(p_thread, '^https://www\.facebook\.com/groups/', ''), '/', 1)
    when 'threads' then p_url ~ '^https://www\.threads\.com/@[A-Za-z0-9._]{1,30}/post/[A-Za-z0-9_-]{1,40}$'
    else false
  end;
$_$;


--
-- Name: repurpose_post(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.repurpose_post(p_item uuid, p_platform text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_item public.content_items;
  v_run public.cmo_runs;
begin
  select * into v_item from public.content_items where id = p_item and user_id = v_user and department = 'post';
  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_item.status not in ('in_review', 'approved') then
    raise exception 'This post can no longer be rewritten.' using errcode = 'P0001';
  end if;
  if public.thread_valid(v_item.body) then
    raise exception 'A thread cannot be rewritten for another platform.' using errcode = 'P0001';
  end if;
  if coalesce(btrim(v_item.body->>'text'), '') = '' then
    raise exception 'This post has no text to rewrite.' using errcode = 'P0001';
  end if;
  if p_platform is null or public.platform_profile(p_platform)->>'kind' is distinct from 'post'
     or not (p_platform = any (public.post_variant_platforms(v_item))) then
    raise exception 'This post does not go to that platform.' using errcode = '22023';
  end if;
  v_run := public.cmo_enqueue(v_user, 'repurpose_post', jsonb_build_object('item_id', v_item.id, 'platform', p_platform));
  return jsonb_build_object('run_id', v_run.id, 'status', v_run.status, 'credits', v_run.credits, 'item_id', v_item.id,
    'platform', p_platform);
end;
$$;


--
-- Name: request_document_export(uuid, uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_document_export(p_clip_id uuid, p_revision_id uuid, p_request_id uuid, p_resolution integer DEFAULT 1080) RETURNS public.tasks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_plan text;
  v_quota record;
  v_revision public.editor_revisions;
  v_manifest jsonb;
  v_job_id uuid;
  v_task public.tasks;
  v_task_id uuid := gen_random_uuid();
  v_object text;
begin
  if p_request_id is null then
    raise exception 'Missing request id.' using errcode = '22023';
  end if;
  if p_resolution is null or p_resolution not in (720, 1080) then
    raise exception 'Choose 720p or 1080p.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);
  select r.* into v_revision
  from public.editor_revisions r
  where r.id = p_revision_id and r.clip_id = p_clip_id;
  if not found then
    raise exception 'Save the project before exporting it.' using errcode = 'P0002';
  end if;
  select c.job_id into v_job_id from public.clips c where c.id = p_clip_id;
  select p.manifest into v_manifest from public.editor_projects p where p.clip_id = p_clip_id;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 1701));
  select * into v_task from public.tasks where request_id = p_request_id;
  if found then
    if v_task.user_id is distinct from v_user
       or v_task.kind <> 'render_document'
       or v_task.clip_id is distinct from p_clip_id
       or v_task.editor_revision_id is distinct from p_revision_id then
      raise exception 'This export request was already used for another clip or revision.'
        using errcode = '22023';
    end if;
    return v_task;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 1702));
  if (select count(*) from public.tasks
      where user_id = v_user
        and kind in ('preview', 'export', 'client_export', 'finalize', 'render_document', 'render_stills')
        and status in ('awaiting_upload', 'queued', 'running')) >= 20 then
    raise exception 'You already have 20 previews or exports in progress. Please wait for one to finish.'
      using errcode = 'P0001';
  end if;

  -- Renders OpenCMO orders itself (its Studio squads) do not spend the founder's daily exports; the cap above holds.
  if not public.studio_brain_call() then
    select coalesce(plan, 'free') into v_plan
    from public.profiles where id = v_user;
    select * into v_quota from public.plan_quota(v_plan);
    if not public.rate_limit_hit('export', v_quota.exports_per_day, 86400) then
      raise exception 'You have reached today''s limit for this plan.' using errcode = 'P0001';
    end if;
  end if;

  v_object := v_user::text || '/' || p_clip_id::text || '/' || v_task_id::text || '.mp4';
  insert into public.tasks(
    id, user_id, kind, clip_id, editor_revision_id, settings_hash, job_id,
    payload, status, request_id
  ) values (
    v_task_id, v_user, 'render_document', p_clip_id, p_revision_id,
    v_revision.source_hash, v_job_id,
    jsonb_build_object(
      'bucket', 'exports',
      'object', v_object,
      'editor_revision_id', p_revision_id,
      'source_hash', v_revision.source_hash,
      'resolution', p_resolution,
      'manifest', coalesce(v_manifest, '{"version":1,"folders":[],"assets":[]}'::jsonb)
    ),
    'queued', p_request_id
  )
  on conflict do nothing
  returning * into v_task;

  if not found then
    select * into v_task from public.tasks where request_id = p_request_id;
  end if;
  if not found then
    raise exception 'Could not start the export. Please try again.' using errcode = 'P0001';
  end if;
  if v_task.user_id is distinct from v_user
     or v_task.kind <> 'render_document'
     or v_task.clip_id is distinct from p_clip_id
     or v_task.editor_revision_id is distinct from p_revision_id then
    raise exception 'This request id was already used for something else.' using errcode = '22023';
  end if;
  return v_task;
end;
$$;


--
-- Name: request_media_captions(uuid, uuid, numeric, numeric, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_media_captions(p_clip_id uuid, p_media_id uuid, p_source_in numeric DEFAULT 0, p_source_out numeric DEFAULT NULL::numeric, p_request_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_clip public.clips;
  v_asset public.media_assets;
  v_in numeric;
  v_out numeric;
  v_credits int;
  v_task public.tasks;
  v_body text;
  v_hash text;
begin
  v_clip := public.owned_clip(p_clip_id, v_user);
  select * into v_asset from public.media_assets
  where id = p_media_id and user_id = v_user and job_id = v_clip.job_id
    and status <> 'rejected' and storage_path like 'media/%';
  if not found then
    raise exception 'This file is not stored with this project. Wait for it to finish uploading.' using errcode = 'P0002';
  end if;
  -- The library says "synced" as soon as the upload ends, before the worker has measured the
  -- file: the client sees "still being processed" (409), waits and calls again.
  if v_asset.status <> 'ready' then
    raise exception 'This file is still being processed. Try again in a moment.' using errcode = 'P0001';
  end if;
  if v_asset.duration is null or v_asset.duration <= 0 then
    raise exception 'This file has no audio to caption.' using errcode = '22023';
  end if;

  v_in := greatest(0, coalesce(p_source_in, 0));
  v_out := least(v_asset.duration, coalesce(p_source_out, v_asset.duration));
  if v_out - v_in < 0.5 then
    raise exception 'Choose a longer part of the file to caption.' using errcode = '22023';
  end if;

  if p_request_id is not null then
    select * into v_task from public.tasks where request_id = p_request_id and user_id = v_user;
    if found then
      return jsonb_build_object('task_id', v_task.id, 'credits', (v_task.payload ->> 'credits')::int);
    end if;
  end if;

  -- Reuse: the file's own transcript, sliced to this window, for free.
  select body into v_body from public.media_transcripts where asset_id = v_asset.id;
  if v_body is not null then
    v_hash := public.store_transcript_slice(p_clip_id, v_body::jsonb, v_in, v_out);
    insert into public.tasks (user_id, kind, clip_id, job_id, asset_id, payload, status, request_id,
                              started_at, finished_at, output)
    values (v_user, 'transcribe_media', p_clip_id, v_clip.job_id, p_media_id,
            jsonb_build_object('source_in', v_in, 'source_out', v_out, 'credits', 0, 'reused', true),
            'done', coalesce(p_request_id, gen_random_uuid()), now(), now(),
            jsonb_build_object('hash', v_hash, 'src', 'assets/transcripts/' || v_hash || '.json'))
    returning * into v_task;
    return jsonb_build_object('task_id', v_task.id, 'credits', 0);
  end if;

  if v_out - v_in > public.captions_max_seconds() then
    raise exception 'Captions work on up to % minutes at a time. Trim the clip first.', public.captions_max_seconds() / 60
      using errcode = '22023';
  end if;
  v_credits := public.captions_credits(v_out - v_in);

  perform public.lock_credit_owner(v_user);
  select * into v_task from public.tasks
  where user_id = v_user and kind = 'transcribe_media' and clip_id = p_clip_id and asset_id = p_media_id
    and status in ('queued', 'running')
    and (payload ->> 'source_in')::numeric = v_in and (payload ->> 'source_out')::numeric = v_out
  limit 1;
  if found then
    return jsonb_build_object('task_id', v_task.id, 'credits', (v_task.payload ->> 'credits')::int);
  end if;

  if public.credit_balance(v_user) < v_credits then
    raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
      v_credits, public.credit_balance(v_user) using errcode = 'P0001';
  end if;
  insert into public.tasks (user_id, kind, clip_id, job_id, asset_id, payload, status, request_id)
  values (v_user, 'transcribe_media', p_clip_id, v_clip.job_id, p_media_id,
          jsonb_build_object('source_in', v_in, 'source_out', v_out, 'credits', v_credits),
          'queued', coalesce(p_request_id, gen_random_uuid()))
  returning * into v_task;
  perform public.credit_hold(v_user, 'captions', v_task.id, v_credits, 'Captions', v_clip.job_id);
  return jsonb_build_object('task_id', v_task.id, 'credits', v_credits);
end;
$$;


--
-- Name: request_media_transcript(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_media_transcript(p_media_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_asset public.media_assets;
begin
  select * into v_asset from public.media_assets
  where id = p_media_id and user_id = v_user and status <> 'rejected' and storage_path like 'media/%';
  if not found then
    raise exception 'This file is not stored with this project. Wait for it to finish uploading.' using errcode = 'P0002';
  end if;
  if v_asset.transcript_status = 'failed' then
    update public.media_assets set transcript_status = 'none' where id = v_asset.id;
  end if;
  return public.queue_asset_transcript(v_asset.id);
end;
$$;


--
-- Name: require_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.require_user() RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Not signed in.' using errcode = '28000';
  end if;
  return v_user;
end;
$$;


--
-- Name: reserve_upload(text, text, bigint, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_upload(p_bucket text, p_object_name text, p_size bigint, p_content_type text, p_project_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
declare
  v_user uuid := public.require_user();
  v_plan text;
  v_limits record;
  v_bytes bigint;
  v_objects bigint;
  v_existing public.upload_reservations;
  v_row public.upload_reservations;
  v_parts text[] := string_to_array(coalesce(p_object_name, ''), '/');
begin
  -- A photo of a text post (20270121040000): a JPEG or PNG of 10 MB at most, under a post of the founder's that is in
  -- review or approved. Photo posts were deleted in wave 4b.
  if p_bucket = 'photos' then
    if p_size is null or p_size <= 0 or p_size > 10485760
       or coalesce(p_content_type, '') not in ('image/jpeg', 'image/png', 'image/webp') then
      raise exception 'Use a JPEG, PNG or WebP photo of 10 MB at most.' using errcode = '22023';
    end if;
    if p_project_id is null or array_length(v_parts, 1) <> 3 or v_parts[1] is distinct from v_user::text
       or v_parts[2] is distinct from p_project_id::text
       or not exists (select 1 from public.content_items where id = p_project_id and user_id = v_user
                        and department = 'post' and status in ('in_review', 'approved')) then
      raise exception 'Post not found.' using errcode = 'P0002';
    end if;
    -- A text post's photos go to every platform of its slot, and Threads and LinkedIn do not take WebP.
    if p_content_type = 'image/webp' then
      raise exception 'Use a JPEG or PNG photo: Threads and LinkedIn do not take WebP.' using errcode = '22023';
    end if;
    -- The post is in the path; `upload_reservations.project_id` points at jobs, so the reservation names none.
    p_project_id := null;
  elsif p_bucket not in ('sources', 'media', 'exports') or p_size is null or p_size <= 0
     or p_size > 2147483648 or coalesce(p_content_type, '') not like 'video/%' then
    raise exception 'That video cannot be uploaded.' using errcode = '22023';
  end if;
  if v_parts[1] is distinct from v_user::text
     or (p_bucket = 'sources' and array_length(v_parts, 1) <> 2)
     or (p_bucket in ('media', 'exports') and array_length(v_parts, 1) <> 3) then
    raise exception 'Invalid upload path.' using errcode = '22023';
  end if;
  if p_bucket = 'sources' and p_project_id is not null then
    raise exception 'A source upload cannot belong to an existing project.' using errcode = '22023';
  end if;
  if p_bucket = 'media' and (
    p_project_id is null or v_parts[2] is distinct from p_project_id::text or
    not exists(select 1 from public.jobs where id = p_project_id and user_id = v_user)
  ) then
    raise exception 'Project not found.' using errcode = 'P0002';
  end if;
  if p_bucket = 'exports' and (
    p_project_id is null or not exists(
      select 1 from public.clips c
      join public.jobs j on j.id = c.job_id
      where c.id::text = v_parts[2]
        and c.job_id = p_project_id
        and j.user_id = v_user
        and j.purging_at is null
    )
  ) then
    raise exception 'Clip not found.' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':upload', 1703));
  delete from public.upload_reservations
    where user_id = v_user and status = 'reserved' and expires_at <= now();

  select * into v_existing from public.upload_reservations
    where bucket = p_bucket and object_name = p_object_name;
  if found then
    if v_existing.user_id = v_user and v_existing.declared_size = p_size
       and v_existing.content_type = p_content_type
       and v_existing.project_id is not distinct from p_project_id
       and v_existing.status = 'reserved' and v_existing.expires_at > now() then
      return jsonb_build_object('bucket', v_existing.bucket, 'object_name', v_existing.object_name,
        'expires_at', v_existing.expires_at);
    end if;
    raise exception 'That upload path is already in use.' using errcode = '22023';
  end if;

  select coalesce(plan, 'free') into v_plan from public.profiles where id = v_user;
  select * into v_limits from public.plan_usage_limits(v_plan);
  select coalesce(sum(coalesce((o.metadata->>'size')::bigint, 0)), 0), count(*)
    into v_bytes, v_objects
    from storage.objects o
    where o.bucket_id in ('sources', 'media', 'exports', 'photos')
      and (storage.foldername(o.name))[1] = v_user::text;
  select v_bytes + coalesce(sum(r.declared_size), 0), v_objects + count(*)
    into v_bytes, v_objects
    from public.upload_reservations r
    where r.user_id = v_user and r.status = 'reserved' and r.expires_at > now()
      and not exists(select 1 from storage.objects o where o.bucket_id = r.bucket and o.name = r.object_name);
  if v_bytes + p_size > v_limits.stored_bytes or v_objects + 1 > v_limits.stored_objects then
    raise exception 'You have reached your storage limit for this plan.' using errcode = 'P0001';
  end if;

  insert into public.upload_reservations(user_id, bucket, object_name, declared_size, content_type, project_id)
    values(v_user, p_bucket, p_object_name, p_size, p_content_type, p_project_id)
    returning * into v_row;
  return jsonb_build_object('bucket', v_row.bucket, 'object_name', v_row.object_name,
    'expires_at', v_row.expires_at);
end;
$$;


--
-- Name: reset_editor_project(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reset_editor_project(p_clip_id uuid, p_expected_version integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.editor_projects;
begin
  perform public.owned_clip(p_clip_id, v_user);

  select p.* into v_row
  from public.editor_projects p
  where p.clip_id = p_clip_id
  for update;

  if not found then
    raise exception 'This clip has no editor project yet.' using errcode = 'P0002';
  end if;
  if v_row.generated_document is null then
    raise exception 'This project has no original version to go back to.' using errcode = '22023';
  end if;
  if v_row.version is distinct from p_expected_version then
    raise exception 'This clip was changed in another tab.'
      using errcode = 'P0409', detail = public.editor_json(p_clip_id)::text;
  end if;

  update public.editor_projects
  set document = v_row.generated_document,
      version = v_row.version + 1,
      updated_at = now()
  where clip_id = p_clip_id
    and document is distinct from v_row.generated_document;

  return public.editor_json(p_clip_id);
end;
$$;


--
-- Name: retry_job(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.retry_job(p_job_id uuid) RETURNS public.jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_hold int := public.job_hold_credits();
  v_spent int;
  v_balance int;
  v_status public.job_status;
  v_job public.jobs;
begin
  -- Khoá hồ sơ TRƯỚC khi đọc số dư, đúng thứ tự của `create_job`: hai tab bấm
  -- Retry cùng lúc không được tiêu quá số dư.
  perform 1 from public.profiles where id = v_user for update;

  -- Same caps as create_upload_edit: the route's limit alone is skipped by calling this RPC directly.
  if (select count(*) from public.jobs
      where user_id = v_user and status in ('queued', 'running') and purging_at is null) >= 3
  then
    raise exception 'You already have 3 projects in progress. Please wait for one to finish.'
      using errcode = 'P0001';
  end if;
  if not public.rate_limit_hit('retry', 20, 3600) then
    raise exception 'Too many retries. Please wait a while and try again.'
      using errcode = 'P0001';
  end if;

  select status into v_status
  from public.jobs
  where id = p_job_id and user_id = v_user and purging_at is null
  for update;

  if not found then
    raise exception 'Project not found.' using errcode = 'P0002';
  end if;
  if v_status not in ('failed', 'cancelled') then
    raise exception 'Only a failed project can be run again.' using errcode = '22023';
  end if;

  -- Lần chạy trước có thể đã được hoàn credit (`finalize_job_failure`). Giữ lại
  -- đúng phần còn thiếu để một job không bao giờ bị tính tiền hai lần.
  v_spent := public.job_credits_spent(p_job_id);
  if v_spent < v_hold then
    v_balance := public.credit_balance(v_user);

    if v_balance < v_hold - v_spent then
      raise exception 'Not enough credits: % needed, % left. Top up on the Credits page.',
        v_hold - v_spent, v_balance using errcode = 'P0001';
    end if;

    perform public.credit_hold(v_user, 'job', p_job_id, v_hold - v_spent, 'Hold for retry', p_job_id);
  end if;

  update public.jobs
  set status = 'queued',
      stage = 'queued',
      error = null,
      finished_at = null,
      -- attempt_id để null: worker của lần chạy cũ (nếu còn sống) ghi bằng
      -- attempt_id cũ sẽ bị mọi RPC có fence từ chối.
      attempt_id = null,
      lease_until = null,
      heartbeat_at = null,
      attempt_started_at = now(),
      call_id = null,
      attempt = 0
  where id = p_job_id
  returning * into v_job;

  return v_job;
end;
$$;


--
-- Name: revoke_api_key(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_api_key(p_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  update public.api_keys set revoked_at = now()
  where id = p_id and user_id = v_user and revoked_at is null;
  return found;
end;
$$;


--
-- Name: sales_ban_risk(text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sales_ban_risk(p_text text, p_sales boolean) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case
    when p_text is null or not (p_sales or p_text ~* '(reddit|subreddit|hacker news|repl(y|ies)|comments?|sales)') then null
    else (select case
      when t ~* '(add|include|put|drop|share|paste|insert|post)[^.!?]{0,40}(links?|urls?|websites?|https?:)'
        then 'Replies never carry a link: most communities remove them and ban the account. Write the rule without the link.'
      when t ~* '((official|company|brand)[^.!?]{0,20}(account|page|team|representative)|on behalf of (the|our|my) (company|team|brand))'
        then 'Replies come from you, a person, never as an official or company account. Write the rule without that.'
      when t ~* '((long|longer|detailed|full)[^.!?]{0,30}(pitch|promo|promotion|advert)|always (promote|pitch|sell|advertise)|(promote|pitch|sell|advertise)[^.!?]{0,30}(every|each|all) (repl|comment|thread))'
        then 'Long or constant promotion gets an account banned. Replies help first and name the product at most once.'
      when t ~* '(same (reply|comment|message|answer|text)[^.!?]{0,40}(every|each|all|many|multiple|several)|(copy|paste|reuse|repeat)[^.!?]{0,30}(repl|comment|answer)[^.!?]{0,30}(every|each|all|many|multiple|several|across))'
        then 'The same reply in many threads reads as spam and gets the account banned. Each reply is written for its thread.'
      end
      from (select regexp_replace(p_text, '(never|n[''’]t|not|avoid|stop|no)\s+(add|include|put|drop|share|paste|insert|post|reply|answer|write|use|promote|pitch|sell|advertise|copy|reuse|repeat|comment)[^.!?,;]*', '', 'gi') as t) asked)
  end
$$;


--
-- Name: sales_mention_count(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sales_mention_count() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select public.sales_mention_count_for(public.require_user()) $$;


--
-- Name: sales_mention_count_for(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sales_mention_count_for(p_user uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select count(*) filter (where mentioned_product)::integer from (
    select mentioned_product from public.cmo_draft_outcomes
    where user_id = p_user and department = 'sales' and action = 'replied'
    order by decided_at desc limit 10) last_ten
$$;


--
-- Name: sales_rules_backfill(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sales_rules_backfill() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules integer;
  v_opps integer;
begin
  update public.subreddit_rules set verdict = case verdict when 'mention_ok' then 'safe' else 'no_product_mention' end
  where verdict in ('mention_ok', 'help_only');
  get diagnostics v_rules = row_count;
  update public.opportunities set rule = case rule when 'mention_ok' then 'safe' else 'no_product_mention' end
  where rule in ('mention_ok', 'help_only');
  get diagnostics v_opps = row_count;
  return v_rules + v_opps;
end;
$$;


--
-- Name: sales_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_settings (
    user_id uuid NOT NULL,
    excluded_subreddits text[] DEFAULT '{}'::text[] NOT NULL,
    co_occurrence jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    platforms text[] DEFAULT '{reddit,hn,facebook,threads}'::text[] NOT NULL,
    cadence text DEFAULT 'mwf'::text NOT NULL,
    CONSTRAINT sales_settings_cadence_check CHECK ((cadence = ANY (ARRAY['mwf'::text, 'weekdays'::text, 'monday'::text]))),
    CONSTRAINT sales_settings_co_occurrence_check CHECK (((jsonb_typeof(co_occurrence) = 'array'::text) AND (jsonb_array_length(co_occurrence) <= 20) AND (octet_length((co_occurrence)::text) <= 4096))),
    CONSTRAINT sales_settings_excluded_subreddits_check CHECK ((cardinality(excluded_subreddits) <= 50)),
    CONSTRAINT sales_settings_platforms_check CHECK ((((cardinality(platforms) >= 1) AND (cardinality(platforms) <= 4)) AND (platforms <@ ARRAY['reddit'::text, 'hn'::text, 'facebook'::text, 'threads'::text])))
);


--
-- Name: sales_settings_save(text[], jsonb, text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sales_settings_save(p_excluded text[], p_pairs jsonb, p_platforms text[] DEFAULT NULL::text[], p_cadence text DEFAULT NULL::text) RETURNS public.sales_settings
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := public.require_user();
  v_excluded text[];
  v_pairs jsonb;
  v_all constant text[] := array['reddit', 'hn', 'facebook', 'threads'];
  v_platforms text[];
  v_row public.sales_settings;
begin
  select coalesce(array_agg(distinct n order by n), '{}') into v_excluded
  from (select regexp_replace(lower(btrim(e)), '^/?r/', '') as n from unnest(coalesce(p_excluded, '{}')) e) s
  where n <> '';
  if cardinality(v_excluded) > 50 then
    raise exception 'Exclude at most 50 subreddits.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_excluded) n where n !~ '^[a-z0-9_]{2,21}$') then
    raise exception 'A subreddit name has 2 to 21 letters, digits or underscores.' using errcode = '22023';
  end if;
  if p_pairs is null or jsonb_typeof(p_pairs) <> 'array' then
    raise exception 'Term pairs must be a list.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_pairs) > 20 then
    raise exception 'Add at most 20 term pairs.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_pairs) p
             where jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2
               or jsonb_typeof(p->0) <> 'string' or jsonb_typeof(p->1) <> 'string') then
    raise exception 'Each pair has exactly two terms.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(a, b)), '[]'::jsonb) into v_pairs
  from (select lower(btrim(p->>0)) as a, lower(btrim(p->>1)) as b from jsonb_array_elements(p_pairs) p) s;
  if exists (select 1 from jsonb_array_elements(v_pairs) p
             where char_length(p->>0) not between 1 and 60 or char_length(p->>1) not between 1 and 60 or p->>0 = p->>1) then
    raise exception 'Each term has 1 to 60 characters, and the two terms of a pair differ.' using errcode = '22023';
  end if;
  -- Null keeps what is saved (an old client, or a form that does not show the switches). The list order is the app's
  -- (`SALES_PLATFORMS`), so the screen and the scan read the same order back.
  if p_platforms is not null then
    select coalesce(array_agg(p order by array_position(v_all, p)), '{}') into v_platforms
    from (select distinct lower(btrim(e)) as p from unnest(p_platforms) e) s;
    if cardinality(v_platforms) = 0 then
      raise exception 'Keep at least one place for Sales to look.' using errcode = '22023';
    end if;
    if not v_platforms <@ v_all then
      raise exception 'Sales can look on Reddit, Hacker News, Facebook groups and Threads.' using errcode = '22023';
    end if;
  end if;
  -- Null keeps the saved cadence, as with the platforms.
  if p_cadence is not null and p_cadence not in ('mwf', 'weekdays', 'monday') then
    raise exception 'Scan on Monday, Wednesday and Friday, on weekdays, or on Mondays.' using errcode = '22023';
  end if;
  insert into public.sales_settings (user_id, excluded_subreddits, co_occurrence, platforms, cadence, updated_at)
  values (v_user, v_excluded, v_pairs, coalesce(v_platforms, v_all), coalesce(p_cadence, 'mwf'), now())
  on conflict (user_id) do update
    set excluded_subreddits = excluded.excluded_subreddits, co_occurrence = excluded.co_occurrence,
        platforms = coalesce(v_platforms, public.sales_settings.platforms),
        cadence = coalesce(p_cadence, public.sales_settings.cadence), updated_at = now()
  returning * into v_row;
  return v_row;
end;
$_$;


--
-- Name: save_autopilot(text[], smallint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_autopilot(p_platforms text[], p_hours smallint) RETURNS TABLE(autopilot_platforms text[], autopilot_hours smallint, autopilot_note text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_platforms text[] := coalesce((select array_agg(distinct p order by p) from unnest(coalesce(p_platforms, '{}')) p), '{}');
  v_platform text;
begin
  if p_hours is null or p_hours not in (6, 12, 24) then
    raise exception 'Choose 6, 12 or 24 hours.' using errcode = '22023';
  end if;
  if not (v_platforms <@ array['x', 'threads', 'linkedin']::text[]) then
    raise exception 'Posts go out on their own on X, Threads and LinkedIn only.' using errcode = '22023';
  end if;
  if cardinality(v_platforms) > 0 and coalesce((select plan not in ('starter', 'creator') from public.profiles where id = v_user), true) then
    perform public.cmo_plan_required();
  end if;
  foreach v_platform in array v_platforms loop
    if not exists (select 1 from public.social_accounts a
                   where a.user_id = v_user and a.platform = v_platform and a.status = 'connected') then
      raise exception 'Connect your % account first.', public.schedule_platform_label(v_platform) using errcode = 'P0001';
    end if;
  end loop;
  update public.profiles p
  set autopilot_platforms = v_platforms, autopilot_hours = p_hours, autopilot_note = null
  where p.id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  update public.approvals a set auto_at = null
  where a.user_id = v_user and a.status in ('waiting', 'held') and a.auto_at is not null
    and not (a.snapshot->'proposed'->>'platform' = any (v_platforms));
  return query select p.autopilot_platforms, p.autopilot_hours, p.autopilot_note from public.profiles p where p.id = v_user;
end;
$$;


--
-- Name: brand_kits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_kits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    kit jsonb NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT brand_kits_kit_check CHECK (((jsonb_typeof(kit) = 'object'::text) AND (octet_length((kit)::text) <= 16384))),
    CONSTRAINT brand_kits_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60)))
);


--
-- Name: save_brand_kit(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_brand_kit(p_id uuid, p_name text, p_kit jsonb) RETURNS public.brand_kits
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_name text := btrim(coalesce(p_name, ''));
  v_row public.brand_kits;
begin
  if v_name = '' then
    raise exception 'Name this brand kit before saving it.' using errcode = '22023';
  end if;
  if char_length(v_name) > 60 then
    raise exception 'Keep the brand kit name under 60 characters.' using errcode = '22023';
  end if;
  if octet_length(coalesce(p_kit::text, '')) > 16384 then
    raise exception 'This brand kit is too large.' using errcode = '22023';
  end if;
  perform public.brand_check_kit(v_user, p_kit);

  begin
    if p_id is null then
      perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':brand', 1708));
      if (select count(*) from public.brand_kits where user_id = v_user) >= 20 then
        raise exception 'You can keep up to 20 brand kits.' using errcode = 'P0001';
      end if;
      -- Kit đầu tiên tự thành mặc định: tạo xong là clip mới dùng ngay.
      insert into public.brand_kits (user_id, name, kit, is_default)
      values (v_user, v_name, p_kit, not exists(select 1 from public.brand_kits where user_id = v_user))
      returning * into v_row;
    else
      update public.brand_kits set name = v_name, kit = p_kit, updated_at = now()
      where id = p_id and user_id = v_user
      returning * into v_row;
      if not found then
        raise exception 'Brand kit not found.' using errcode = 'P0002';
      end if;
    end if;
  exception when unique_violation then
    raise exception 'A brand kit with this name already exists.' using errcode = '23505';
  end;
  return v_row;
end;
$$;


--
-- Name: save_cmo_settings(integer, text, smallint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_cmo_settings(p_weekly_credit_budget integer, p_timezone text, p_digest_hour smallint, p_digest_days text DEFAULT NULL::text) RETURNS TABLE(weekly_credit_budget integer, timezone text, digest_hour smallint, digest_days text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if p_weekly_credit_budget is null or p_weekly_credit_budget < 0 or p_weekly_credit_budget > 10000 then
    raise exception 'The weekly budget must be between 0 and 10,000 credits.' using errcode = '22023';
  end if;
  -- pg_timezone_names is the list `at time zone` accepts; an unknown name would fail every digest later.
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'Choose a time zone from the list.' using errcode = '22023';
  end if;
  if p_digest_hour is not null and (p_digest_hour < 0 or p_digest_hour > 23) then
    raise exception 'The digest hour must be between 0 and 23.' using errcode = '22023';
  end if;
  if p_digest_days is not null and p_digest_days not in ('weekdays', 'daily', 'monday', 'off') then
    raise exception 'Choose weekdays, every day, Mondays or off.' using errcode = '22023';
  end if;
  update public.profiles p
  set weekly_credit_budget = p_weekly_credit_budget, timezone = p_timezone, digest_hour = p_digest_hour,
      digest_days = coalesce(p_digest_days, p.digest_days), timezone_source = 'founder'
  where p.id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  return query select p.weekly_credit_budget, p.timezone, p.digest_hour, p.digest_days from public.profiles p where p.id = v_user;
end;
$$;


--
-- Name: save_cmo_settings_patch(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_cmo_settings_patch(p_patch jsonb) RETURNS TABLE(weekly_credit_budget integer, timezone text, digest_hour smallint, digest_days text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_budget integer;
  v_zone text;
  v_hour smallint;
  v_days text;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  if p_patch ? 'weekly_credit_budget' then
    v_budget := (p_patch->>'weekly_credit_budget')::integer;
    if v_budget is null or v_budget < 0 or v_budget > 10000 then
      raise exception 'The weekly budget must be between 0 and 10,000 credits.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'timezone' then
    v_zone := p_patch->>'timezone';
    if v_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
      raise exception 'Choose a time zone from the list.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'digest_hour' then
    v_hour := (p_patch->>'digest_hour')::smallint;
    if v_hour is not null and (v_hour < 0 or v_hour > 23) then
      raise exception 'The digest hour must be between 0 and 23.' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'digest_days' then
    v_days := p_patch->>'digest_days';
    if v_days is null or v_days not in ('weekdays', 'daily', 'monday', 'off') then
      raise exception 'Choose weekdays, every day, Mondays or off.' using errcode = '22023';
    end if;
  end if;
  update public.profiles p set
    weekly_credit_budget = case when p_patch ? 'weekly_credit_budget' then v_budget else p.weekly_credit_budget end,
    timezone = case when p_patch ? 'timezone' then v_zone else p.timezone end,
    timezone_source = case when p_patch ? 'timezone' then 'founder' else p.timezone_source end,
    digest_hour = case when p_patch ? 'digest_hour' then v_hour else p.digest_hour end,
    digest_days = case when p_patch ? 'digest_days' then v_days else p.digest_days end
  where p.id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  return query select p.weekly_credit_budget, p.timezone, p.digest_hour, p.digest_days from public.profiles p where p.id = v_user;
end;
$$;


--
-- Name: save_editor_document(uuid, integer, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_editor_document(p_clip_id uuid, p_expected_version integer, p_document jsonb, p_manifest jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.editor_projects;
  v_manifest jsonb;
begin
  if not public.editor_document_shape_ok(p_document) then
    raise exception 'This project could not be read.' using errcode = '22023';
  end if;
  if p_manifest is not null and jsonb_typeof(p_manifest) <> 'object' then
    raise exception 'The project manifest must be an object.' using errcode = '22023';
  end if;
  if p_manifest is not null and pg_column_size(p_manifest) >= 65536 then
    raise exception 'This project has too many assets to save.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);

  select p.* into v_row
  from public.editor_projects p
  where p.clip_id = p_clip_id
  for update;

  if not found then
    raise exception 'This clip has no editor project yet.' using errcode = 'P0002';
  end if;
  if v_row.version is distinct from p_expected_version then
    raise exception 'This clip was changed in another tab.'
      using errcode = 'P0409', detail = public.editor_json(p_clip_id)::text;
  end if;

  v_manifest := coalesce(p_manifest, v_row.manifest);
  if v_row.document = p_document and v_row.manifest = v_manifest then
    return public.editor_json(p_clip_id);
  end if;

  update public.editor_projects
  set document = p_document,
      manifest = v_manifest,
      version = v_row.version + 1,
      updated_at = now()
  where clip_id = p_clip_id;

  return public.editor_json(p_clip_id);
end;
$$;


--
-- Name: editor_skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editor_skills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT editor_skills_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 50000))),
    CONSTRAINT editor_skills_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 300))),
    CONSTRAINT editor_skills_name_check CHECK (((name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (char_length(name) <= 64)))
);


--
-- Name: save_editor_skill(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_editor_skill(p_name text, p_description text, p_body text) RETURNS public.editor_skills
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_name text := lower(trim(coalesce(p_name, '')));
  v_row public.editor_skills;
begin
  if v_name !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_name) > 64 then
    raise exception 'A skill name uses lowercase letters, numbers and hyphens, up to 64 characters.' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_description, ''))) not between 1 and 300 then
    raise exception 'A skill needs a one-line description (up to 300 characters).' using errcode = '22023';
  end if;
  if char_length(coalesce(p_body, '')) not between 1 and 50000 then
    raise exception 'A skill body is 1 to 50,000 characters.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.editor_skills s where s.user_id = v_user and s.name = v_name)
     and (select count(*) from public.editor_skills s where s.user_id = v_user) >= 50 then
    raise exception 'You have 50 skills already. Delete one first.' using errcode = 'P0001';
  end if;

  insert into public.editor_skills (user_id, name, description, body)
  values (v_user, v_name, trim(p_description), p_body)
  on conflict (user_id, name) do update
    set description = excluded.description, body = excluded.body, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$_$;


--
-- Name: save_marketing_document(text, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_marketing_document(p_kind text, p_body jsonb, p_run uuid DEFAULT NULL::uuid) RETURNS public.marketing_documents
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_by text := 'user';
  v_row public.marketing_documents;
begin
  if p_kind is null or p_kind not in ('product', 'strategy', 'competitors', 'post_plan', 'brand', 'calendar') then
    raise exception 'Unknown document.' using errcode = '22023';
  end if;
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    raise exception 'This document is not valid.' using errcode = '22023';
  end if;
  if octet_length(p_body::text) > 65536 then
    raise exception 'This document is too long.' using errcode = '22023';
  end if;
  if p_run is not null then
    if not exists(select 1 from public.cmo_runs where id = p_run and user_id = v_user and status = 'running') then
      raise exception 'This task has already finished.' using errcode = 'P0002';
    end if;
    v_by := 'agent';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':doc:' || p_kind, 1713));
  insert into public.marketing_documents (user_id, kind, version, body, created_by)
  values (
    v_user, p_kind,
    coalesce((select max(version) from public.marketing_documents where user_id = v_user and kind = p_kind), 0) + 1,
    p_body, v_by
  )
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: save_posting_plan(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_posting_plan(p_plan jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_key text;
  v_val jsonb;
  v_slots jsonb[];
  v_n integer;
  v_most integer;
  v_old_text jsonb;
begin
  if p_plan is null or jsonb_typeof(p_plan) <> 'object'
     or jsonb_typeof(p_plan->'text') is distinct from 'object' or jsonb_typeof(p_plan->'video') is distinct from 'object'
     or (select count(*) from jsonb_object_keys(p_plan)) <> 2 then
    raise exception 'The posting plan needs a text and a video section.' using errcode = '22023';
  end if;

  if (select array_agg(k order by k) from jsonb_object_keys(p_plan->'text') k) is distinct from array['facebook', 'linkedin', 'threads', 'x'] then
    raise exception 'Posts a day are set for X, Threads, LinkedIn and Facebook.' using errcode = '22023';
  end if;
  -- X takes up to 5 posts a day, the others up to 3 (owner, 2026-11-27; posting-plan.ts `TEXT_MAX`).
  for v_key, v_val in select * from jsonb_each(p_plan->'text') loop
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and (case when v_key = 'x' then 5 else 3 end) then
      raise exception 'X takes 0 to 5 posts a day; the others 0 to 3.' using errcode = '22023';
    end if;
  end loop;

  if (select array_agg(k order by k) from jsonb_object_keys(p_plan->'video') k) is distinct from array['instagram', 'tiktok', 'youtube'] then
    raise exception 'Videos a week are set for TikTok, Instagram and YouTube.' using errcode = '22023';
  end if;
  for v_key, v_val in select * from jsonb_each(p_plan->'video') loop
    if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric <> trunc((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and 7 then
      raise exception 'Videos a week must be between 0 and 7.' using errcode = '22023';
    end if;
  end loop;

  select posting_plan->'text' into v_old_text from public.profiles where id = v_user for update;
  update public.profiles set posting_plan = p_plan where id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  if v_old_text is not distinct from p_plan->'text' then
    return p_plan;
  end if;

  -- The day's slots as `dayTargets` builds them: slot i goes to every platform (in X, Threads, LinkedIn order) whose
  -- count is above i.
  v_most := greatest((p_plan->'text'->>'x')::int, (p_plan->'text'->>'threads')::int, (p_plan->'text'->>'linkedin')::int,
    (p_plan->'text'->>'facebook')::int);
  v_slots := array(
    select (select jsonb_agg(p order by o) from unnest(array['x', 'threads', 'linkedin', 'facebook']) with ordinality as u(p, o)
            where (p_plan->'text'->>p)::int > i)
    from generate_series(0, v_most - 1) i order by i);
  v_n := coalesce(array_length(v_slots, 1), 0);
  if v_n > 0 then
    update public.content_items c
    -- body.slot stays the planner's: a retarget that caps two posts onto one slot must not tie them for the next save.
    set body = c.body || jsonb_build_object('targets', v_slots[least(r.rank, v_n)]),
        platform = public.platform_profile(v_slots[least(r.rank, v_n)]->>0)->>'label',
        updated_at = now()
    from (
      select id, row_number() over (
               partition by day
               order by case when jsonb_typeof(body->'slot') = 'number' then (body->>'slot')::numeric end nulls last, created_at, id
             )::int as rank
      from public.content_items
      where user_id = v_user and department = 'post' and status = 'planned' and day > current_date
    ) r
    where c.id = r.id;
  end if;
  return p_plan;
end;
$$;


--
-- Name: save_reddit_account(text, integer, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_reddit_account(p_username text, p_karma integer DEFAULT NULL::integer, p_created date DEFAULT NULL::date) RETURNS TABLE(reddit_username text, reddit_karma integer, reddit_created_at date)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := public.require_user();
  v_name text := nullif(regexp_replace(btrim(coalesce(p_username, '')), '^/?u/', '', 'i'), '');
begin
  if v_name is not null and v_name !~ '^[A-Za-z0-9_-]{3,20}$' then
    raise exception 'Use your Reddit username, like my_handle.' using errcode = '22023';
  end if;
  if p_karma is not null and (p_karma < 0 or p_karma > 10000000) then
    raise exception 'Karma is a number from 0.' using errcode = '22023';
  end if;
  if p_created is not null and (p_created < date '2005-06-01' or p_created > current_date) then
    raise exception 'Use the month your Reddit account was made.' using errcode = '22023';
  end if;
  update public.profiles p set
    reddit_username = v_name,
    reddit_karma = case when v_name is null then null else p_karma end,
    reddit_created_at = case when v_name is null then null else date_trunc('month', p_created)::date end
  where p.id = v_user;
  return query select p.reddit_username, p.reddit_karma, p.reddit_created_at from public.profiles p where p.id = v_user;
end;
$_$;


--
-- Name: save_scene_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_scene_code(p_code text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_hash text;
begin
  if p_code is null or btrim(p_code) = '' then
    raise exception 'Write the scene code first.' using errcode = '22023';
  end if;
  if char_length(p_code) > 32000 then
    raise exception 'The scene code is longer than 32000 characters.' using errcode = '22023';
  end if;
  v_hash := encode(sha256(convert_to(p_code, 'UTF8')), 'hex');
  if not exists (select 1 from public.scene_codes where user_id = v_user and hash = v_hash) then
    if not public.rate_limit_hit('scene_codes', 300, 3600) then
      raise exception 'Too many explainer scenes in a short time. Try again later.' using errcode = 'P0001';
    end if;
    insert into public.scene_codes (user_id, hash, code) values (v_user, v_hash, p_code)
      on conflict do nothing;
  end if;
  return v_hash;
end;
$$;


--
-- Name: schedule_approval_holds(public.schedule_slots); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_approval_holds(p_slot public.schedule_slots) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.approvals a
    where a.id = p_slot.approval_id and a.ref_kind = 'schedule_slot' and a.ref_id = p_slot.id
      and a.status in ('approved', 'edited')
      and a.content_hash = public.approval_hash(public.approval_snapshot('schedule_slot', p_slot.id)))
$$;


--
-- Name: schedule_candidate_times(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_candidate_times(p_user uuid, p_platform text) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with defaults as (
    select t, n from jsonb_array_elements_text(public.schedule_rules()->'platforms'->p_platform->'times') with ordinality d(t, n)
  ),
  best as (
    select to_char(make_time(b.hour, 0, 0), 'HH24:MI') as t, row_number() over (order by b.median_views_per_hour desc, b.hour) as n
    from public.best_slots b where b.user_id = p_user and b.platform = p_platform
  ),
  merged as (
    select t, 0 as pass, n from best
    union all
    select t, 1, n from defaults where t not in (select t from best)
  )
  select array_agg(t order by pass, n) from (
    select t, pass, n from merged order by pass, n limit greatest(1, (select count(*) from defaults))
  ) m
$$;


--
-- Name: schedule_caption_decided(public.schedule_slots, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_caption_decided(p_slot public.schedule_slots, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.content_items c
  set status = p_status, decided_at = coalesce(c.decided_at, now()), updated_at = now()
  from public.deliverables d
  where d.id = p_slot.deliverable_id and d.ref_kind = 'clip' and d.kind = 'video'
    and c.clip_id = d.ref_id and c.user_id = p_slot.user_id and c.department = 'video'
    and c.platform = public.platform_profile_id(p_slot.platform) and c.status = 'in_review';
end;
$$;


--
-- Name: schedule_change(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_change(p_slot uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS public.approvals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_slot public.schedule_slots;
  v_rules jsonb := public.schedule_rules();
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_at timestamptz;
  v_account public.social_accounts;
  v_row public.approvals;
begin
  select * into v_slot from public.schedule_slots where id = p_slot and user_id = v_user for update;
  if not found then
    raise exception 'Slot not found.' using errcode = 'P0002';
  end if;
  if v_slot.status not in ('proposed', 'waiting', 'failed') then
    raise exception 'This post is already on its way.' using errcode = 'P0001';
  end if;
  case p_action
    when 'change_time' then
      begin
        v_at := (v_payload->>'publish_at')::timestamptz;
      exception when others then
        v_at := null;
      end;
      if v_at is null or v_payload->>'publish_at' !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
        raise exception 'Pick a time, with its time zone.' using errcode = '22023';
      end if;
      if v_at < now() + interval '5 minutes' or v_at > now() + interval '60 days' then
        raise exception 'Pick a time between five minutes and 60 days from now.' using errcode = '22023';
      end if;
      if public.schedule_day_count(v_user, v_slot.platform, v_at, v_slot.id)
         >= (v_rules->'platforms'->v_slot.platform->>'dailyCap')::integer then
        raise exception 'That day already has % posts on %.', (v_rules->'platforms'->v_slot.platform->>'dailyCap'),
          public.schedule_platform_label(v_slot.platform) using errcode = 'P0001';
      end if;
      v_slot.publish_at := v_at;
      v_slot.window_ends_at := v_at + make_interval(mins => (v_rules->>'windowMinutes')::integer);
      v_slot.jitter_seconds := public.schedule_jitter();
    when 'change_account' then
      if v_payload->>'account_id' is null then
        v_slot.account_id := null;
        v_slot.mode := 'intent';
      else
        select * into v_account from public.social_accounts
        where id::text = v_payload->>'account_id' and user_id = v_user and platform = v_slot.platform and status = 'connected';
        if not found then
          raise exception 'Choose one of your connected % accounts.', public.schedule_platform_label(v_slot.platform)
            using errcode = '22023';
        end if;
        v_slot.account_id := v_account.id;
        v_slot.mode := 'publish';
      end if;
    when 'set_options' then
      v_slot.options := public.schedule_options_merge(v_slot.platform, v_slot.options, v_payload->'options');
      if octet_length(v_slot.options::text) > 1024 then
        raise exception 'The platform settings are too long.' using errcode = '22023';
      end if;
    else
      raise exception 'Choose a new time, another account or the platform settings.' using errcode = '22023';
  end case;
  begin
    update public.schedule_slots
    set publish_at = v_slot.publish_at, window_ends_at = v_slot.window_ends_at, jitter_seconds = v_slot.jitter_seconds,
        account_id = v_slot.account_id, mode = v_slot.mode, options = v_slot.options,
        status = 'proposed', error = null, updated_at = now()
    where id = v_slot.id;
  exception when unique_violation then
    raise exception 'This post already has another time on %.', public.schedule_platform_label(v_slot.platform)
      using errcode = 'P0001';
  end;
  perform public.approval_raise(v_user, 'schedule_slot', v_slot.id);
  select * into v_row from public.approvals where ref_kind = 'schedule_slot' and ref_id = v_slot.id and status = 'waiting';
  return v_row;
end;
$_$;


--
-- Name: schedule_claim_due(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_claim_due() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots;
  v_root public.work_orders;
  v_order public.work_orders;
  v_missed integer := 0;
  v_fired integer := 0;
  v_reminded integer := 0;
  v_failed integer := 0;
  v_unconfirmed integer := 0;
  v_user uuid;
  v_measured integer := 0;
begin
  -- Never late: past its window, a slot that has not started posting is missed.
  for v_slot in
    select s.* from public.schedule_slots s
    where s.status in ('proposed', 'waiting', 'due') and s.window_ends_at <= now() and not public.cmo_paused(s.user_id)
    order by s.publish_at limit 200
    for update skip locked
  loop
    perform public.schedule_miss(v_slot, case when v_slot.status = 'proposed' then null
      else 'It could not go out within its time window.' end);
    v_missed := v_missed + 1;
  end loop;

  for v_slot in
    select s.* from public.schedule_slots s
    where s.status = 'waiting' and s.publish_at + make_interval(secs => s.jitter_seconds) <= now()
      and now() < s.window_ends_at and not public.cmo_paused(s.user_id)
    order by s.publish_at limit 100
    for update skip locked
  loop
    -- Approved, then changed (the words, the video, the account): never post what the founder did not see.
    if not public.schedule_approval_holds(v_slot) then
      perform public.schedule_miss(v_slot, 'It changed after you approved it.');
      v_missed := v_missed + 1;
      continue;
    end if;
    -- No connected account: the founder posts it. Their card (copy and open, "I posted it") comes now and waits for
    -- them, unlike a time card: the words are theirs to post whenever they get to it.
    if v_slot.mode = 'intent' then
      perform public.publish_status(v_slot.id, 'intent');
      update public.approvals set expires_at = null
      where ref_kind = 'schedule_slot' and ref_id = v_slot.id and status = 'waiting';
      v_reminded := v_reminded + 1;
      continue;
    end if;
    begin
      v_root := public.work_order_week_root(v_slot.user_id);
      v_order := public.work_order_create(v_slot.user_id, v_root.week, v_root.id, 'publish_post',
        'Post on ' || public.schedule_platform_label(v_slot.platform),
        jsonb_build_object('objective', 'Post the approved ' || public.schedule_platform_label(v_slot.platform) || ' post at its time.',
          'slot_id', v_slot.id),
        0, v_slot.window_ends_at, '{}', 'event', null, 'publish');
      perform public.cmo_enqueue(v_slot.user_id, 'publish_post',
        jsonb_build_object('slot_id', v_slot.id, 'order_id', v_order.id, 'source', 'event'));
      -- The lease lasts as long as the window: nothing else claims it, and it never fires after.
      update public.schedule_slots set status = 'due', lease_until = window_ends_at, updated_at = now() where id = v_slot.id;
      v_fired := v_fired + 1;
    exception when others then
      update public.schedule_slots
      set status = 'failed', updated_at = now(),
          error = jsonb_build_object('code', 'not_started', 'message', left('It could not start: ' || sqlerrm, 500))
      where id = v_slot.id;
      perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
      v_failed := v_failed + 1;
    end;
  end loop;

  -- Zernio took a post but never confirmed it an hour after its window: say so, and never post it again by ourselves.
  -- Its card waits for the founder (no expiry): "It went out" or a new time, never a blind Retry.
  for v_slot in
    select s.* from public.schedule_slots s
    where s.status = 'publishing' and s.window_ends_at + interval '1 hour' <= now()
    for update skip locked
  loop
    update public.schedule_slots
    set status = 'failed', lease_until = null, updated_at = now(),
        error = jsonb_build_object('code', 'unconfirmed', 'retryable', false,
          'message', 'We could not confirm it went out. Check your account before posting it again.')
    where id = v_slot.id;
    perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
    update public.approvals set expires_at = null
    where ref_kind = 'schedule_slot' and ref_id = v_slot.id and status = 'waiting';
    v_unconfirmed := v_unconfirmed + 1;
  end loop;

  -- 24 hours after a post went out, its numbers are read (cmo-review B2.4): reply outcomes and post metrics land the
  -- day after, not at the next daily loop. Once per post: a pull_metrics run queued after that moment covers it, and
  -- cmo_enqueue merges a founder's posts into the run already waiting.
  for v_user in
    select distinct s.user_id from public.schedule_slots s
    where s.status = 'published' and s.published_at is not null
      and s.published_at between now() - interval '48 hours' and now() - interval '24 hours'
      and not public.cmo_paused(s.user_id)
      and not exists (select 1 from public.cmo_runs r where r.user_id = s.user_id and r.kind = 'pull_metrics'
                      and r.created_at >= s.published_at + interval '24 hours')
    limit 50
  loop
    begin
      perform public.cmo_enqueue(v_user, 'pull_metrics', jsonb_build_object('source', 'event'));
      v_measured := v_measured + 1;
    exception when others then
      -- The day's cap or a paused founder: the daily loop reads it instead.
      null;
    end;
  end loop;

  return jsonb_build_object('fired', v_fired, 'reminded', v_reminded, 'missed', v_missed, 'failed', v_failed,
    'unconfirmed', v_unconfirmed, 'measured', v_measured);
end;
$$;


--
-- Name: schedule_content(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_content(p_deliverable uuid, p_platform text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_d public.deliverables;
  v_text text;
  v_title text;
  v_doc text;
  v_image_clip uuid;
  v_image jsonb;
  v_thread jsonb;
  v_variant text;
  v_photos text[];
begin
  select * into v_d from public.deliverables where id = p_deliverable;
  if not found then
    return null;
  end if;
  if v_d.ref_kind = 'content_item' then
    select coalesce(body->>'text', ''), case when public.thread_valid(body) then body->'thread' end, photos
    into v_text, v_thread, v_photos from public.content_items where id = v_d.ref_id;
    -- The founder had the post rewritten for this platform: its slot there carries the rewrite, the others the core.
    v_variant := public.post_variant_text(v_d.ref_id, p_platform);
    if v_variant is not null then
      v_text := v_variant;
      v_thread := null;
    end if;
    -- The post's newest image (P5 B4), as its cover still of the image's document as it is now. Only a post with an
    -- image carries the key, so the hash of a post without one is what it was before P5.
    select i.ref_id into v_image_clip from public.deliverables i
    where i.post_id = v_d.ref_id and i.kind = 'image' order by i.created_at desc limit 1;
    if v_image_clip is not null then
      select jsonb_build_object('clip_id', v_image_clip,
          'object', t.output->'stills'->coalesce((t.output->>'cover_index')::integer, 0)->>'object',
          'bytes', t.output->'stills'->coalesce((t.output->>'cover_index')::integer, 0)->'bytes')
        into v_image
      from public.tasks t join public.editor_projects p on p.clip_id = t.clip_id
      where t.clip_id = v_image_clip and t.kind = 'render_stills' and t.status = 'done'
        and t.settings_hash = public.editor_document_hash(p.document)
      order by t.finished_at desc nulls last limit 1;
      if v_image->>'object' is null then
        v_image := null;
      end if;
    end if;
    -- The founder's own photos (owner, 2026-11-13) go out with the post on every platform of its slot, in their order,
    -- in place of a generated image. The publish job posts `photos` as it does a photo post's.
    if cardinality(v_photos) > 0 then
      v_image := null;
    end if;
    return jsonb_build_object('clip_id', null, 'text', v_text, 'title', null,
      'content_hash', public.approval_hash(jsonb_build_object('text', v_text)
        || case when v_image is not null then jsonb_build_object('image', v_image->>'object') else '{}'::jsonb end
        || case when cardinality(v_photos) > 0 then jsonb_build_object('photos', to_jsonb(v_photos)) else '{}'::jsonb end
        || case when v_thread is not null then jsonb_build_object('thread', v_thread) else '{}'::jsonb end))
      || case when v_image is not null then jsonb_build_object('image', v_image) else '{}'::jsonb end
      || case when cardinality(v_photos) > 0 then jsonb_build_object('photos', to_jsonb(v_photos)) else '{}'::jsonb end
      || case when v_thread is not null then jsonb_build_object('thread', v_thread) else '{}'::jsonb end;
  elsif v_d.ref_kind = 'photo_post' then
    -- The caption and the photos in the founder's order; both are in the hash, so a change after approval refuses it.
    return (select jsonb_build_object('clip_id', null, 'text', p.caption, 'title', null, 'photos', to_jsonb(p.photos),
        'content_hash', public.approval_hash(jsonb_build_object('text', p.caption, 'photos', to_jsonb(p.photos))))
      from public.photo_posts p where p.id = v_d.ref_id);
  elsif v_d.ref_kind = 'clip' then
    select public.editor_document_hash(document) into v_doc from public.editor_projects where clip_id = v_d.ref_id;
    select body->>'text', body->>'title' into v_text, v_title
    from public.content_items
    where clip_id = v_d.ref_id and department = 'video' and platform = public.platform_profile_id(p_platform)
      and status in ('in_review', 'approved', 'published');
    return jsonb_build_object('clip_id', v_d.ref_id, 'text', v_text, 'title', v_title,
      'content_hash', public.approval_hash(jsonb_strip_nulls(jsonb_build_object('document_hash', v_doc, 'text', v_text,
        'title', v_title))));
  end if;
  return null;
end;
$$;


--
-- Name: schedule_day_count(uuid, text, timestamp with time zone, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_day_count(p_user uuid, p_platform text, p_at timestamp with time zone, p_except uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select count(*)::integer from public.schedule_slots
  where user_id = p_user and platform = p_platform and id is distinct from p_except
    and status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
    and (publish_at at time zone public.schedule_timezone(p_user))::date
      = (p_at at time zone public.schedule_timezone(p_user))::date
$$;


--
-- Name: schedule_failure_cards_reopen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_failure_cards_reopen() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_n integer;
begin
  update public.approvals a
  set expires_at = null
  from public.schedule_slots s
  where a.ref_kind = 'schedule_slot' and a.ref_id = s.id and a.kind = 'schedule'
    and a.status in ('waiting', 'held') and a.expires_at is not null
    and s.status = 'failed' and s.error is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;


--
-- Name: schedule_follow_content(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_follow_content() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_deliverable uuid;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  begin
    if new.status = 'approved' and new.department = 'video' and new.clip_id is not null then
      select id into v_deliverable from public.deliverables
      where ref_kind = 'clip' and ref_id = new.clip_id and kind in ('short', 'slideshow', 'video') and user_id = new.user_id;
      if v_deliverable is not null then
        perform public.schedule_propose(v_deliverable);
      end if;
    elsif new.status = 'published' and new.department = 'post'
          and coalesce(current_setting('opencmo.slot_published', true), '') <> 'on' then
      -- Posted by hand on the post card ("I posted it"): what still waits for its time is dropped with its card. A
      -- slot that posted sets the flag, and the other platforms keep theirs.
      update public.approvals a set status = 'cancelled', decided_at = now()
      from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
      where a.ref_kind = 'schedule_slot' and a.ref_id = s.id and a.status = 'waiting'
        and d.ref_kind = 'content_item' and d.ref_id = new.id and s.status in ('proposed', 'waiting');
      update public.schedule_slots s set status = 'cancelled', updated_at = now()
      from public.deliverables d
      where d.id = s.deliverable_id and d.ref_kind = 'content_item' and d.ref_id = new.id
        and s.status in ('proposed', 'waiting');
    end if;
  exception when others then
    raise warning 'schedule rule for content item % failed: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: schedule_follow_deliverable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_follow_deliverable() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if (new.kind = 'post' and new.status = 'decided' and (tg_op = 'INSERT' or old.status is distinct from 'decided'))
     or (new.kind in ('short', 'slideshow', 'video') and tg_op = 'INSERT') then
    begin
      perform public.schedule_propose(new.id);
    exception when others then
      -- Scheduling is never a reason to undo the founder's approval of the work itself.
      raise warning 'schedule rule for deliverable % failed: %', new.id, sqlerrm;
    end;
  end if;
  -- A post's image arrived (P5 B4): the post's schedule cards change. One still waiting is refreshed; one already
  -- approved goes back to the founder, so nothing posts with an image they did not see.
  if new.kind = 'image' and tg_op = 'INSERT' and new.post_id is not null then
    begin
      perform public.schedule_image_changed(new.post_id);
    exception when others then
      raise warning 'image rule for deliverable % failed: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;


--
-- Name: schedule_image_changed(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_image_changed(p_post uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots;
begin
  for v_slot in
    select s.* from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
    where d.ref_kind = 'content_item' and d.ref_id = p_post and s.status in ('proposed', 'waiting')
    for update of s
  loop
    if v_slot.status = 'waiting' then
      update public.schedule_slots set status = 'proposed', updated_at = now() where id = v_slot.id;
    end if;
    perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
  end loop;
end;
$$;


--
-- Name: schedule_jitter(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_jitter() RETURNS integer
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$ select (round((random() * 2 - 1) * (public.schedule_rules()->>'jitterSeconds')::integer))::integer $$;


--
-- Name: schedule_mark_posted(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_mark_posted(p_slot uuid) RETURNS public.approvals
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_slot public.schedule_slots;
  v_d public.deliverables;
  v_row public.approvals;
begin
  select * into v_slot from public.schedule_slots where id = p_slot and user_id = v_user for update;
  if not found then
    raise exception 'Slot not found.' using errcode = 'P0002';
  end if;
  if v_slot.status <> 'published' then
    -- A post the founder posted themselves, or one we could not confirm that they checked is live.
    if not ((v_slot.mode = 'intent' and v_slot.status in ('failed', 'reminded'))
            or (v_slot.status = 'failed' and v_slot.error->>'code' = 'unconfirmed')) then
      raise exception 'Only a post you copy and post yourself can be marked as posted.' using errcode = 'P0001';
    end if;
    update public.schedule_slots
    set status = 'published', published_at = now(), lease_until = null, error = null, updated_at = now()
    where id = v_slot.id;
    perform public.approval_close('schedule_slot', v_slot.id, 'approved');
    select * into v_d from public.deliverables where id = v_slot.deliverable_id;
    if v_d.ref_kind = 'content_item' then
      -- One platform marked posted is the post published (F1); the other platforms keep their slots.
      perform set_config('opencmo.slot_published', 'on', true);
      update public.content_items set status = 'published', published_at = coalesce(published_at, now()), updated_at = now()
      where id = v_d.ref_id and user_id = v_user and status <> 'published';
      perform set_config('opencmo.slot_published', '', true);
    end if;
  end if;
  select * into v_row from public.approvals
  where ref_kind = 'schedule_slot' and ref_id = v_slot.id order by created_at desc limit 1;
  return v_row;
end;
$$;


--
-- Name: schedule_miss(public.schedule_slots, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_miss(p_slot public.schedule_slots, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_new public.schedule_slots;
begin
  update public.schedule_slots
  set status = 'missed', lease_until = null, updated_at = now(),
      error = case when p_reason is null then error else jsonb_build_object('code', 'missed', 'message', p_reason) end
  where id = p_slot.id;
  update public.approvals set status = 'expired', decided_at = now()
  where ref_kind = 'schedule_slot' and ref_id = p_slot.id and status = 'waiting';
  begin
    perform public.schedule_propose(p_slot.deliverable_id);
    -- The new card says why it asks again (the slot keeps it in `last_error`).
    if p_reason is not null then
      for v_new in select * from public.schedule_slots
        where deliverable_id = p_slot.deliverable_id and platform = p_slot.platform and status = 'proposed' and id <> p_slot.id
      loop
        update public.schedule_slots set error = jsonb_build_object('code', 'missed', 'message', p_reason) where id = v_new.id;
        perform public.approval_raise(v_new.user_id, 'schedule_slot', v_new.id);
      end loop;
    end if;
  exception when others then
    raise warning 'schedule: could not propose again for slot %: %', p_slot.id, sqlerrm;
  end;
end;
$$;


--
-- Name: schedule_options_merge(text, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_options_merge(p_platform text, p_current jsonb, p_new jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $$
declare
  v_key text;
  v_value jsonb;
begin
  if p_new is null or jsonb_typeof(p_new) <> 'object' then
    raise exception 'The platform settings are malformed.' using errcode = '22023';
  end if;
  for v_key, v_value in select key, value from jsonb_each(p_new) loop
    if v_key not in ('privacy', 'allow_comment', 'allow_duet', 'allow_stitch', 'brand_organic', 'brand_content', 'ai_label',
                     'as_thread') then
      raise exception 'Unknown platform setting "%".', left(v_key, 40) using errcode = '22023';
    end if;
    if v_key = 'as_thread' then
      if p_platform <> 'x' then
        raise exception 'Posting as a thread is only for X.' using errcode = '22023';
      end if;
    elsif v_key <> 'ai_label' and p_platform <> 'tiktok' then
      raise exception 'That setting is only for TikTok.' using errcode = '22023';
    end if;
    if v_key = 'privacy' then
      if jsonb_typeof(v_value) <> 'string' or v_value #>> '{}' not in
         ('PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY') then
        raise exception 'Choose who can see it from TikTok''s list.' using errcode = '22023';
      end if;
    elsif jsonb_typeof(v_value) <> 'boolean' then
      raise exception 'A platform toggle is on or off.' using errcode = '22023';
    end if;
  end loop;
  return coalesce(p_current, '{}'::jsonb) || p_new;
end;
$$;


--
-- Name: schedule_pick_time(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_pick_time(p_user uuid, p_platform text, p_deliverable uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select public.schedule_pick_time(p_user, p_platform, p_deliverable, null::uuid) $$;


--
-- Name: schedule_pick_time(uuid, text, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_pick_time(p_user uuid, p_platform text, p_deliverable uuid, p_item uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules jsonb := public.schedule_rules();
  v_tz text := public.schedule_timezone(p_user);
  v_gap interval := make_interval(hours => (v_rules->>'minGapHours')::integer);
  v_earliest timestamptz := now() + make_interval(mins => (v_rules->>'leadMinutes')::integer);
  v_cap integer := (v_rules->'platforms'->p_platform->>'dailyCap')::integer;
  v_today date := (now() at time zone v_tz)::date;
  v_times text[] := public.schedule_candidate_times(p_user, p_platform);
  v_parent uuid;
  v_day integer;
  v_time text;
  v_at timestamptz;
begin
  if v_cap is null then
    return null;
  end if;
  select c.parent_clip_id into v_parent
  from public.deliverables d join public.clips c on c.id = d.ref_id
  where d.id = p_deliverable and d.ref_kind = 'clip';
  for v_day in 0 .. (v_rules->>'horizonDays')::integer loop
    foreach v_time in array v_times loop
      v_at := ((v_today + v_day) + v_time::time) at time zone v_tz;
      continue when v_at < v_earliest;
      continue when exists (select 1 from public.schedule_slots
        where user_id = p_user and platform = p_platform
          and status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
          and publish_at > v_at - v_gap and publish_at < v_at + v_gap);
      continue when exists (select 1 from public.content_items c
        where c.user_id = p_user and c.department = 'post' and c.status = 'in_review'
          and c.id is distinct from p_item and c.body->'proposed'->>'platform' = p_platform
          and public.post_proposed_at(c.body) > v_at - v_gap and public.post_proposed_at(c.body) < v_at + v_gap);
      continue when public.schedule_day_count(p_user, p_platform, v_at, null) >= v_cap;
      continue when v_parent is not null and exists (select 1 from public.schedule_slots s
        join public.deliverables d on d.id = s.deliverable_id
        where s.user_id = p_user and s.platform = p_platform and d.ref_kind = 'clip' and d.ref_id = v_parent
          and s.status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
          and (s.publish_at at time zone v_tz)::date = (v_at at time zone v_tz)::date);
      return v_at;
    end loop;
  end loop;
  return null;
end;
$$;


--
-- Name: schedule_platform_label(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_platform_label(p_platform text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_platform when 'x' then 'X' when 'threads' then 'Threads' when 'linkedin' then 'LinkedIn' when 'facebook' then 'Facebook'
    when 'tiktok' then 'TikTok' when 'instagram' then 'Instagram' when 'youtube' then 'YouTube' else p_platform end
$$;


--
-- Name: schedule_propose(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_propose(p_deliverable uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_d public.deliverables;
  v_rules jsonb := public.schedule_rules();
  v_platform text;
  v_platforms text[];
  v_at timestamptz;
  v_account uuid;
  v_slot uuid;
  v_n integer := 0;
  v_taken text;
begin
  select * into v_d from public.deliverables where id = p_deliverable;
  if not found then
    return 0;
  end if;
  if v_d.kind = 'post' and v_d.ref_kind = 'content_item' then
    -- Every platform of the post's slot (Writer's old items: the one platform of their label). A post one platform
    -- already published (F1) still asks for a new time on the others; one posted by hand on its card does not.
    select array(select t from unnest(public.post_targets(c.id)) with ordinality as u(t, o)
                 where t in ('x', 'threads', 'linkedin', 'facebook') order by o)
      into v_platforms
    from public.content_items c where c.id = v_d.ref_id
      and public.post_schedules(c.status, v_d.id);
  elsif v_d.kind = 'photo_post' and v_d.ref_kind = 'photo_post' then
    -- The founder's own photos (D7): every platform they picked, each from its connected account.
    select array(select p from unnest(platforms) p where p in ('tiktok', 'instagram', 'threads') order by p) into v_platforms
    from public.photo_posts where id = v_d.ref_id and user_id = v_d.user_id and status = 'scheduled';
  elsif v_d.kind in ('short', 'slideshow', 'video') and v_d.ref_kind = 'clip' then
    select array_agg(p) into v_platforms from unnest(array['tiktok', 'instagram', 'youtube']) p
    where exists (select 1 from public.content_items c
      where c.clip_id = v_d.ref_id and c.department = 'video' and c.status in ('in_review', 'approved')
        and c.platform = public.platform_profile_id(p));
  end if;
  foreach v_platform in array coalesce(v_platforms, '{}') loop
    continue when exists (select 1 from public.schedule_slots where deliverable_id = v_d.id and platform = v_platform
      and status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published'));
    -- A failure waits on its Retry card: while that card is undecided (`waiting`, or `held` by the card budget) the
    -- founder owns it, so no twin is made. One still inside its window, or that may have gone out (`unconfirmed`),
    -- gets none either.
    continue when exists (select 1 from public.schedule_slots s where s.deliverable_id = v_d.id and s.platform = v_platform
      and s.status = 'failed' and (s.window_ends_at > now() or s.error->>'code' = 'unconfirmed'
        or exists (select 1 from public.approvals a
          where a.ref_kind = 'schedule_slot' and a.ref_id = s.id and a.status in ('waiting', 'held'))));
    continue when (select count(*) from public.schedule_slots where deliverable_id = v_d.id and platform = v_platform)
      >= (v_rules->>'maxProposals')::integer;
    v_account := null;
    select id into v_account from public.social_accounts
    where user_id = v_d.user_id and platform = v_platform and status = 'connected';
    -- A post with no account to post to is not scheduled at all: it could only fail at its time and ask again.
    continue when v_d.kind = 'post' and v_account is null;
    -- The post card carried its time (cmo-review-3 1.2) for its first platform: approving the post approved it, so no
    -- schedule card asks. The other targets get a card each.
    v_taken := 'none';
    if v_d.kind = 'post' then
      v_taken := public.schedule_take_proposal(v_d, v_platform);
      if v_taken = 'taken' then
        v_n := v_n + 1;
        continue;
      end if;
    end if;
    v_at := public.schedule_pick_time(v_d.user_id, v_platform, v_d.id);
    continue when v_at is null;
    -- TikTok's posting guidelines: the founder picks the audience and turns on each interaction and disclosure;
    -- nothing starts on.
    insert into public.schedule_slots (user_id, deliverable_id, platform, account_id, mode, publish_at, jitter_seconds,
      window_ends_at, options)
    values (v_d.user_id, v_d.id, v_platform, v_account, case when v_account is null then 'intent' else 'publish' end,
      v_at, public.schedule_jitter(), v_at + make_interval(mins => (v_rules->>'windowMinutes')::integer),
      case when v_platform = 'tiktok' then '{"allow_comment": false, "allow_duet": false, "allow_stitch": false,
        "brand_organic": false, "brand_content": false}'::jsonb else '{}'::jsonb end
      || case when v_platform = 'x' and exists (select 1 from public.schedule_slots o
                where o.deliverable_id = v_d.id and o.platform = 'x' and o.options->>'as_thread' = 'true')
           then '{"as_thread": true}'::jsonb else '{}'::jsonb end)
    returning id into v_slot;
    -- The time the founder approved cannot be used: the card says why, as a missed post's card does.
    if v_taken not in ('none', 'taken') then
      update public.schedule_slots set error = jsonb_build_object('code', 'missed', 'message', v_taken) where id = v_slot;
    end if;
    perform public.approval_raise(v_d.user_id, 'schedule_slot', v_slot);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;


--
-- Name: schedule_ready_check(public.schedule_slots); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_ready_check(p_slot public.schedule_slots) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- No connected account: the founder downloads the video (or copies the post) and posts it, a video too
  -- (owner, 2026-11-13).
  if p_slot.mode = 'intent' then
    return;
  end if;
  if not exists (select 1 from public.social_accounts where id = p_slot.account_id and status = 'connected') then
    raise exception 'Reconnect your % account first.', public.schedule_platform_label(p_slot.platform) using errcode = 'P0001';
  end if;
  if p_slot.platform = 'tiktok' and jsonb_typeof(p_slot.options->'privacy') is distinct from 'string' then
    raise exception 'Choose who can see it on TikTok.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: schedule_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_rules() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select '{"minGapHours": 3, "windowMinutes": 15, "leadMinutes": 30, "horizonDays": 14, "maxProposals": 3, "jitterSeconds": 240, "platforms": {"x": {"times": ["09:00", "12:00", "15:00", "18:00", "21:00"], "dailyCap": 5}, "threads": {"times": ["09:00", "12:00"], "dailyCap": 2}, "linkedin": {"times": ["16:00"], "dailyCap": 1}, "facebook": {"times": ["09:00", "13:00"], "dailyCap": 2}, "tiktok": {"times": ["09:00", "13:00"], "dailyCap": 2}, "instagram": {"times": ["09:00"], "dailyCap": 1}, "youtube": {"times": ["16:00", "19:00"], "dailyCap": 2}}}'::jsonb $$;


--
-- Name: deliverables; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deliverables (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    order_id uuid NOT NULL,
    kind text NOT NULL,
    ref_kind text NOT NULL,
    ref_id uuid NOT NULL,
    status text DEFAULT 'ready'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_id uuid,
    post_id uuid,
    CONSTRAINT deliverables_kind_check CHECK ((kind = ANY (ARRAY['post'::text, 'caption'::text, 'video'::text, 'short'::text, 'slideshow'::text, 'image'::text, 'reply'::text, 'insight'::text, 'metric'::text, 'photo_post'::text]))),
    CONSTRAINT deliverables_parent_check CHECK (((parent_id IS NULL) OR (kind = 'caption'::text))),
    CONSTRAINT deliverables_post_image_check CHECK (((post_id IS NOT NULL) = (kind = 'image'::text))),
    CONSTRAINT deliverables_ref_kind_check CHECK ((ref_kind = ANY (ARRAY['content_item'::text, 'opportunity'::text, 'insight'::text, 'clip'::text, 'photo_post'::text]))),
    CONSTRAINT deliverables_status_check CHECK ((status = ANY (ARRAY['ready'::text, 'waiting_founder'::text, 'decided'::text])))
);


--
-- Name: schedule_take_proposal(public.deliverables, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_take_proposal(p_d public.deliverables, p_platform text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_rules jsonb := public.schedule_rules();
  v_item public.content_items;
  v_p jsonb;
  v_at timestamptz;
  v_gap interval := make_interval(hours => (v_rules->>'minGapHours')::integer);
  v_slot public.schedule_slots;
  v_snapshot jsonb;
  v_id uuid;
  v_gone constant text := 'The time you approved is no longer free. Pick a new one.';
begin
  -- "I posted it" approves and marks the post posted at once: nothing is scheduled for it.
  if coalesce(current_setting('opencmo.posted_self', true), '') = 'on' then
    return 'none';
  end if;
  -- A rewrite for this platform was not on the post card (daily core drafts D4): the founder sees it on its own
  -- schedule card before it goes out, so this slot does not ride on the post's approval.
  if public.post_variant_text(p_d.ref_id, p_platform) is not null then
    return 'none';
  end if;
  -- The approved time is used once, for the post's first slot on the platform; a slot asked again later (missed,
  -- expired, a Retry past its window) gets a new time on a card, as before.
  if exists (select 1 from public.schedule_slots where deliverable_id = p_d.id and platform = p_platform) then
    return 'none';
  end if;
  select * into v_item from public.content_items where id = p_d.ref_id and user_id = p_d.user_id
    and public.post_schedules(status, p_d.id);
  if not found then
    return 'none';
  end if;
  v_p := public.post_proposal_snapshot(v_item.body);
  if v_p is null or v_p->>'platform' is distinct from p_platform then
    return 'none';
  end if;
  v_at := (v_p->>'at')::timestamptz;
  if v_at < now() + interval '1 minute' then
    return 'The time you approved has passed. Pick a new one.';
  end if;
  -- The founder's own pick is kept next to another post (`schedule_change` keeps it too); the picked one is not.
  if (v_item.body->'proposed'->>'picked' is distinct from 'founder' and exists (select 1 from public.schedule_slots
        where user_id = p_d.user_id and platform = p_platform and deliverable_id <> p_d.id
          and status in ('proposed', 'waiting', 'due', 'reminded', 'publishing', 'published')
          and publish_at > v_at - v_gap and publish_at < v_at + v_gap))
     or public.schedule_day_count(p_d.user_id, p_platform, v_at, null)
        >= (v_rules->'platforms'->p_platform->>'dailyCap')::integer then
    return v_gone;
  end if;
  -- Copy and open was approved, but an account is connected now: the founder decides again with the account.
  if v_p->>'mode' = 'intent' and exists (select 1 from public.social_accounts
      where user_id = p_d.user_id and platform = p_platform and status = 'connected') then
    return 'You connected ' || public.schedule_platform_label(p_platform) || ' since you approved it. Check the time and the account.';
  end if;
  v_slot.user_id := p_d.user_id;
  v_slot.deliverable_id := p_d.id;
  v_slot.platform := p_platform;
  v_slot.mode := v_p->>'mode';
  v_slot.account_id := case when v_slot.mode = 'publish' then (v_p->>'account_id')::uuid end;
  v_slot.options := '{}'::jsonb;
  if v_slot.mode = 'publish' and not exists (select 1 from public.social_accounts
      where id = v_slot.account_id and user_id = p_d.user_id and platform = p_platform) then
    return 'Reconnect your ' || public.schedule_platform_label(p_platform) || ' account first.';
  end if;
  begin
    perform public.schedule_ready_check(v_slot);
  exception when others then
    -- Its own words ("Reconnect your Threads account first."): the card shows why, not a time that is taken.
    return left(sqlerrm, 300);
  end;
  begin
    insert into public.schedule_slots (user_id, deliverable_id, platform, account_id, mode, publish_at, jitter_seconds,
      window_ends_at, options, status)
    values (v_slot.user_id, v_slot.deliverable_id, p_platform, v_slot.account_id, v_slot.mode, v_at, public.schedule_jitter(),
      v_at + make_interval(mins => (v_rules->>'windowMinutes')::integer), v_slot.options, 'waiting')
    returning * into v_slot;
  exception when unique_violation then
    return v_gone;
  end;
  -- The approval the firing checks (`schedule_approval_holds`): the slot as it is now, decided with the post card.
  v_snapshot := public.approval_snapshot('schedule_slot', v_slot.id);
  insert into public.approvals (user_id, kind, department, ref_kind, ref_id, snapshot, content_hash, post_at, account,
    status, decided_at, decided_via)
  values (v_slot.user_id, 'schedule', 'schedule', 'schedule_slot', v_slot.id, v_snapshot, public.approval_hash(v_snapshot),
    v_at, left(v_snapshot->>'handle', 100), 'approved', now(),
    coalesce(nullif(current_setting('opencmo.decided_via', true), ''), 'app'))
  returning id into v_id;
  update public.schedule_slots set approval_id = v_id, updated_at = now() where id = v_slot.id;
  return 'taken';
end;
$$;


--
-- Name: schedule_timezone(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_timezone(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select coalesce((select timezone from public.profiles where id = p_user), 'UTC') $$;


--
-- Name: schedule_variant_changed(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.schedule_variant_changed(p_item uuid, p_platform text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slot public.schedule_slots;
begin
  for v_slot in
    select s.* from public.schedule_slots s join public.deliverables d on d.id = s.deliverable_id
    where d.ref_kind = 'content_item' and d.ref_id = p_item and s.platform = p_platform and s.status in ('proposed', 'waiting')
    for update of s
  loop
    if v_slot.status = 'waiting' then
      update public.schedule_slots set status = 'proposed', updated_at = now() where id = v_slot.id;
    end if;
    perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
  end loop;
end;
$$;


--
-- Name: send_feedback(text, text, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_feedback(p_category text, p_summary text, p_details text DEFAULT NULL::text, p_severity text DEFAULT NULL::text, p_clip_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_id uuid;
begin
  if p_category is null or p_category not in ('missing_capability', 'wrong_result', 'confusing_ux', 'failure', 'suggestion') then
    raise exception 'Unknown feedback category.' using errcode = '22023';
  end if;
  if p_summary is null or btrim(p_summary) = '' or char_length(p_summary) > 300 then
    raise exception 'Write a one-line summary under 300 characters.' using errcode = '22023';
  end if;
  if p_details is not null and char_length(p_details) > 4000 then
    raise exception 'Feedback details are longer than 4000 characters.' using errcode = '22023';
  end if;
  if p_severity is not null and p_severity not in ('low', 'medium', 'high') then
    raise exception 'Unknown feedback severity.' using errcode = '22023';
  end if;
  -- Clip của người khác: bỏ liên kết, không báo lỗi (phản hồi vẫn có giá trị).
  if p_clip_id is not null and not exists (
    select 1 from public.clips c join public.jobs j on j.id = c.job_id where c.id = p_clip_id and j.user_id = v_user
  ) then
    p_clip_id := null;
  end if;
  if not public.rate_limit_hit('feedback', 20, 3600) then
    raise exception 'Too much feedback in a short time. Try again later.' using errcode = 'P0001';
  end if;
  insert into public.editor_feedback (user_id, clip_id, category, summary, details, severity)
  values (v_user, p_clip_id, p_category, btrim(p_summary), nullif(btrim(coalesce(p_details, '')), ''), p_severity)
  returning id into v_id;
  return v_id;
end;
$$;


--
-- Name: set_autopilot_paused(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_autopilot_paused(p_paused boolean) RETURNS TABLE(autopilot_platforms text[], autopilot_hours smallint, autopilot_note text, autopilot_paused boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
begin
  if p_paused is null then
    raise exception 'Say whether autopilot is on or off.' using errcode = '22023';
  end if;
  update public.profiles p set autopilot_paused = p_paused where p.id = v_user;
  if not found then
    raise exception 'Profile not found.' using errcode = 'P0002';
  end if;
  if p_paused then
    update public.approvals a set auto_at = null
    where a.user_id = v_user and a.status in ('waiting', 'held') and a.auto_at is not null;
  end if;
  return query
    select p.autopilot_platforms, p.autopilot_hours, p.autopilot_note, p.autopilot_paused
    from public.profiles p where p.id = v_user;
end;
$$;


--
-- Name: set_default_brand_kit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_default_brand_kit(p_id uuid) RETURNS public.brand_kits
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.brand_kits;
begin
  if not exists(select 1 from public.brand_kits where id = p_id and user_id = v_user) then
    raise exception 'Brand kit not found.' using errcode = 'P0002';
  end if;
  update public.brand_kits set is_default = false where user_id = v_user and is_default and id <> p_id;
  update public.brand_kits set is_default = true where id = p_id returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: set_job_storage_expiry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_job_storage_expiry() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.status::text in ('done', 'failed', 'cancelled')
     and new.status is distinct from old.status then
    new.expires_at := coalesce(new.finished_at, now()) + interval '7 days';
  elsif new.status::text in ('queued', 'running')
        and old.status::text in ('done', 'failed', 'cancelled') then
    -- A retry needs a fresh window so the cron does not clean the source mid-run.
    new.expires_at := now() + interval '7 days';
  end if;
  return new;
end;
$$;


--
-- Name: set_project_pinned(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_project_pinned(p_job_id uuid, p_pinned boolean) RETURNS public.jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_user uuid:=public.require_user(); v_job public.jobs;
begin
  update public.jobs set pinned=coalesce(p_pinned,false) where id=p_job_id and user_id=v_user returning * into v_job;
  if not found then raise exception 'Project not found.' using errcode='P0002'; end if;
  return v_job;
end; $$;


--
-- Name: settle_job_credits(uuid, numeric, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.settle_job_credits(p_job_id uuid, p_duration_seconds numeric, p_operation_key text DEFAULT NULL::text, p_attempt_id uuid DEFAULT NULL::uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid;
  v_status public.job_status;
  v_attempt uuid;
  v_prev jsonb;
  v_ok boolean;
  v_spent int;
  v_actual int;
  v_diff int;
begin
  select user_id into v_user from public.jobs where id = p_job_id;
  if v_user is null then
    raise exception 'No such job: %', p_job_id;
  end if;

  perform public.lock_credit_owner(v_user);

  if p_operation_key is not null then
    select result into v_prev
    from public.worker_operations where operation_key = p_operation_key;
    if found then
      return (v_prev->>'ok')::boolean;
    end if;
  end if;

  select status, attempt_id into v_status, v_attempt
  from public.jobs where id = p_job_id;

  if v_status <> 'running'
     or (p_attempt_id is not null and v_attempt is distinct from p_attempt_id) then
    v_ok := null;
  else
    -- 1 credit = 1 phút nguồn, làm tròn lên. Video 30 giây vẫn tính 1 phút.
    v_actual := greatest(1, ceil(coalesce(p_duration_seconds, 0) / 60.0)::int);
    v_spent := public.job_credits_spent(p_job_id);
    v_diff := v_actual - v_spent;
    v_ok := true;

    if v_diff > 0 and public.credit_balance(v_user) < v_diff then
      perform public.credit_refund(v_user, 'job', p_job_id, 'Refund: not enough credits for the real length', p_job_id);
      v_ok := false;
    elsif v_diff <> 0 then
      -- đang giữ − số thật = −v_diff.
      perform public.credit_settle(v_user, 'job', p_job_id, v_actual, 'Adjusted to real video length', p_job_id);
    end if;
  end if;

  if p_operation_key is not null then
    insert into public.worker_operations (operation_key, job_id, kind, result)
    values (p_operation_key, p_job_id, 'settle', jsonb_build_object('ok', v_ok));
  end if;

  return v_ok;
end;
$$;


--
-- Name: short_batch_create(uuid, text, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.short_batch_create(p_parent_clip_id uuid, p_parent_hash text, p_order_id uuid, p_shorts jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_parent public.clips := public.owned_clip(p_parent_clip_id, v_user);
  v_project public.editor_projects;
  v_batch uuid;
  v_item jsonb;
  v_clip uuid;
  v_short uuid;
  v_idx integer;
  v_out jsonb := '[]'::jsonb;
  v_start numeric;
  v_end numeric;
begin
  if not public.studio_brain_call() then
    raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
  end if;
  if v_parent.kind = 'short' then
    raise exception 'A short is not cut into shorts.' using errcode = 'P0001';
  end if;
  select * into v_project from public.editor_projects where clip_id = p_parent_clip_id for update;
  if not found or p_parent_hash is null or v_project.finished_hash is distinct from p_parent_hash
     or p_parent_hash is distinct from public.editor_document_hash(v_project.document) then
    raise exception 'This edit changed after it was marked finished. Mark it finished again to cut shorts.' using errcode = 'P0001';
  end if;
  if p_order_id is not null and not exists (select 1 from public.work_orders where id = p_order_id and user_id = v_user) then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if p_shorts is null or jsonb_typeof(p_shorts) <> 'array' or jsonb_array_length(p_shorts) not between 1 and 3 then
    raise exception 'A batch has 1 to 3 shorts.' using errcode = '22023';
  end if;
  -- One batch at a time per finished version: a retry of the same cut does not double it.
  if exists (select 1 from public.short_batches where parent_clip_id = p_parent_clip_id and parent_hash = p_parent_hash
             and status not in ('sent_back', 'failed', 'cancelled')) then
    raise exception 'Shorts are already being cut from this version.' using errcode = 'P0001';
  end if;
  -- Short edits take the next free negative index of the parent's job (uploads use 0 and up, blank edits -1).
  perform 1 from public.jobs where id = v_parent.job_id for update;
  insert into public.short_batches (user_id, parent_clip_id, parent_hash, order_id, status)
  values (v_user, p_parent_clip_id, p_parent_hash, p_order_id, 'rendering')
  returning id into v_batch;
  for v_item in select * from jsonb_array_elements(p_shorts) loop
    if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item->'document') is distinct from 'object'
       or jsonb_typeof(v_item->'source_start') is distinct from 'number' or jsonb_typeof(v_item->'source_end') is distinct from 'number'
       or char_length(coalesce(v_item->>'hook', '')) not between 1 and 120
       or char_length(coalesce(v_item->>'title', '')) not between 1 and 60
       or char_length(coalesce(v_item->>'reason', '')) not between 1 and 300 then
      raise exception 'A short needs its range, hook, title, reason and edit.' using errcode = '22023';
    end if;
    v_start := (v_item->>'source_start')::numeric;
    v_end := (v_item->>'source_end')::numeric;
    v_idx := (select least(coalesce(min(idx), 0), -1) - 1 from public.clips where job_id = v_parent.job_id);
    insert into public.clips (job_id, idx, hook, start_seconds, end_seconds, kind, parent_clip_id)
    values (v_parent.job_id, v_idx, v_item->>'title', 0, v_end - v_start, 'short', p_parent_clip_id)
    returning id into v_clip;
    insert into public.editor_projects (clip_id, document, manifest)
    values (v_clip, v_item->'document', v_project.manifest);
    -- Edited and voice-over transcripts are stored per clip: the short's captions read the parent's.
    insert into public.editor_transcripts (clip_id, hash, body)
    select v_clip, t.hash, t.body from public.editor_transcripts t
    where t.clip_id = p_parent_clip_id
      and t.hash in (select (regexp_matches((v_item->'document')::text, 'assets/transcripts/([0-9a-f]{64})\.json', 'g'))[1])
    on conflict do nothing;
    insert into public.shorts (user_id, batch_id, parent_clip_id, short_clip_id, source_start, source_end, hook, reason, status)
    values (v_user, v_batch, p_parent_clip_id, v_clip, v_start, v_end, v_item->>'hook', v_item->>'reason', 'rendering')
    returning id into v_short;
    v_out := v_out || jsonb_build_array(jsonb_build_object('short_id', v_short, 'short_clip_id', v_clip));
  end loop;
  return jsonb_build_object('batch_id', v_batch, 'shorts', v_out);
end;
$$;


--
-- Name: short_batch_settle(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.short_batch_settle(p_batch_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_batch public.short_batches;
  v_files jsonb;
begin
  select * into v_batch from public.short_batches where id = p_batch_id for update;
  if not found or v_batch.status <> 'rendering' or exists (
      select 1 from public.shorts where batch_id = v_batch.id and status in ('building', 'rendering')) then
    return;
  end if;
  if exists (select 1 from public.shorts where batch_id = v_batch.id and status = 'ready') then
    -- P6 S4: each ready short's full-size render of its edit as it is now; the batch stays `rendering` while checked.
    select jsonb_agg(jsonb_build_object('path', r.output_path, 'clip_id', s.short_clip_id) order by s.source_start, s.id)
    into v_files
    from public.shorts s
    left join public.editor_projects p on p.clip_id = s.short_clip_id
    left join lateral (
      select t.output_path from public.tasks t
      where t.clip_id = s.short_clip_id and t.kind = 'render_document' and t.status = 'done'
        and t.settings_hash = public.editor_document_hash(p.document)
      order by t.finished_at desc nulls last, t.created_at desc limit 1
    ) r on true
    where s.batch_id = v_batch.id and s.status = 'ready';
    if public.look_check_begin(v_batch.user_id, 'short_batch', v_batch.id, v_batch.order_id, v_batch.parent_hash, v_files) then
      return;
    end if;
    update public.short_batches set status = 'waiting_founder' where id = v_batch.id;
    perform public.approval_raise(v_batch.user_id, 'short_batch', v_batch.id);
    if v_batch.order_id is not null then
      perform public.work_order_wait_founder(v_batch.order_id, 'Shorts are ready for you');
    end if;
  else
    update public.short_batches set status = 'failed', error = 'Every short failed to render.' where id = v_batch.id;
    if v_batch.order_id is not null and exists (select 1 from public.work_orders
        where id = v_batch.order_id and status not in ('done', 'failed', 'cancelled')) then
      perform public.work_order_move(v_batch.order_id, 'failed', null,
        jsonb_build_object('code', 'render_failed', 'message', 'Every short failed to render.', 'retryable', true));
    end if;
  end if;
end;
$$;


--
-- Name: short_render_refused(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.short_render_refused(p_short_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_short public.shorts;
begin
  if not public.studio_brain_call() then
    raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
  end if;
  select * into v_short from public.shorts where id = p_short_id and user_id = v_user for update;
  if not found then
    raise exception 'Short not found.' using errcode = 'P0002';
  end if;
  if v_short.status <> 'rendering' then
    return;
  end if;
  update public.shorts set status = 'failed' where id = v_short.id;
  perform public.short_batch_settle(v_short.batch_id);
end;
$$;


--
-- Name: signup_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signup_credits() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 0 $$;


--
-- Name: slice_transcript(jsonb, numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.slice_transcript(p_body jsonb, p_in numeric, p_out numeric) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(segment order by ord), '[]'::jsonb)
  from (
    select s.ord,
      case when kept.total = kept.n then s.seg
           else jsonb_build_object('text', kept.text, 'words', kept.words) end as segment
    from jsonb_array_elements(p_body) with ordinality as s(seg, ord)
    cross join lateral (
      select count(*) filter (where (w ->> 'start')::numeric >= p_in and (w ->> 'start')::numeric < p_out) as n,
             count(*) as total,
             coalesce(jsonb_agg(w order by wi) filter (where (w ->> 'start')::numeric >= p_in and (w ->> 'start')::numeric < p_out), '[]'::jsonb) as words,
             string_agg(w ->> 'text', ' ' order by wi) filter (where (w ->> 'start')::numeric >= p_in and (w ->> 'start')::numeric < p_out) as text
      from jsonb_array_elements(s.seg -> 'words') with ordinality as x(w, wi)
    ) kept
    where kept.n > 0
  ) parts;
$$;


--
-- Name: slot_platform_of(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.slot_platform_of(p_label text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select replace(public.platform_profile_id(p_label), '_caption', '') $$;


--
-- Name: snapshot_editor_revision(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.snapshot_editor_revision(p_clip_id uuid, p_document_hash text) RETURNS public.editor_revisions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_row public.editor_projects;
  v_latest public.editor_revisions;
  v_number int;
  v_revision public.editor_revisions;
begin
  if p_document_hash is null or p_document_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid project fingerprint.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);

  select p.* into v_row
  from public.editor_projects p
  where p.clip_id = p_clip_id
  for update;

  if not found then
    raise exception 'This clip has no editor project yet.' using errcode = 'P0002';
  end if;

  if public.editor_document_hash(v_row.document) <> p_document_hash then
    raise exception 'This project changed while it was being exported. Try again.'
      using errcode = 'P0409', detail = public.editor_json(p_clip_id)::text;
  end if;

  select r.* into v_latest
  from public.editor_revisions r
  where r.clip_id = p_clip_id and r.kind = 'export'
  order by r.number desc
  limit 1;

  if found and v_latest.source_hash = p_document_hash then
    return v_latest;
  end if;

  select coalesce(max(r.number), 0) + 1 into v_number
  from public.editor_revisions r
  where r.clip_id = p_clip_id;

  insert into public.editor_revisions (clip_id, number, source_hash, document, kind)
  values (p_clip_id, v_number, p_document_hash, v_row.document, 'export')
  returning * into v_revision;

  return v_revision;
end;
$_$;


--
-- Name: snapshot_editor_variant(uuid, text, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.snapshot_editor_variant(p_clip_id uuid, p_document_hash text, p_document jsonb, p_label text) RETURNS public.editor_revisions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_user uuid := public.require_user();
  v_row public.editor_projects;
  v_hash text;
  v_number int;
  v_revision public.editor_revisions;
begin
  if p_document_hash is null or p_document_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid project fingerprint.' using errcode = '22023';
  end if;
  if p_label is null or char_length(trim(p_label)) = 0 or char_length(p_label) > 200 then
    raise exception 'An export version needs a short label.' using errcode = '22023';
  end if;
  if not public.editor_document_shape_ok(p_document) or octet_length(p_document::text) >= 262144 then
    raise exception 'This version of the project could not be read.' using errcode = '22023';
  end if;

  perform public.owned_clip(p_clip_id, v_user);

  select p.* into v_row from public.editor_projects p where p.clip_id = p_clip_id for update;
  if not found then
    raise exception 'This clip has no editor project yet.' using errcode = 'P0002';
  end if;
  if public.editor_document_hash(v_row.document) <> p_document_hash then
    raise exception 'This project changed while it was being exported. Try again.'
      using errcode = 'P0409', detail = public.editor_json(p_clip_id)::text;
  end if;

  v_hash := public.editor_document_hash(p_document);
  select coalesce(max(r.number), 0) + 1 into v_number from public.editor_revisions r where r.clip_id = p_clip_id;

  insert into public.editor_revisions (clip_id, number, source_hash, document, kind, label)
  values (p_clip_id, v_number, v_hash, p_document, 'export', trim(p_label))
  returning * into v_revision;
  return v_revision;
end;
$_$;


--
-- Name: social_account_drop(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_account_drop(p_user uuid, p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_slots uuid[];
  v_dropped uuid[];
  v_slot uuid;
begin
  if not exists (select 1 from public.social_accounts where id = p_id and user_id = p_user) then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;
  -- A post has nowhere to go without the account: its slot and its card are dropped.
  with gone as (
    update public.schedule_slots s
    set status = 'cancelled', account_id = null, lease_until = null, updated_at = now()
    from public.deliverables d
    where d.id = s.deliverable_id and d.kind = 'post'
      and s.account_id = p_id and s.user_id = p_user and s.status in ('proposed', 'waiting')
    returning s.id
  )
  select coalesce(array_agg(id), '{}') into v_dropped from gone;
  -- A video or a photo post is the founder's own file: it still asks, to be posted by hand.
  with moved as (
    update public.schedule_slots
    set account_id = null, mode = 'intent', status = 'proposed', updated_at = now()
    where account_id = p_id and user_id = p_user and status in ('proposed', 'waiting')
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_slots from moved;
  delete from public.social_accounts where id = p_id and user_id = p_user;
  foreach v_slot in array v_dropped loop
    perform public.approval_close('schedule_slot', v_slot, 'cancelled');
  end loop;
  foreach v_slot in array v_slots loop
    perform public.approval_raise(p_user, 'schedule_slot', v_slot);
  end loop;
end;
$$;


--
-- Name: social_account_mark(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_account_mark(p_zernio_account_id text, p_status text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_account public.social_accounts;
  v_slot public.schedule_slots;
  v_n integer := 0;
begin
  if p_status not in ('connected', 'disconnected', 'error') then
    raise exception 'Unknown account status.' using errcode = '22023';
  end if;
  update public.social_accounts set status = p_status, updated_at = now()
  where zernio_account_id = p_zernio_account_id returning * into v_account;
  if v_account.id is null or p_status = 'connected' then
    return 0;
  end if;
  for v_slot in select * from public.schedule_slots where account_id = v_account.id and status = 'waiting' for update loop
    update public.schedule_slots set status = 'proposed', updated_at = now() where id = v_slot.id;
    perform public.approval_raise(v_slot.user_id, 'schedule_slot', v_slot.id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;


--
-- Name: social_account_remove(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_account_remove(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.social_account_drop(public.require_user(), p_id);
end;
$$;


--
-- Name: social_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.social_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    provider text DEFAULT 'zernio'::text NOT NULL,
    platform text NOT NULL,
    handle text NOT NULL,
    avatar_url text,
    zernio_account_id text NOT NULL,
    status text DEFAULT 'connected'::text NOT NULL,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_accounts_avatar_url_check CHECK (((avatar_url ~ '^https://'::text) AND (char_length(avatar_url) <= 1000))),
    CONSTRAINT social_accounts_handle_check CHECK (((char_length(handle) >= 1) AND (char_length(handle) <= 100))),
    CONSTRAINT social_accounts_platform_check CHECK ((platform = ANY (ARRAY['x'::text, 'threads'::text, 'linkedin'::text, 'facebook'::text, 'tiktok'::text, 'youtube'::text, 'instagram'::text]))),
    CONSTRAINT social_accounts_provider_check CHECK ((provider = 'zernio'::text)),
    CONSTRAINT social_accounts_status_check CHECK ((status = ANY (ARRAY['connected'::text, 'disconnected'::text, 'error'::text]))),
    CONSTRAINT social_accounts_zernio_account_id_check CHECK (((char_length(zernio_account_id) >= 1) AND (char_length(zernio_account_id) <= 100)))
);


--
-- Name: social_account_save(uuid, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.social_account_save(p_user uuid, p_platform text, p_handle text, p_avatar_url text, p_zernio_account_id text) RETURNS public.social_accounts
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.social_accounts;
  v_d uuid;
begin
  if not exists (select 1 from public.zernio_profiles where user_id = p_user) then
    raise exception 'Connect starts with a Zernio profile.' using errcode = 'P0001';
  end if;
  if not public.cmo_paid(p_user) and not exists (
    select 1 from public.social_accounts
    where user_id = p_user and platform = p_platform and zernio_account_id = p_zernio_account_id and status = 'connected'
  ) then
    perform public.cmo_plan_required();
  end if;
  insert into public.social_accounts (user_id, platform, handle, avatar_url, zernio_account_id)
  values (p_user, p_platform, left(trim(p_handle), 100), nullif(trim(coalesce(p_avatar_url, '')), ''), p_zernio_account_id)
  on conflict (user_id, platform) do update
    set handle = excluded.handle, avatar_url = excluded.avatar_url, zernio_account_id = excluded.zernio_account_id,
        status = 'connected', connected_at = case when social_accounts.zernio_account_id = excluded.zernio_account_id
          then social_accounts.connected_at else now() end,
        updated_at = now()
  returning * into v_row;
  if v_row.status = 'connected' then
    for v_d in
      select d.id from public.deliverables d
      join public.content_items c on c.id = d.ref_id and c.user_id = p_user
      where d.user_id = p_user and d.kind = 'post' and d.ref_kind = 'content_item' and d.status = 'decided'
        and c.department = 'post' and c.status = 'approved' and c.day >= current_date
        and p_platform = any(public.post_targets(c.id))
    loop
      begin
        perform public.schedule_propose(v_d);
      exception when others then
        raise warning 'schedule after connect failed for deliverable %: %', v_d, sqlerrm;
      end;
    end loop;
  end if;
  return v_row;
end;
$$;


--
-- Name: start_cmo_run(text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_cmo_run(p_kind text, p_input jsonb) RETURNS public.cmo_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.cmo_runs;
begin
  if p_kind is distinct from 'onboard' then
    raise exception 'Unknown task.' using errcode = '22023';
  end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or octet_length(p_input::text) > 4096 then
    raise exception 'This request is not valid.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':cmo_run', 1713));

  update public.cmo_runs set status = 'failed', error = 'Timed out.', finished_at = now()
  where user_id = v_user and kind = 'onboard' and status = 'running' and created_at < now() - interval '10 minutes';

  if exists(select 1 from public.cmo_runs where user_id = v_user and kind = p_kind and status = 'running') then
    raise exception 'Your marketing plan is already being built. Give it a minute.' using errcode = 'P0001';
  end if;
  -- Runs that failed on our side (a site we could not read, a model error) do not count; the 5-a-day cap below
  -- still bounds the retries.
  if not public.cmo_paid(v_user)
     and (select count(*) from public.cmo_runs where user_id = v_user and kind = p_kind and status <> 'failed') >= public.cmo_free_onboard_runs() then
    perform public.cmo_plan_required();
  end if;
  if (select count(*) from public.cmo_runs
      where user_id = v_user and kind = p_kind and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You can rebuild your plan 5 times a day. Try again tomorrow, or edit the documents directly.' using errcode = 'P0001';
  end if;

  insert into public.cmo_runs (user_id, kind, input) values (v_user, p_kind, p_input) returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: store_transcript_slice(uuid, jsonb, numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.store_transcript_slice(p_clip_id uuid, p_body jsonb, p_in numeric, p_out numeric) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_body text := public.slice_transcript(p_body, p_in, p_out)::text;
  v_hash text;
begin
  perform public.check_transcript_body(v_body);
  v_hash := encode(sha256(convert_to(v_body, 'UTF8')), 'hex');
  insert into public.editor_transcripts (clip_id, hash, body)
  values (p_clip_id, v_hash, v_body)
  on conflict (clip_id, hash) do nothing;
  return v_hash;
end;
$$;


--
-- Name: studio_brain_call(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_brain_call() RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  return coalesce(auth.jwt()->>'opencmo_actor', '') = 'brain';
end;
$$;


--
-- Name: studio_look_sendback_unchanged(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_look_sendback_unchanged(p_check uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_check public.look_checks;
begin
  update public.look_checks set status = 'failed', settled_at = now()
  where id = p_check and status = 'claimed'
  returning * into v_check;
  if not found then
    return false;
  end if;
  perform public.look_check_raise(v_check);
  return true;
end;
$$;


--
-- Name: studio_look_sendbacks_claim(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_look_sendbacks_claim(p_limit integer) RETURNS TABLE(check_id uuid, ref_kind text, ref_id uuid, user_id uuid, order_id uuid, look jsonb)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_stale public.look_checks;
begin
  for v_stale in
    select c.* from public.look_checks c
    where c.status = 'claimed' and c.claimed_at < now() - interval '1 hour'
      and not exists (select 1 from public.look_checks r where r.ref_kind = c.ref_kind
                      and coalesce(r.order_id, r.ref_id) = coalesce(c.order_id, c.ref_id) and r.round = 1
                      and r.status <> 'superseded')
    for update skip locked
  loop
    update public.look_checks set status = 'failed', settled_at = now() where id = v_stale.id returning * into v_stale;
    perform public.look_check_raise_safe(v_stale);
  end loop;
  -- Five minutes of grace, so a settle still in flight is never raced.
  for v_stale in
    select c.* from public.look_checks c
    where c.status = 'checking' and c.created_at < now() - interval '5 minutes'
      and (c.task_id is null or exists (select 1 from public.tasks t where t.id = c.task_id
                                        and t.status in ('done', 'failed', 'cancelled')))
    order by c.created_at limit 50
    for update skip locked
  loop
    update public.look_checks set status = 'error', settled_at = now() where id = v_stale.id returning * into v_stale;
    perform public.look_check_raise_safe(v_stale);
  end loop;
  for v_stale in
    select c.* from public.look_checks c
    where c.status in ('passed', 'failed', 'error') and c.raised_at is null and c.settled_at < now() - interval '5 minutes'
    order by c.settled_at limit 50
    for update skip locked
  loop
    perform public.look_check_raise_safe(v_stale);
  end loop;
  return query
  with picked as (
    select c.id from public.look_checks c
    where c.status = 'sent_back'
    order by c.created_at
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update skip locked
  )
  update public.look_checks c set status = 'claimed', claimed_at = now()
  from picked where c.id = picked.id
  returning c.id, c.ref_kind, c.ref_id, c.user_id, c.order_id, c.result;
end;
$$;


--
-- Name: studio_order_hold(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_order_hold(p_order_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_held integer;
begin
  if not public.studio_brain_call() then
    raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.work_orders
    where id = p_order_id and user_id = v_user and kind in ('build_video', 'cut_shorts', 'build_slideshow', 'build_post_image')
      and status not in ('done', 'cancelled')
  ) then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  perform public.lock_credit_owner(v_user);
  v_held := public.credit_held('work_order', p_order_id);
  if v_held < public.studio_plan_hold() then
    perform public.credit_hold(v_user, 'work_order', p_order_id, public.studio_plan_hold() - v_held, 'CMO video team hold');
  end if;
  update public.work_orders set budget_credits = public.studio_plan_hold(), updated_at = now()
  where id = p_order_id and budget_credits < public.studio_plan_hold();
  return greatest(v_held, public.studio_plan_hold());
end;
$$;


--
-- Name: studio_order_move(uuid, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_order_move(p_id uuid, p_to text, p_text text DEFAULT NULL::text, p_error jsonb DEFAULT NULL::jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_status text := (select status from public.work_orders where id = p_id and kind in ('build_video', 'cut_shorts', 'build_slideshow', 'build_post_image'));
begin
  if v_status is null or v_status in ('done', 'failed', 'cancelled') or v_status = p_to then
    return;
  end if;
  -- A card waits on the founder (a batch card raised while the runner was still finishing): it stays waiting. An
  -- approved card goes back to work through the claims' `running`, never straight to `waiting_order`.
  if p_to = 'waiting_order' and v_status = 'waiting_founder' then
    return;
  end if;
  if p_to = 'waiting_founder' then
    perform public.work_order_wait_founder(p_id, p_text);
  elsif p_to in ('waiting_order', 'running') then
    if v_status <> 'running' then
      perform public.work_order_move(p_id, 'running');
    end if;
    if p_to = 'waiting_order' then
      perform public.work_order_move(p_id, 'waiting_order', p_text);
    end if;
  elsif p_to = 'failed' then
    perform public.work_order_move(p_id, 'failed', p_text, p_error);
  else
    raise exception 'The order runner cannot move an order to %.', p_to using errcode = '22023';
  end if;
end;
$$;


--
-- Name: studio_order_release_hold(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_order_release_hold() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_held integer;
  v_used integer;
  v_hold integer;
  v_covered integer;
begin
  if new.status not in ('done', 'failed', 'cancelled') or old.status in ('done', 'failed', 'cancelled') then
    return new;
  end if;
  perform public.lock_credit_owner(new.user_id);
  v_held := public.credit_held('work_order', new.id);
  if v_held <= 0 then
    return new;
  end if;
  v_used := public.agent_credits((select coalesce(sum(micro_usd), 0)::bigint from public.work_order_usage where order_id = new.id));
  -- The allowance studio_order_hold took. Usage past it was charged and counted by studio_record_usage already.
  v_hold := (select coalesce(-sum(delta), 0)::integer from public.credit_ledger
             where ref_kind = 'work_order' and ref_id = new.id and reason = 'CMO video team hold');
  v_covered := least(v_used, greatest(v_hold, 0));
  if v_used < v_held then
    perform public.credit_settle(new.user_id, 'work_order', new.id, v_used, 'CMO video team hold returned');
  end if;
  -- An AFTER trigger: work_order_spend's update of this row sees it already ended, so it does not come back here.
  perform public.work_order_spend(new.id, v_covered);
  return new;
end;
$$;


--
-- Name: studio_orders_claim(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_orders_claim(p_order uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 3) RETURNS SETOF public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_id uuid;
begin
  for v_id in
    select o.id from public.work_orders o
    where o.status = 'queued' and o.kind in ('build_video', 'cut_shorts', 'build_slideshow', 'build_post_image') and (p_order is null or o.id = p_order)
      and not public.cmo_paused(o.user_id)
      and not exists (select 1 from unnest(o.depends_on) d(id) left join public.work_orders w on w.id = d.id
                      where w.status is distinct from 'done')
    order by o.created_at
    limit greatest(1, least(coalesce(p_limit, 3), 10))
    for update skip locked
  loop
    return next public.work_order_move(v_id, 'running');
  end loop;
end;
$$;


--
-- Name: studio_plan_hold(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_plan_hold() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$ select 5 $$;


--
-- Name: studio_record_usage(uuid, text, integer, integer, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_record_usage(p_order_id uuid, p_model text, p_input integer, p_output integer, p_cache_read integer, p_cache_write integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_total bigint;
  v_credits integer;
  v_held integer;
  v_charge integer;
begin
  if not public.studio_brain_call() then
    raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.work_orders where id = p_order_id and user_id = v_user and kind in ('build_video', 'cut_shorts', 'build_slideshow', 'build_post_image')) then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if p_input is null or p_output is null or p_cache_read is null or p_cache_write is null
     or least(p_input, p_output, p_cache_read, p_cache_write) < 0 then
    raise exception 'Invalid usage.' using errcode = '22023';
  end if;
  perform public.lock_credit_owner(v_user);
  insert into public.work_order_usage (user_id, order_id, model, input_tokens, output_tokens, cache_read_tokens,
    cache_write_tokens, micro_usd)
  values (v_user, p_order_id, left(coalesce(nullif(p_model, ''), 'unknown'), 64), p_input, p_output, p_cache_read, p_cache_write,
    public.agent_micro_usd(p_model, p_input, p_output, p_cache_read, p_cache_write));
  select coalesce(sum(micro_usd), 0)::bigint into v_total from public.work_order_usage where order_id = p_order_id;
  v_credits := public.agent_credits(v_total);
  v_held := public.credit_held('work_order', p_order_id);
  if v_credits > v_held then
    v_charge := least(v_credits - v_held, greatest(public.credit_balance(v_user), 0));
    if v_charge > 0 then
      perform public.credit_settle(v_user, 'work_order', p_order_id, v_held + v_charge, 'CMO video team usage');
      perform public.work_order_spend(p_order_id, v_charge);
    end if;
  end if;
  return v_credits;
end;
$$;


--
-- Name: studio_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.studio_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    clip_id uuid NOT NULL,
    tool text NOT NULL,
    kind text NOT NULL,
    input jsonb NOT NULL,
    card jsonb NOT NULL,
    price_credits integer NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    order_id uuid,
    redo_of uuid,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decision text,
    decision_payload jsonb,
    generation_id uuid,
    next jsonb,
    wait_for uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    next_done_at timestamp with time zone,
    plan_input jsonb,
    claimed_at timestamp with time zone,
    CONSTRAINT studio_steps_card_check CHECK (((jsonb_typeof(card) = 'object'::text) AND (octet_length((card)::text) <= 32768))),
    CONSTRAINT studio_steps_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'edit'::text, 'redo'::text, 'cancel'::text]))),
    CONSTRAINT studio_steps_decision_payload_check CHECK (((decision_payload IS NULL) OR ((jsonb_typeof(decision_payload) = 'object'::text) AND (octet_length((decision_payload)::text) <= 2048)))),
    CONSTRAINT studio_steps_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT studio_steps_input_check CHECK (((jsonb_typeof(input) = 'object'::text) AND (octet_length((input)::text) <= 65536))),
    CONSTRAINT studio_steps_kind_check CHECK ((kind = ANY (ARRAY['script'::text, 'price'::text, 'slideshow'::text, 'post_image'::text]))),
    CONSTRAINT studio_steps_next_check CHECK (((next IS NULL) OR ((jsonb_typeof(next) = 'object'::text) AND (next ? 'tool'::text) AND (octet_length((next)::text) <= 65536)))),
    CONSTRAINT studio_steps_plan_input_check CHECK (((plan_input IS NULL) OR ((jsonb_typeof(plan_input) = 'object'::text) AND (octet_length((plan_input)::text) <= 65536)))),
    CONSTRAINT studio_steps_price_credits_check CHECK ((price_credits >= 0)),
    CONSTRAINT studio_steps_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'approved'::text, 'running'::text, 'done'::text, 'cancelled'::text, 'failed'::text]))),
    CONSTRAINT studio_steps_tool_check CHECK ((tool ~ '^[a-z_]{1,40}$'::text)),
    CONSTRAINT studio_steps_wait_for_check CHECK ((cardinality(wait_for) <= 60))
);


--
-- Name: studio_step_finish(uuid, text, text, uuid, jsonb, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_step_finish(p_id uuid, p_status text, p_error text DEFAULT NULL::text, p_generation_id uuid DEFAULT NULL::uuid, p_next jsonb DEFAULT NULL::jsonb, p_wait_for uuid[] DEFAULT NULL::uuid[]) RETURNS public.studio_steps
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.studio_steps;
  v_ok boolean;
begin
  if not public.studio_brain_call() then
    raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
  end if;
  select * into v_row from public.studio_steps where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'Step not found.' using errcode = 'P0002';
  end if;
  if v_row.status = p_status and p_next is null then
    return v_row;
  end if;
  v_ok := v_row.status = p_status or case v_row.status
    when 'waiting' then p_status = 'cancelled'
    when 'approved' then p_status in ('running', 'done', 'failed', 'cancelled')
    when 'running' then p_status in ('done', 'failed', 'cancelled')
    else false end;
  if not coalesce(v_ok, false) then
    raise exception 'A step cannot go from % to %.', v_row.status, p_status using errcode = 'P0001';
  end if;
  if p_status = 'failed' and nullif(trim(coalesce(p_error, '')), '') is null then
    raise exception 'A failed step needs its error.' using errcode = '22023';
  end if;
  if p_next is not null and (jsonb_typeof(p_next) <> 'object' or not p_next ? 'tool') then
    raise exception 'The next step is malformed.' using errcode = '22023';
  end if;
  -- A next step is set once, when the step itself runs: never on a step already done, failed or cancelled.
  if p_next is not null and v_row.status not in ('approved', 'running') then
    raise exception 'This step has already run.' using errcode = 'P0001';
  end if;
  -- The week's "credits used": what the step starts spending, recorded once as it leaves `approved` (a decide that
  -- failed spent nothing). A redone keyframe costs what its generation holds.
  if v_row.status = 'approved' and p_status in ('running', 'done') and v_row.order_id is not null then
    if v_row.decision = 'approve' then
      perform public.work_order_spend(v_row.order_id, v_row.price_credits);
    elsif v_row.decision = 'redo' and p_generation_id is not null then
      perform public.work_order_spend(v_row.order_id,
        coalesce((select credits_reserved from public.generations where id = p_generation_id and user_id = v_user), 0));
    end if;
  end if;
  if p_wait_for is not null and exists (select 1 from unnest(p_wait_for) w(id)
      where not exists (select 1 from public.generations g where g.id = w.id and g.user_id = v_user)) then
    raise exception 'A step only waits on the founder''s own generations.' using errcode = '22023';
  end if;
  update public.studio_steps
  set status = p_status,
      decision = case when v_row.status = 'waiting' then 'cancel' else decision end,
      decided_at = coalesce(decided_at, now()),
      error = case when p_status = 'failed' then left(p_error, 500) else error end,
      generation_id = coalesce(p_generation_id, generation_id),
      next = coalesce(p_next, next),
      wait_for = coalesce(p_wait_for, wait_for),
      next_done_at = case when p_next is not null then null else next_done_at end
  where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: studio_step_plan_input(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_step_plan_input(p_id uuid, p_input jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ update public.studio_steps set plan_input = p_input where id = p_id and plan_input is null $$;


--
-- Name: studio_step_raise(uuid, text, text, jsonb, jsonb, integer, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_step_raise(p_clip_id uuid, p_tool text, p_kind text, p_input jsonb, p_card jsonb, p_price_credits integer, p_order_id uuid DEFAULT NULL::uuid, p_redo_of uuid DEFAULT NULL::uuid) RETURNS public.studio_steps
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_row public.studio_steps;
begin
  if not public.studio_brain_call() then
    raise exception 'Only OpenCMO''s Studio team can do this.' using errcode = '42501';
  end if;
  perform public.owned_clip(p_clip_id, v_user);
  if p_tool is null or p_tool not in ('generate_media', 'add_3d_scene', 'add_voiceover', 'replace_background',
      'create_video', 'animate_video', 'redo_keyframe', 'edit_video', 'add_explainer', 'plan_video', 'request_export',
      'add_captions', 'translate_captions') then
    raise exception 'This Studio tool is not priced on a card.' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('script', 'price') or (p_kind = 'script' and p_tool not in ('create_video', 'plan_video')) then
    raise exception 'Only a storyboard is a script card.' using errcode = '22023';
  end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or p_card is null or jsonb_typeof(p_card) <> 'object' then
    raise exception 'This step is malformed.' using errcode = '22023';
  end if;
  -- A price card always says how long the video is (a redone keyframe too: the video it belongs to).
  if (p_kind = 'script' and jsonb_typeof(p_card->'beats') is distinct from 'array')
     or (p_kind = 'price' and (jsonb_typeof(p_card->'seconds') is distinct from 'number' or (p_card->>'seconds')::numeric <= 0
       or (p_card ? 'keyframes' and jsonb_typeof(p_card->'keyframes') <> 'array'))) then
    raise exception 'This step is malformed.' using errcode = '22023';
  end if;
  if p_price_credits is null or p_price_credits < 0 then
    raise exception 'A step needs its price.' using errcode = '22023';
  end if;
  if p_order_id is not null and not exists (select 1 from public.work_orders where id = p_order_id and user_id = v_user) then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if p_redo_of is not null and not exists (
      select 1 from public.studio_steps where id = p_redo_of and user_id = v_user and clip_id = p_clip_id) then
    raise exception 'The step this replaces was not found.' using errcode = 'P0002';
  end if;
  -- Cards are few by design (approval.md rule 3); a loop raising cards without end stops here.
  if (select count(*) from public.studio_steps where user_id = v_user and status = 'waiting') >= 20 then
    raise exception 'Too many Studio cards are waiting. Decide some first.' using errcode = 'P0001';
  end if;
  insert into public.studio_steps (user_id, clip_id, tool, kind, input, card, price_credits, order_id, redo_of)
  values (v_user, p_clip_id, p_tool, p_kind, p_input, p_card, p_price_credits, p_order_id, p_redo_of)
  returning * into v_row;
  return v_row;
end;
$$;


--
-- Name: studio_steps_claim(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_steps_claim(p_limit integer DEFAULT 5) RETURNS SETOF public.studio_steps
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.studio_steps;
begin
  for v_row in
    select s.* from public.studio_steps s
    join public.work_orders o on o.id = s.order_id
    where s.status = 'approved' and s.kind not in ('slideshow', 'post_image') and o.status not in ('done', 'failed', 'cancelled') and not public.cmo_paused(s.user_id)
      and (s.claimed_at is null or s.claimed_at < now() - interval '10 minutes')
    order by s.decided_at
    limit greatest(1, least(coalesce(p_limit, 5), 10))
    for update of s skip locked
  loop
    if v_row.claimed_at is not null then
      update public.studio_steps set status = 'failed', error = 'Studio stopped while starting this step.' where id = v_row.id;
      perform public.studio_order_move(v_row.order_id, 'failed', null, jsonb_build_object('code', 'step_interrupted',
        'message', 'Studio stopped while starting a step. Nothing more will run for it.', 'retryable', true));
      continue;
    end if;
    update public.studio_steps set claimed_at = now() where id = v_row.id returning * into v_row;
    perform public.studio_order_move(v_row.order_id, 'running');
    return next v_row;
  end loop;
end;
$$;


--
-- Name: studio_steps_ready(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_steps_ready(p_limit integer DEFAULT 5) RETURNS SETOF public.studio_steps
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.studio_steps;
begin
  for v_row in
    select s.* from public.studio_steps s
    join public.work_orders o on o.id = s.order_id
    where s.next is not null and s.next_done_at is null and o.status not in ('done', 'failed', 'cancelled')
      and not public.cmo_paused(s.user_id)
      and not exists (select 1 from unnest(s.wait_for) w(id) join public.generations g on g.id = w.id
                      where g.status in ('queued', 'running'))
    order by s.decided_at
    limit greatest(1, least(coalesce(p_limit, 5), 10))
    for update of s skip locked
  loop
    update public.studio_steps set next_done_at = now(), status = case when status = 'running' then 'done' else status end
    where id = v_row.id returning * into v_row;
    return next v_row;
  end loop;
end;
$$;


--
-- Name: studio_steps_sync(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_steps_sync() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if tg_op = 'DELETE' then
    perform public.approval_close('studio_step', old.id, 'cancelled');
    return old;
  end if;
  if new.status = 'waiting' then
    perform public.approval_raise(new.user_id, 'studio_step', new.id);
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'waiting' then
    return new;
  end if;
  perform public.approval_close('studio_step', new.id, case new.decision
    when 'approve' then 'approved' when 'edit' then 'edited' when 'redo' then 'edited' when 'cancel' then 'skipped'
    else 'cancelled' end);
  return new;
end;
$$;


--
-- Name: studio_video_budget(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_video_budget() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 60 $$;


--
-- Name: studio_work_count(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.studio_work_count() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select (
    (select count(*) from public.work_orders o where o.status = 'queued' and o.kind in ('build_video', 'cut_shorts', 'build_slideshow', 'build_post_image')
       and not public.cmo_paused(o.user_id)
       and not exists (select 1 from unnest(o.depends_on) d(id) left join public.work_orders w on w.id = d.id
                       where w.status is distinct from 'done'))
    + (select count(*) from public.studio_steps s join public.work_orders o on o.id = s.order_id
       where s.status = 'approved' and o.status not in ('done', 'failed', 'cancelled') and not public.cmo_paused(s.user_id)
         and (s.claimed_at is null or s.claimed_at < now() - interval '10 minutes'))
    + (select count(*) from public.studio_steps s join public.work_orders o on o.id = s.order_id
       where s.next is not null and s.next_done_at is null and o.status not in ('done', 'failed', 'cancelled')
         and not public.cmo_paused(s.user_id)
         and not exists (select 1 from unnest(s.wait_for) w(id) join public.generations g on g.id = w.id
                         where g.status in ('queued', 'running')))
  )::integer
$$;


--
-- Name: sync_asset_transcript_from_task(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_asset_transcript_from_task() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind <> 'transcribe_asset' or new.asset_id is null or new.status is not distinct from old.status then
    return new;
  end if;
  update public.media_assets
  set transcript_status = case new.status
    when 'running' then 'running'
    when 'queued' then 'queued'
    when 'done' then 'ready'
    else 'failed' end
  where id = new.asset_id and transcript_status <> 'ready';
  return new;
end;
$$;


--
-- Name: sync_generation_from_task(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_generation_from_task() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_generation public.generations;
begin
  if new.kind <> 'generate' or new.status is not distinct from old.status then
    return new;
  end if;
  select * into v_generation from public.generations where task_id = new.id for update;
  if not found or v_generation.status in ('done', 'failed', 'cancelled') then
    return new;
  end if;
  if new.status = 'running' then
    update public.generations set status = 'running' where id = v_generation.id;
  elsif new.status = 'queued' then
    update public.generations set status = 'queued' where id = v_generation.id;
  elsif new.status = 'cancelled' and v_generation.sent_at is not null then
    -- The worker sent the paid request (`mark_generation_sent`, right before the provider call):
    -- cancelling stops the result, not the bill. Until then nothing was paid, so a cancel while the
    -- worker downloads or checks inputs is refunded below, and so is one after a reclaim that never
    -- reached the provider; a reclaimed task that had reached it keeps its credits even when queued.
    update public.generations
    set status = 'cancelled',
        credits_final = greatest(public.credit_held('generation', v_generation.id), 0),
        error = null,
        finished_at = now()
    where id = v_generation.id;
    update public.tasks
    set status = 'failed', error = 'The shot before this one did not finish. Your credits were refunded.',
        finished_at = now()
    where status = 'awaiting_input'
      and id in (select task_id from public.generations where after_id = v_generation.id);
    update public.tasks
    set status = 'failed', error = 'A keyframe of this shot did not finish. Your credits were refunded.',
        finished_at = now()
    where status = 'awaiting_input'
      and id in (select task_id from public.generations where v_generation.id in (start_after_id, end_after_id));
  elsif new.status in ('failed', 'cancelled') then
    update public.generations
    set status = new.status,
        credits_final = 0,
        -- Lỗi chung của vòng lặp worker và của reclaim nói về "Rendering";
        -- người dùng đang sinh media, không render — thay bằng câu đúng việc.
        error = case when new.status = 'failed' then
          case when new.error is null or new.error ilike 'Rendering%'
            then 'Generation failed. Your credits were refunded.'
            else left(new.error, 500) end
        end,
        finished_at = now()
    where id = v_generation.id;
    perform public.credit_refund(v_generation.user_id, 'generation', v_generation.id, 'Generate refund', v_generation.job_id);
    -- Shots waiting to continue this one can never start: fail them too. Each runs this
    -- trigger in turn, so they are refunded and their own children follow.
    update public.tasks
    set status = 'failed', error = 'The shot before this one did not finish. Your credits were refunded.',
        finished_at = now()
    where status = 'awaiting_input'
      and id in (select task_id from public.generations where after_id = v_generation.id);
    update public.tasks
    set status = 'failed', error = 'A keyframe of this shot did not finish. Your credits were refunded.',
        finished_at = now()
    where status = 'awaiting_input'
      and id in (select task_id from public.generations where v_generation.id in (start_after_id, end_after_id));
  end if;
  return new;
end;
$$;


--
-- Name: sync_page_capture_from_task(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_page_capture_from_task() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind <> 'capture_page' or new.status is not distinct from old.status
     or new.status not in ('failed', 'cancelled') then
    return new;
  end if;
  update public.page_captures
  set status = 'failed', finished_at = now(),
      error = left(coalesce(nullif(new.error, ''), 'That page could not be opened.'), 500)
  where task_id = new.id and status = 'pending';
  return new;
end;
$$;


--
-- Name: sync_profile_email(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_profile_email() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;


--
-- Name: task_progress(uuid, uuid, real); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.task_progress(p_task_id uuid, p_attempt_id uuid, p_progress real) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with touched as (
    update public.tasks
    set progress = least(1, greatest(0, p_progress))
    where id = p_task_id and status = 'running' and attempt_id = p_attempt_id
    returning 1
  )
  select exists (select 1 from touched);
$$;


--
-- Name: tasks_look_check_settle(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tasks_look_check_settle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_check public.look_checks;
  v_pass boolean;
begin
  if new.kind <> 'look_check' or new.status not in ('done', 'failed', 'cancelled') or old.status = new.status then
    return new;
  end if;
  select * into v_check from public.look_checks where task_id = new.id and status = 'checking' for update;
  if not found then
    return new;
  end if;
  -- The status settles outside the raise's subtransaction: a failed raise must not leave the check `checking`.
  v_pass := case when new.status = 'done' and jsonb_typeof(new.output->'pass') = 'boolean' then (new.output->>'pass')::boolean end;
  update public.look_checks
  set status = case when v_pass is null then 'error' when v_pass then 'passed' when round = 0 then 'sent_back' else 'failed' end,
      result = case when new.status = 'done' and jsonb_typeof(new.output) = 'object' and octet_length(new.output::text) <= 65536
                    then new.output end,
      settled_at = now()
  where id = v_check.id
  returning * into v_check;
  if v_check.status <> 'sent_back' then
    perform public.look_check_raise_safe(v_check);
  end if;
  return new;
end;
$$;


--
-- Name: tasks_studio_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tasks_studio_rules() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_short public.shorts;
  v_order uuid;
  v_user uuid;
  v_step uuid;
  v_kind text;
  v_post public.work_orders;
begin
  if new.kind not in ('render_document', 'render_stills') or new.status not in ('done', 'failed', 'cancelled') or old.status = new.status
     or new.clip_id is null then
    return new;
  end if;
  -- A slideshow step waiting on its two renders (P5 S3): its card is raised once both are done. A post image step
  -- (P5 S3, B4) waits on its still only and needs no card: its post's card shows it.
  select s.id, s.kind into v_step, v_kind from public.studio_steps s
  where s.kind in ('slideshow', 'post_image') and s.status = 'running' and s.clip_id = new.clip_id
    and (s.input->>'mp4_task' = new.id::text or s.input->>'stills_task' = new.id::text);
  if v_step is not null then
    begin
      if v_kind = 'post_image' then
        perform public.studio_post_image_settle(v_step);
      else
        perform public.studio_slideshow_settle(v_step);
      end if;
    exception when others then
      raise warning 'slideshow render rule failed for task %: %', new.id, sqlerrm;
    end;
    return new;
  end if;
  -- A cancelled render settles a slideshow or post image step (above); shorts and long videos keep their rules.
  if new.kind <> 'render_document' or new.status = 'cancelled' then
    return new;
  end if;
  begin
    select * into v_short from public.shorts where short_clip_id = new.clip_id;
    if found then
      if v_short.status = 'rendering' then
        update public.shorts set status = case new.status when 'done' then 'ready' else 'failed' end where id = v_short.id;
      end if;
      perform public.short_batch_settle(v_short.batch_id);
      return new;
    end if;

    -- A long video an order is making, once the order has reached its render (a step whose next is the render):
    -- the founder's own exports of the edit before that neither raise card 3 nor fail the order.
    select s.order_id, s.user_id into v_order, v_user from public.studio_steps s
    join public.work_orders o on o.id = s.order_id
    where s.clip_id = new.clip_id and o.kind = 'build_video' and o.status not in ('done', 'failed', 'cancelled')
      and s.next->>'tool' = 'render'
    order by s.created_at desc limit 1;
    if v_order is null then
      -- The founder's own finished edit (C2): its `post_video` order, when this is the render of its finished hash.
      for v_post in
        select * from public.work_orders where kind = 'post_video' and status = 'running'
          and user_id = new.user_id and brief->>'clip_id' = new.clip_id::text
      loop
        perform public.post_video_render_settled(v_post, new);
      end loop;
      return new;
    end if;
    if new.status = 'done' then
      if new.settings_hash = (select public.editor_document_hash(document) from public.editor_projects where clip_id = new.clip_id) then
        -- P6 S4: the look check reads the full-size export first; it raises card 3 when it is done.
        if not public.look_check_begin(v_user, 'editor_project', new.clip_id, v_order, new.settings_hash,
            jsonb_build_array(jsonb_build_object('path', new.output_path, 'clip_id', new.clip_id))) then
          perform public.approval_raise(v_user, 'editor_project', new.clip_id);
          perform public.work_order_wait_founder(v_order, 'Your video is rendered');
        end if;
      end if;
    else
      perform public.work_order_move(v_order, 'failed', null, jsonb_build_object('code', 'render_failed',
        'message', left(coalesce(nullif(new.error, ''), 'The render failed.'), 200), 'retryable', true));
    end if;
  exception when others then
    raise warning 'studio render rule failed for task %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: thread_valid(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.thread_valid(p_body jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select jsonb_typeof(p_body->'thread') = 'array'
    and jsonb_array_length(p_body->'thread') between 5 and 8
    and not exists (select 1 from jsonb_array_elements(p_body->'thread') p
                    where jsonb_typeof(p) <> 'string' or char_length(p #>> '{}') not between 1 and 280)
    and p_body->'thread'->>0 = p_body->>'text';
$$;


--
-- Name: upload_reservation_allows(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.upload_reservation_allows(p_bucket text, p_name text, p_metadata jsonb) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists(
    select 1 from public.upload_reservations r
    where r.user_id = auth.uid() and r.bucket = p_bucket and r.object_name = p_name
      and r.status = 'reserved' and r.expires_at > now()
  );
$$;


--
-- Name: upload_usage(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.upload_usage() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'storage'
    AS $$
declare
  v_user uuid := public.require_user(); v_plan text; v_limits record;
  v_bytes bigint; v_objects bigint;
begin
  select coalesce(plan, 'free') into v_plan from public.profiles where id = v_user;
  select * into v_limits from public.plan_usage_limits(v_plan);
  select coalesce(sum(coalesce((metadata->>'size')::bigint, 0)), 0), count(*)
    into v_bytes, v_objects from storage.objects
    where bucket_id in ('sources','media','exports','photos')
      and (storage.foldername(name))[1] = v_user::text;
  return jsonb_build_object('bytes', v_bytes, 'limit', v_limits.stored_bytes,
    'objects', v_objects, 'objectLimit', v_limits.stored_objects);
end;
$$;


--
-- Name: use_media_transcript(uuid, uuid, numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.use_media_transcript(p_clip_id uuid, p_media_id uuid, p_source_in numeric DEFAULT 0, p_source_out numeric DEFAULT NULL::numeric) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_clip public.clips;
  v_asset public.media_assets;
  v_body text;
  v_in numeric;
  v_out numeric;
  v_hash text;
begin
  v_clip := public.owned_clip(p_clip_id, v_user);
  select * into v_asset from public.media_assets
  where id = p_media_id and user_id = v_user and job_id = v_clip.job_id
    and status <> 'rejected' and storage_path like 'media/%';
  if not found then
    raise exception 'This file is not stored with this project. Wait for it to finish uploading.' using errcode = 'P0002';
  end if;
  select body into v_body from public.media_transcripts where asset_id = v_asset.id;
  if v_body is null then
    return jsonb_build_object('status', case when v_asset.transcript_status in ('queued', 'running') then 'pending' else 'none' end);
  end if;
  v_in := greatest(0, coalesce(p_source_in, 0));
  v_out := coalesce(p_source_out, v_asset.duration, 1e9);
  if v_out <= v_in then
    raise exception 'Choose a longer part of the file.' using errcode = '22023';
  end if;
  v_hash := public.store_transcript_slice(p_clip_id, v_body::jsonb, v_in, v_out);
  return jsonb_build_object('status', 'ready', 'hash', v_hash, 'src', 'assets/transcripts/' || v_hash || '.json');
end;
$$;


--
-- Name: validate_reserved_upload_object(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_reserved_upload_object() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_size bigint := coalesce((new.metadata->>'size')::bigint, 0); v_res public.upload_reservations;
begin
  if new.bucket_id not in ('sources','media','exports') or v_size <= 0 then return new; end if;
  select * into v_res from public.upload_reservations
    where bucket=new.bucket_id and object_name=new.name and status='reserved' and expires_at>now();
  if not found then return new; end if;
  if v_size > v_res.declared_size
     or coalesce(new.metadata->>'mimetype',new.metadata->>'contentType','') not like 'video/%' then
    raise exception 'Upload does not match its reservation.' using errcode='22023';
  end if;
  return new;
end;
$$;


--
-- Name: voice_edit_phrase(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_edit_phrase(p_mode text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_mode
    when 'TOO_SALESY' then 'toned down the selling'
    when 'WRONG_VOICE' then 'rewrote it in their own voice'
    when 'INVENTED_CLAIM' then 'removed a claim that was not true'
    when 'TOO_LONG' then 'cut it shorter'
    when 'HOOK_REWRITTEN' then 'rewrote the first line'
    when 'CTA_REMOVED' then 'removed the closing ask'
    when 'FULL_REWRITE' then 'rewrote it'
    else null end
$$;


--
-- Name: voice_note_add(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_note_add(p_outcome_id uuid) RETURNS public.cmo_memories
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_owner uuid;
begin
  select user_id into v_owner from public.cmo_draft_outcomes where id = p_outcome_id;
  if v_owner is null
     or (v_user is not null and v_owner <> v_user)
     or (v_user is null and coalesce(auth.role(), '') <> 'service_role') then
    raise exception 'Decision not found.' using errcode = 'P0002';
  end if;
  return public.voice_note_write(p_outcome_id);
end;
$$;


--
-- Name: voice_note_cap(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_note_cap() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 60 $$;


--
-- Name: voice_note_days(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_note_days() RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 60 $$;


--
-- Name: voice_note_delete(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_note_delete(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := public.require_user();
  v_outcome uuid;
begin
  delete from public.cmo_memories where id = p_id and user_id = v_user and source_outcome is not null
  returning source_outcome into v_outcome;
  if not found then
    raise exception 'Voice note not found.' using errcode = 'P0002';
  end if;
  update public.cmo_draft_outcomes set voice_note_deleted_at = now() where id = v_outcome;
end;
$$;


--
-- Name: voice_note_write(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_note_write(p_outcome uuid, p_reason text DEFAULT NULL::text) RETURNS public.cmo_memories
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_o public.cmo_draft_outcomes;
  v_item public.content_items;
  v_label text;
  v_body text;
  v_row public.cmo_memories;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into v_o from public.cmo_draft_outcomes where id = p_outcome;
  if not found or v_o.department <> 'post' or v_o.voice_note_deleted_at is not null then
    return null;
  end if;
  select * into v_row from public.cmo_memories where source_outcome = p_outcome;
  if found then
    return v_row;
  end if;
  select * into v_item from public.content_items where id = v_o.item_id and user_id = v_o.user_id;
  if not found then
    return null;
  end if;
  v_label := coalesce(public.platform_profile(coalesce(v_o.platform, 'x'))->>'label', 'X');
  v_body := case
    when v_o.action = 'skip' and v_reason is not null then
      'Skipped a draft on ' || v_label || ' about "' || left(v_item.idea, 120) || '": ' || v_reason
    when v_o.action = 'approve' and v_item.final_text is not null
         and (v_o.edit_mode = 'NO_MEANINGFUL_EDIT' or v_o.similarity >= public.cmo_as_written()) then
      'Approved as written on ' || v_label || ': "' || v_item.final_text || '"'
    when v_o.action = 'approve' and v_item.final_text is not null and public.voice_edit_phrase(v_o.edit_mode) is not null then
      'Edited on ' || v_label || ' before approving (' || public.voice_edit_phrase(v_o.edit_mode) || '): "'
        || v_item.final_text || '"'
    end;
  if v_body is null then
    return null;
  end if;
  insert into public.cmo_memories (user_id, type, kind, topic, importance, body, source_outcome, expires_at, created_at)
  values (v_o.user_id, 'agent', 'preference', 'post', 1, left(v_body, 600), p_outcome,
    now() + make_interval(days => public.voice_note_days()), now())
  on conflict (source_outcome) where source_outcome is not null do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.cmo_memories where source_outcome = p_outcome;
    return v_row;
  end if;
  -- Over the cap, the oldest notes go: they weigh least anyway.
  delete from public.cmo_memories where id in (
    select id from public.cmo_memories where user_id = v_o.user_id and source_outcome is not null
    order by created_at desc, id offset public.voice_note_cap());
  return v_row;
end;
$$;


--
-- Name: voice_notes(integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_notes(p_limit integer DEFAULT 20, p_platform text DEFAULT NULL::text) RETURNS TABLE(id uuid, body text, platform text, source text, edit_mode text, created_at timestamp with time zone, expires_at timestamp with time zone, weight real)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select * from public.voice_notes_of(public.require_user(), p_limit, p_platform) $$;


--
-- Name: voice_notes_for(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_notes_for(p_user uuid, p_limit integer DEFAULT 20, p_platform text DEFAULT NULL::text) RETURNS TABLE(id uuid, body text, platform text, source text, edit_mode text, created_at timestamp with time zone, expires_at timestamp with time zone, weight real)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select * from public.voice_notes_of(p_user, p_limit, p_platform) $$;


--
-- Name: voice_notes_of(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.voice_notes_of(p_user uuid, p_limit integer, p_platform text) RETURNS TABLE(id uuid, body text, platform text, source text, edit_mode text, created_at timestamp with time zone, expires_at timestamp with time zone, weight real)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select m.id, m.body, o.platform,
    case when o.action = 'skip' then 'skipped'
      when o.edit_mode = 'NO_MEANINGFUL_EDIT' or o.similarity >= public.cmo_as_written() then 'approved'
      else 'edited' end,
    case when o.edit_mode = 'NO_MEANINGFUL_EDIT' then null else o.edit_mode end,
    m.created_at, m.expires_at,
    greatest(0, least(1, extract(epoch from (m.expires_at - now()))
      / nullif(extract(epoch from (m.expires_at - m.created_at)), 0)))::real
  from public.cmo_memories m
  join public.cmo_draft_outcomes o on o.id = m.source_outcome
  where m.user_id = p_user and m.expires_at > now() and (p_platform is null or o.platform = p_platform)
  order by m.created_at desc, m.id
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;


--
-- Name: work_order_create(uuid, date, uuid, text, text, jsonb, integer, timestamp with time zone, uuid[], text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_create(p_user uuid, p_week date, p_parent uuid, p_kind text, p_title text, p_brief jsonb DEFAULT '{}'::jsonb, p_budget integer DEFAULT 0, p_due timestamp with time zone DEFAULT NULL::timestamp with time zone, p_depends_on uuid[] DEFAULT '{}'::uuid[], p_created_by text DEFAULT 'loop'::text, p_item uuid DEFAULT NULL::uuid, p_department text DEFAULT NULL::text) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_parent public.work_orders;
  v_row public.work_orders;
  v_free integer;
begin
  if p_parent is not null then
    select * into v_parent from public.work_orders where id = p_parent and user_id = p_user for update;
    if not found then
      raise exception 'Parent order not found.' using errcode = 'P0002';
    end if;
    v_free := v_parent.budget_credits - v_parent.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = p_parent and status not in ('done', 'failed', 'cancelled')), 0);
    if coalesce(p_budget, 0) > 0 and p_budget > v_free then
      raise exception 'The parent order has % credits left to hand out.', greatest(v_free, 0) using errcode = 'P0001';
    end if;
  end if;
  if exists (select 1 from unnest(coalesce(p_depends_on, '{}')) d(id)
             where not exists (select 1 from public.work_orders o where o.id = d.id and o.user_id = p_user)) then
    raise exception 'An order can only wait on the founder''s own orders.' using errcode = '22023';
  end if;
  insert into public.work_orders (user_id, root_id, parent_id, week, depends_on, department, kind, title, brief,
    budget_credits, due_at, created_by, item_id)
  values (p_user, coalesce(v_parent.root_id, v_parent.id), p_parent, coalesce(v_parent.week, p_week),
    coalesce(p_depends_on, '{}'), coalesce(p_department, public.work_order_department(p_kind)), p_kind,
    left(coalesce(nullif(trim(p_title), ''), p_kind), 200), coalesce(p_brief, '{}'::jsonb), coalesce(p_budget, 0),
    p_due, p_created_by, p_item)
  returning * into v_row;
  if p_parent is null then
    update public.work_orders set root_id = id where id = v_row.id returning * into v_row;
  end if;
  perform public.work_order_event(v_row, 'created', 'Planned “' || v_row.title || '”');
  return v_row;
end;
$$;


--
-- Name: work_order_department(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_department(p_kind text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case p_kind
    when 'post_draft' then 'writer' when 'sales_scan' then 'sales'
    when 'competitor_research' then 'research' when 'pull_metrics' then 'research' when 'review_week' then 'research'
    when 'build_video' then 'studio' when 'cut_shorts' then 'studio' when 'build_slideshow' then 'studio' when 'build_post_image' then 'studio' when 'post_video' then 'studio'
    when 'niche_video_research' then 'research'
    when 'publish_post' then 'publish' when 'write_caption' then 'writer' when 'write_video_brief' then 'writer' when 'write_slides' then 'writer'
    else 'brain' end
$$;


--
-- Name: work_order_event(public.work_orders, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_event(p_order public.work_orders, p_kind text, p_text text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  insert into public.work_order_events (user_id, order_id, department, kind, text)
  values (p_order.user_id, p_order.id, p_order.department, p_kind, left(p_text, 200))
$$;


--
-- Name: work_order_finish_run(public.cmo_runs, public.work_orders); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_finish_run(p_run public.cmo_runs, p_order public.work_orders) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_ref record;
  v_target public.work_orders;
  v_targets uuid[] := array[p_order.id];
  v_refunded boolean := coalesce((p_run.output->>'refund')::boolean, false);
begin
  if p_run.status = 'failed' then
    -- Only an order the run was linked to for sure fails with it. A guessed planned order goes back to the queue:
    -- failing it could blame the wrong calendar item.
    if p_order.item_id is not null and not (p_run.input ? 'order_id') then
      update public.work_orders set run_id = null where id = p_order.id;
      perform public.work_order_move(p_order.id, 'queued',
        'A ' || replace(p_run.kind, '_', ' ') || ' run failed: ' || left(coalesce(p_run.error, 'Something went wrong.'), 120));
      return;
    end if;
    perform public.work_order_move(p_order.id, 'failed', null,
      jsonb_build_object('code', 'run_failed', 'message', left(coalesce(p_run.error, 'Something went wrong.'), 300),
        'retryable', true, 'repair_hint', null));
    return;
  end if;
  for v_ref in
    select 'post' as kind, 'content_item' as ref_kind, id, status = 'in_review' as waiting, id as item_id
      from public.content_items where run_id = p_run.id and department = 'post' and status <> 'planned'
    union all select 'reply', 'opportunity', id, status = 'in_review', null::uuid from public.opportunities where run_id = p_run.id
    union all select 'insight', 'insight', id, false, null::uuid from public.cmo_insights where run_id = p_run.id
  loop
    select * into v_target from public.work_orders where item_id = v_ref.item_id and v_ref.item_id is not null limit 1;
    if not found then
      v_target := p_order;
    end if;
    insert into public.deliverables (user_id, order_id, kind, ref_kind, ref_id, status)
    values (p_run.user_id, v_target.id, v_ref.kind, v_ref.ref_kind, v_ref.id, case when v_ref.waiting then 'waiting_founder' else 'ready' end)
    on conflict (ref_kind, ref_id) do nothing;
    if v_target.id <> p_order.id then
      update public.work_orders set run_id = p_run.id, updated_at = now() where id = v_target.id and run_id is null;
      v_targets := v_targets || v_target.id;
    end if;
  end loop;
  if not v_refunded and p_run.credits > 0 then
    perform public.work_order_spend(p_order.id, p_run.credits);
  end if;
  for v_target in select * from public.work_orders where id = any(v_targets) and status not in ('done', 'failed', 'cancelled') loop
    if v_target.status = 'queued' and exists (select 1 from public.deliverables where order_id = v_target.id) then
      v_target := public.work_order_move(v_target.id, 'running');
    end if;
    if exists (select 1 from public.deliverables where order_id = v_target.id and status = 'waiting_founder') then
      perform public.work_order_move(v_target.id, 'waiting_founder');
    elsif exists (select 1 from public.deliverables where order_id = v_target.id) then
      perform public.work_order_move(v_target.id, 'done');
    elsif v_target.id = p_order.id and cardinality(v_targets) = 1 then
      perform public.work_order_move(v_target.id, 'done', null, null,
        coalesce(left(p_run.output->>'reason', 200), 'Finished with nothing to approve this time.'));
    end if;
  end loop;
  -- The guess went to another order: this one is free for the next run of its kind.
  if exists (select 1 from public.work_orders where id = p_order.id and status = 'running') then
    update public.work_orders set run_id = null where id = p_order.id;
    perform public.work_order_move(p_order.id, 'queued');
  end if;
end;
$$;


--
-- Name: work_order_for_run(public.cmo_runs); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_for_run(p_run public.cmo_runs) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_row public.work_orders;
  v_root public.work_orders;
  v_source text := p_run.input->>'source';
  v_free integer;
  v_price integer;
begin
  select * into v_row from public.work_orders where run_id = p_run.id limit 1;
  if found or p_run.kind in ('onboard', 'plan_week') then
    return v_row;
  end if;
  if coalesce(p_run.input->>'order_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    update public.work_orders set run_id = p_run.id, updated_at = now()
    where id = (p_run.input->>'order_id')::uuid and user_id = p_run.user_id and kind = p_run.kind
      and run_id is null and status in ('queued', 'deferred')
    returning * into v_row;
    if found then
      return v_row;
    end if;
  end if;
  select * into v_root from public.work_orders
  where user_id = p_run.user_id and parent_id is null and week = date_trunc('week', current_date)::date;
  if not found then
    return null;
  end if;
  select * into v_row from public.work_orders
  where root_id = v_root.id and kind = p_run.kind and run_id is null and status in ('queued', 'deferred')
  order by due_at nulls last, created_at
  limit 1
  for update skip locked;
  if not found then
    -- A run the week plan did not order (Scan now, the chat) is paid on its own: its order is created within what the
    -- week has free (so `work_order_create`'s check passes, counted the same way, under a lock on the root so two such
    -- runs do not count the same credits), then carries the job's price. The week's own budget is never raised here:
    -- it is the cap `cmo_runs_budget_gate` holds the CMO's own runs to (security review 2026-11-24).
    v_price := coalesce(public.cmo_job_price(p_run.kind), 0);
    select * into v_root from public.work_orders where id = v_root.id for update;
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_row := public.work_order_create(p_run.user_id, v_root.week, v_root.id, p_run.kind,
      case p_run.kind
        when 'post_draft' then 'Draft a post' when 'sales_scan' then coalesce(p_run.input->>'brief', 'Find people asking')
        when 'competitor_research' then 'Competitor research' when 'niche_video_research' then 'What works on video in your niche' when 'pull_metrics' then 'Pull post metrics'
        when 'summarize_memory' then 'Weekly memory' when 'review_week' then 'Sunday review' else p_run.kind end,
      jsonb_build_object('objective', coalesce(p_run.input->>'brief', p_run.kind)), least(v_price, greatest(v_free, 0)), null, '{}',
      case when v_source in ('chat', 'mcp') then v_source when v_source = 'schedule' then 'loop' else 'founder' end);
  end if;
  update public.work_orders set run_id = p_run.id, budget_credits = greatest(budget_credits, coalesce(v_price, 0)), updated_at = now()
  where id = v_row.id returning * into v_row;
  return v_row;
end;
$_$;


--
-- Name: work_order_mark_replanned(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_mark_replanned(p_id uuid, p_problem text) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.work_orders;
begin
  select * into v_row from public.work_orders where id = p_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if v_row.brief ? 'replanned_at' then
    raise exception 'This order was already replanned once.' using errcode = 'P0001';
  end if;
  if v_row.status not in ('failed', 'done', 'cancelled') then
    v_row := public.work_order_move(p_id, 'failed', null,
      jsonb_build_object('code', 'stuck', 'message', left(coalesce(p_problem, 'No progress.'), 300), 'retryable', true,
        'repair_hint', 'Plan around it with a different item.'));
  end if;
  update public.work_orders set brief = brief || jsonb_build_object('replanned_at', now()), updated_at = now()
  where id = p_id returning * into v_row;
  perform public.work_order_event(v_row, 'note', 'Asked the Planner to replan “' || v_row.title || '”');
  return v_row;
end;
$$;


--
-- Name: work_order_move(uuid, text, text, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_move(p_id uuid, p_to text, p_text text DEFAULT NULL::text, p_error jsonb DEFAULT NULL::jsonb, p_reason text DEFAULT NULL::text) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.work_orders;
  v_ok boolean;
begin
  select * into v_row from public.work_orders where id = p_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if v_row.status = p_to then
    return v_row;
  end if;
  v_ok := case v_row.status
    -- `failed` from `queued`: the progress check fails an order that never started before it replans it.
    when 'queued' then p_to in ('running', 'deferred', 'waiting_order', 'failed', 'cancelled')
    when 'running' then p_to in ('waiting_founder', 'waiting_order', 'deferred', 'queued', 'done', 'failed', 'cancelled')
    when 'waiting_founder' then p_to in ('queued', 'running', 'done', 'failed', 'cancelled')
    when 'waiting_order' then p_to in ('queued', 'running', 'done', 'failed', 'cancelled')
    when 'deferred' then p_to in ('queued', 'running', 'done', 'failed', 'cancelled')
    else false end;
  if not v_ok then
    raise exception 'An order cannot go from % to %.', v_row.status, p_to using errcode = 'P0001';
  end if;
  if p_to = 'running' and exists (
    select 1 from unnest(v_row.depends_on) d(id)
    left join public.work_orders o on o.id = d.id
    where o.status is distinct from 'done') then
    raise exception 'This order waits on another order.' using errcode = 'P0001';
  end if;
  if p_to = 'done' and nullif(trim(coalesce(p_reason, '')), '') is null
     and not exists (select 1 from public.deliverables where order_id = p_id) then
    raise exception 'An order is done only with a deliverable or a reason.' using errcode = 'P0001';
  end if;
  if p_to = 'failed' and (p_error is null or not (p_error ? 'code' and p_error ? 'message')) then
    raise exception 'A failed order needs an error code and message.' using errcode = '22023';
  end if;
  update public.work_orders
  set status = p_to,
      error = case when p_to = 'failed' then p_error when p_to in ('queued', 'running') then null else error end,
      done_reason = case when p_to = 'done' then left(nullif(trim(coalesce(p_reason, '')), ''), 200) else done_reason end,
      finished_at = case when p_to in ('done', 'failed', 'cancelled') then now() else null end,
      updated_at = now()
  where id = p_id
  returning * into v_row;
  perform public.work_order_event(v_row, p_to, coalesce(p_text, case p_to
    when 'running' then 'Started “' || v_row.title || '”'
    when 'waiting_founder' then '“' || v_row.title || '” waits on you'
    when 'waiting_order' then '“' || v_row.title || '” waits on another order'
    when 'deferred' then '“' || v_row.title || '” continues later'
    when 'queued' then '“' || v_row.title || '” is queued again'
    when 'done' then 'Finished “' || v_row.title || '”'
    when 'failed' then '“' || v_row.title || '” failed: ' || (p_error->>'message')
    else 'Cancelled “' || v_row.title || '”' end));
  return v_row;
end;
$$;


--
-- Name: work_order_spend(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_spend(p_id uuid, p_credits integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.work_orders;
  v_within boolean := true;
begin
  if p_credits is null or p_credits <= 0 then
    return true;
  end if;
  for v_row in
    with recursive up as (
      select id, parent_id from public.work_orders where id = p_id
      union all
      select o.id, o.parent_id from public.work_orders o join up on o.id = up.parent_id
    )
    update public.work_orders o set spent_credits = o.spent_credits + p_credits, updated_at = now()
    from up where o.id = up.id
    returning o.*
  loop
    if v_row.spent_credits > v_row.budget_credits and v_row.spent_credits - p_credits <= v_row.budget_credits then
      perform public.work_order_event(v_row, 'note',
        'Over budget: “' || v_row.title || '” used ' || v_row.spent_credits || ' of ' || v_row.budget_credits || ' credits');
    end if;
    v_within := v_within and v_row.spent_credits <= v_row.budget_credits;
  end loop;
  return v_within;
end;
$$;


--
-- Name: work_order_wait_founder(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_wait_founder(p_id uuid, p_text text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_status text := (select status from public.work_orders where id = p_id);
begin
  if v_status is null or v_status in ('waiting_founder', 'done', 'failed', 'cancelled') then
    return;
  end if;
  if v_status <> 'running' then
    perform public.work_order_move(p_id, 'running');
  end if;
  perform public.work_order_move(p_id, 'waiting_founder', p_text);
end;
$$;


--
-- Name: work_order_week_root(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_order_week_root(p_user uuid) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_week date := date_trunc('week', current_date)::date;
  v_root public.work_orders;
  v_goal text;
  v_budget integer;
begin
  select * into v_root from public.work_orders where user_id = p_user and week = v_week and parent_id is null for update;
  if found then
    return v_root;
  end if;
  select goal into v_goal from public.cmo_goals where user_id = p_user and week = v_week and status = 'approved';
  select weekly_credit_budget into v_budget from public.profiles where id = p_user;
  return public.work_order_create(p_user, v_week, null, 'plan_week',
    coalesce('Week of ' || to_char(v_week, 'Mon DD') || ': ' || v_goal, 'Week of ' || to_char(v_week, 'Mon DD')),
    jsonb_build_object('objective', coalesce(v_goal, 'Plan and run this week''s marketing.')),
    coalesce(v_budget, 0), (v_week + 7)::timestamptz);
end;
$$;


--
-- Name: work_orders_brief_rules(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_orders_brief_rules() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_brief jsonb;
  v_sources jsonb;
  v_video public.work_orders;
begin
  if new.kind not in ('write_video_brief', 'write_slides', 'niche_video_research') or new.status = old.status or new.status not in ('done', 'failed', 'cancelled') then
    return new;
  end if;
  -- Niche research ended, however it ended: the video briefs waiting on it start now (P5 R2), with the plan's input.
  if new.kind = 'niche_video_research' then
    for v_video in
      select * from public.work_orders where user_id = new.user_id and new.id = any(depends_on) and status = 'queued'
        and kind = 'write_video_brief' for update
    loop
      update public.work_orders set depends_on = array_remove(depends_on, new.id), updated_at = now()
      where id = v_video.id returning * into v_video;
      perform public.writer_order_start(v_video, jsonb_build_object('idea', v_video.brief->>'objective',
        'reason', coalesce(v_video.brief->>'reason', ''), 'seconds', public.cmo_video_seconds(), 'aspect', '9:16', 'platform', v_video.brief->>'platform'));
    end loop;
    return new;
  end if;
  -- A script (owner, 2026-11-09): no video waits on this brief. Its storyboard goes on the order and a script card asks
  -- the founder; they record the video themselves.
  if new.kind = 'write_video_brief'
     and not exists (select 1 from public.work_orders where user_id = new.user_id and new.id = any(depends_on)
                     and status not in ('done', 'failed', 'cancelled')) then
    if new.status = 'done' then
      begin
        select r.output->'brief', r.output->'sources' into v_brief, v_sources from public.cmo_runs r where r.id = new.run_id;
        if jsonb_typeof(v_sources) is distinct from 'array' or jsonb_array_length(v_sources) > 6 or octet_length(v_sources::text) > 4096 then
          v_sources := null;
        end if;
        if jsonb_typeof(v_brief->'storyboard') = 'array' and jsonb_array_length(v_brief->'storyboard') between 3 and 8
           and octet_length((v_brief->'storyboard')::text) <= 16384
           and char_length(coalesce(v_brief->>'objective', '')) between 3 and 300 then
          update public.work_orders
          set brief = brief || jsonb_strip_nulls(jsonb_build_object('objective', v_brief->'objective', 'angle', v_brief->'angle',
                'hooks', v_brief->'hooks', 'cta', v_brief->'cta', 'seconds', v_brief->'seconds', 'aspect', v_brief->'aspect',
                'storyboard', v_brief->'storyboard', 'sources', v_sources, 'brief_from', 'writer',
                -- The caption written with the script (owner, 2026-11-12); one that is too long is left out, the script stays.
                'caption', case when jsonb_typeof(v_brief->'caption') = 'string'
                                 and char_length(v_brief->>'caption') between 1 and 2200 then v_brief->'caption' end)),
              updated_at = now()
          where id = new.id;
          -- The plan dropped its item while it was being written: no card for a video the founder removed.
          if new.item_id is not null then
            perform public.approval_raise(new.user_id, 'work_order', new.id);
            update public.content_items set status = 'in_review', updated_at = now()
            where id = new.item_id and status in ('planned', 'drafting');
          end if;
        else
          perform public.work_order_event(new, 'note', 'Writer could not write the script for “' || new.title || '”');
        end if;
      exception when others then
        raise warning 'script rule for order % failed: %', new.id, sqlerrm;
      end;
    end if;
    return new;
  end if;
  -- Writer's slides (P5 S3) go into the slideshow order waiting on them, as the video brief goes into its video.
  if new.kind = 'write_slides' then
    begin
      if new.status = 'done' then
        select r.output into v_brief from public.cmo_runs r where r.id = new.run_id;
        if jsonb_typeof(v_brief->'slides') is distinct from 'array' or jsonb_array_length(v_brief->'slides') not between 1 and 20
           or octet_length((v_brief->'slides')::text) > 16384 then
          v_brief := null;
        end if;
      end if;
      for v_video in
        select * from public.work_orders where user_id = new.user_id and new.id = any(depends_on) and status = 'queued'
          and kind = 'build_slideshow' for update
      loop
        if v_brief is not null then
          update public.work_orders
          set brief = (brief - array['slides', 'slides_reason'])
                || jsonb_strip_nulls(jsonb_build_object('slides', v_brief->'slides', 'slides_reason', v_brief->>'reason',
                     'brief_from', 'writer')),
              updated_at = now()
          where id = v_video.id;
          perform public.work_order_event(v_video, 'note', 'Writer wrote the slides for “' || v_video.title || '”');
        else
          update public.work_orders set depends_on = array_remove(depends_on, new.id), updated_at = now() where id = v_video.id;
          perform public.work_order_event(v_video, 'note', '“' || v_video.title || '” goes on without Writer''s slides');
        end if;
      end loop;
    exception when others then
      raise warning 'slides rule for order % failed: %', new.id, sqlerrm;
      update public.work_orders set depends_on = array_remove(depends_on, new.id), updated_at = now()
      where user_id = new.user_id and new.id = any(depends_on) and status = 'queued';
    end;
    return new;
  end if;
  begin
    if new.status = 'done' then
      select r.output->'brief', r.output->'sources' into v_brief, v_sources from public.cmo_runs r where r.id = new.run_id;
      -- The niche videos the brief learned from (P5 F8): links only, the job keeps only those its research read.
      if jsonb_typeof(v_sources) is distinct from 'array' or jsonb_array_length(v_sources) > 6
         or octet_length(v_sources::text) > 4096 then
        v_sources := null;
      end if;
      if jsonb_typeof(v_brief) is distinct from 'object' or char_length(coalesce(v_brief->>'objective', '')) not between 3 and 300 then
        v_brief := null;
      end if;
    end if;
    for v_video in
      select * from public.work_orders where user_id = new.user_id and new.id = any(depends_on) and status = 'queued' for update
    loop
      if v_brief is not null then
        update public.work_orders
        set brief = (brief - array['objective', 'angle', 'hooks', 'key_points', 'cta', 'seconds', 'aspect', 'sources'])
              || jsonb_strip_nulls(jsonb_build_object('objective', v_brief->'objective', 'angle', v_brief->'angle',
                   'hooks', v_brief->'hooks', 'key_points', coalesce(v_brief->'keyPoints', v_brief->'key_points'),
                   'cta', v_brief->'cta', 'seconds', v_brief->'seconds', 'aspect', v_brief->'aspect', 'brief_from', 'writer',
                   'sources', v_sources)),
            updated_at = now()
        where id = v_video.id;
        perform public.work_order_event(v_video, 'note', 'Writer wrote the brief for “' || v_video.title || '”');
      else
        update public.work_orders set depends_on = array_remove(depends_on, new.id), updated_at = now() where id = v_video.id;
        perform public.work_order_event(v_video, 'note', '“' || v_video.title || '” goes on with the plan''s own brief');
      end if;
    end loop;
  exception when others then
    -- The brief could not be taken (too long for the order, say): the video still goes on, with its own brief.
    raise warning 'brief rule for order % failed: %', new.id, sqlerrm;
    update public.work_orders set depends_on = array_remove(depends_on, new.id), updated_at = now()
    where user_id = new.user_id and new.id = any(depends_on) and status = 'queued';
  end;
  return new;
end;
$$;


--
-- Name: work_orders_follow_approval(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_orders_follow_approval() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.work_orders;
  v_ref_kind text := case new.ref_kind when 'content_item' then 'content_item' when 'opportunity' then 'opportunity' end;
begin
  if old.status not in ('waiting', 'held') or new.status in ('waiting', 'held') or v_ref_kind is null then
    return new;
  end if;
  -- A cancelled card is not a decision. `approval_raise` cancels the old card before it inserts the new one, so a
  -- row still in review is getting a fresh card: its deliverable keeps waiting. A row that left review without the
  -- founder (deleted, or back to drafting) sends its order back: cancelled when the row is gone, else queued.
  if new.status = 'cancelled' then
    begin
      if (v_ref_kind = 'content_item' and exists (select 1 from public.content_items where id = new.ref_id and status = 'in_review'))
         or (v_ref_kind = 'opportunity' and exists (select 1 from public.opportunities where id = new.ref_id and status = 'in_review')) then
        return new;
      end if;
      update public.deliverables set status = 'ready' where ref_kind = v_ref_kind and ref_id = new.ref_id;
      for v_order in
        select o.* from public.work_orders o join public.deliverables d on d.order_id = o.id
        where d.ref_kind = v_ref_kind and d.ref_id = new.ref_id and o.status = 'waiting_founder'
      loop
        if not exists (select 1 from public.deliverables where order_id = v_order.id and status = 'waiting_founder') then
          if (v_ref_kind = 'content_item' and not exists (select 1 from public.content_items where id = new.ref_id))
             or (v_ref_kind = 'opportunity' and not exists (select 1 from public.opportunities where id = new.ref_id)) then
            perform public.work_order_move(v_order.id, 'cancelled', 'The draft of “' || v_order.title || '” was deleted');
          else
            update public.work_orders set run_id = null where id = v_order.id;
            perform public.work_order_move(v_order.id, 'queued', '“' || v_order.title || '” went back to drafting');
          end if;
        end if;
      end loop;
    exception when others then
      raise warning 'work orders did not follow card %: %', new.id, sqlerrm;
    end;
    return new;
  end if;
  begin
    update public.deliverables set status = 'decided' where ref_kind = v_ref_kind and ref_id = new.ref_id;
    for v_order in
      select o.* from public.work_orders o join public.deliverables d on d.order_id = o.id
      where d.ref_kind = v_ref_kind and d.ref_id = new.ref_id and o.status = 'waiting_founder'
    loop
      if not exists (select 1 from public.deliverables where order_id = v_order.id and status = 'waiting_founder') then
        perform public.work_order_move(v_order.id, 'done', case new.status
          when 'approved' then 'You approved “' || v_order.title || '”'
          when 'edited' then 'You edited and approved “' || v_order.title || '”'
          when 'skipped' then 'You skipped “' || v_order.title || '”'
          else 'Finished “' || v_order.title || '”' end);
      end if;
    end loop;
  exception when others then
    raise warning 'work orders did not follow card %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: work_orders_follow_run(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_orders_follow_run() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.work_orders;
begin
  if tg_op = 'UPDATE' and old.status = new.status then
    return new;
  end if;
  -- Orders follow runs; they never hold one back. A fault rolls back only the tree's change.
  begin
    -- A plan run's credits count against the week it planned (its rows are the tree itself, not deliverables).
    if new.kind = 'plan_week' then
      if new.status = 'done' and new.credits > 0 and not coalesce((new.output->>'refund')::boolean, false) then
        select * into v_order from public.work_orders
        where user_id = new.user_id and parent_id is null and week = date_trunc('week', current_date)::date;
        if found then
          perform public.work_order_spend(v_order.id, new.credits);
        end if;
      end if;
      return new;
    end if;
    v_order := public.work_order_for_run(new);
    if v_order.id is null then
      return new;
    end if;
    if new.status = 'running' then
      perform public.work_order_move(v_order.id, 'running');
    elsif new.status = 'queued' and tg_op = 'UPDATE' then
      -- Deferred by the runner (`cmo_defer_run`) or put back after a lost lease.
      if v_order.status = 'running' then
        perform public.work_order_move(v_order.id, 'deferred');
      end if;
    elsif new.status in ('done', 'failed') then
      if v_order.status = 'queued' then
        perform public.work_order_move(v_order.id, 'running');
        v_order.status := 'running';
      end if;
      perform public.work_order_finish_run(new, v_order);
    end if;
  exception when others then
    raise warning 'work orders did not follow run %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;


--
-- Name: work_orders_plan_week(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.work_orders_plan_week(p_user uuid, p_run uuid) RETURNS public.work_orders
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_week date := date_trunc('week', current_date)::date;
  v_root public.work_orders;
  v_item record;
  v_free integer;
  v_price integer;
  v_brief public.work_orders;
  v_due timestamptz;
  v_run public.cmo_runs;
  v_niche public.work_orders;
begin
  v_root := public.work_order_week_root(p_user);
  update public.work_orders set run_id = coalesce(run_id, p_run), updated_at = now() where id = v_root.id returning * into v_root;
  if v_root.status = 'queued' then
    v_root := public.work_order_move(v_root.id, 'running', 'Planned the week');
  end if;

  -- Posts and Reddit scans whose calendar item the new plan deleted.
  for v_item in
    select id from public.work_orders where root_id = v_root.id and item_id is null and run_id is null
      and kind in ('post_draft', 'sales_scan') and status = 'queued' and created_by = 'loop' and id <> v_root.id
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Dropped from the new plan');
  end loop;
  -- The replan deleted the item of a video already ordered (its order lost `item_id`, whether under way or still
  -- waiting on its brief): a new video item is that same video, not a second one this week.
  for v_item in
    select c.id from public.content_items c
    where c.user_id = p_user and c.run_id = p_run and c.status = 'planned' and c.department = 'video'
      and c.platform <> 'Slideshow'
      and c.clip_id is null and not exists (select 1 from public.work_orders o where o.item_id = c.id)
    order by c.day, c.created_at
  loop
    update public.work_orders set item_id = v_item.id, updated_at = now()
    where id = (select b.id from public.work_orders b where b.root_id = v_root.id and b.kind = 'write_video_brief'
                  and b.item_id is null and b.created_by = 'loop' and b.status not in ('done', 'failed', 'cancelled')
                  and not exists (select 1 from public.work_orders v where v.root_id = v_root.id and b.id = any(v.depends_on)
                                  and v.status not in ('done', 'failed', 'cancelled'))
                order by b.created_at, b.title limit 1);
  end loop;
  -- Videos the new plan dropped that have not started.
  for v_item in
    select id from public.work_orders where root_id = v_root.id and item_id is null and run_id is null
      and kind = 'build_video' and status = 'queued' and created_by = 'loop'
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Dropped from the new plan');
  end loop;
  -- Slideshows the new plan dropped that have not started (cmo-review B2.3).
  for v_item in
    select id from public.work_orders where root_id = v_root.id and item_id is null and run_id is null
      and kind = 'build_slideshow' and status = 'queued' and created_by = 'loop'
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Dropped from the new plan');
  end loop;
  -- A brief or slides not started yet whose every video or slideshow was dropped, and its run, which would still run
  -- and charge.
  for v_item in
    select b.id, b.kind from public.work_orders b
    where b.root_id = v_root.id and b.kind in ('write_video_brief', 'write_slides') and b.status in ('queued', 'deferred')
      -- A script (owner, 2026-11-09) has no video waiting on it: it goes only when the plan dropped its item.
      and b.item_id is null
      and not exists (select 1 from public.work_orders v where v.root_id = v_root.id and b.id = any(v.depends_on)
                      and v.status not in ('done', 'failed', 'cancelled'))
  loop
    perform public.work_order_move(v_item.id, 'cancelled', 'Its video was dropped from the new plan');
    for v_run in
      update public.cmo_runs set status = 'failed', error = 'Its video was dropped from the new plan.', finished_at = now(),
        lease_until = null
      where user_id = p_user and kind = v_item.kind and status = 'queued' and input->>'order_id' = v_item.id::text
      returning *
    loop
      perform public.cmo_refund_run(v_run);
    end loop;
  end loop;

  -- A script whose item the new plan dropped after it was written: its waiting card goes (a run under way raises
  -- none, `work_orders_brief_rules`).
  for v_item in
    select b.id from public.work_orders b
    where b.root_id = v_root.id and b.kind = 'write_video_brief' and b.item_id is null and b.status = 'done'
      and not exists (select 1 from public.work_orders v where v.root_id = v_root.id and b.id = any(v.depends_on)
                      and v.status not in ('done', 'failed', 'cancelled'))
  loop
    perform public.approval_close('work_order', v_item.id, 'cancelled');
  end loop;

  -- Niche video research (P5 R2): once a week, when the plan has a new video item. Its briefs wait on it, so Writer
  -- cites what works on video in the founder's niche; a research run that cannot start leaves them to go on alone.
  if exists (select 1 from public.content_items c
             where c.user_id = p_user and c.run_id = p_run and c.status = 'planned' and c.department = 'video'
               and c.platform <> 'Slideshow' and c.clip_id is null and not exists (select 1 from public.work_orders o where o.item_id = c.id))
     and not exists (select 1 from public.work_orders where root_id = v_root.id and kind = 'niche_video_research'
                     and status not in ('failed', 'cancelled'))
     -- Research from the last six days is still fresh: the briefs read it, nothing is paid twice.
     and not exists (select 1 from public.cmo_insights where user_id = p_user and kind = 'niche_video'
                     and created_at > now() - interval '6 days') then
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_price := public.cmo_job_price('niche_video_research');
    v_niche := public.work_order_create(p_user, v_week, v_root.id, 'niche_video_research', 'What works on video in your niche',
      jsonb_build_object('objective', 'Find what works on short video in the founder''s niche.',
        'done_when', 'The week''s video briefs can cite standout videos.'),
      least(v_price, greatest(v_free, 0)), null, '{}', 'loop');
    perform public.writer_order_start(v_niche, '{}'::jsonb);
  end if;
  select * into v_niche from public.work_orders where root_id = v_root.id and kind = 'niche_video_research'
    and status not in ('done', 'failed', 'cancelled') order by created_at desc limit 1;

  for v_item in
    select c.id, c.department, c.idea, c.reason, c.platform, c.day from public.content_items c
    where c.user_id = p_user and c.run_id = p_run and c.status = 'planned' and c.department in ('post', 'sales', 'video')
      and c.clip_id is null and not exists (select 1 from public.work_orders o where o.item_id = c.id)
    order by c.day, c.created_at
  loop
    v_free := v_root.budget_credits - v_root.spent_credits - coalesce((
      select sum(budget_credits - spent_credits) from public.work_orders
      where parent_id = v_root.id and status not in ('done', 'failed', 'cancelled')), 0);
    v_due := (v_item.day + interval '23 hours 59 minutes') at time zone 'UTC';
    -- A slideshow is the founder's own photos now (D7, 2026-11-12): an old plan's Slideshow item orders nothing.
    if v_item.department = 'video' and v_item.platform = 'Slideshow' then
      continue;
    end if;
    if v_item.department = 'video' then
      -- The founder makes the videos (owner, 2026-11-09): Writer writes the script and the storyboard, a script card
      -- asks the founder (`work_orders_brief_rules`), and nothing builds the video.
      v_price := public.cmo_job_price('write_video_brief');
      v_brief := public.work_order_create(p_user, v_week, v_root.id, 'write_video_brief',
        left('Script for “' || v_item.idea || '”', 200),
        jsonb_build_object('objective', v_item.idea, 'reason', coalesce(v_item.reason, ''), 'platform', v_item.platform,
          'done_when', 'The founder approved the script.'),
        least(v_price, greatest(v_free, 0)), v_due, case when v_niche.id is null then '{}'::uuid[] else array[v_niche.id] end,
        'loop', v_item.id);
      -- With research under way, the brief starts when it ends (`work_orders_brief_rules`).
      if v_niche.id is null then
        perform public.writer_order_start(v_brief, jsonb_build_object('idea', v_item.idea, 'reason', coalesce(v_item.reason, ''),
          'seconds', public.cmo_video_seconds(), 'aspect', '9:16', 'platform', v_item.platform));
      end if;
      continue;
    end if;
    v_price := public.cmo_job_price(case v_item.department when 'post' then 'post_draft' else 'sales_scan' end);
    -- Past the weekly budget the order is still planned, with nothing to spend: it shows as over budget.
    perform public.work_order_create(p_user, v_week, v_root.id,
      case v_item.department when 'post' then 'post_draft' else 'sales_scan' end, v_item.idea,
      jsonb_build_object('objective', v_item.idea, 'done_when',
        case v_item.department when 'post' then 'A draft waits on the founder''s card.' else 'Threads worth a reply wait on cards.' end),
      least(v_price, greatest(v_free, 0)), v_due, '{}', 'loop', v_item.id);
  end loop;

  -- The week on one card (cmo-review B2.1): a replan replaces this week's card, last week's goes. A resync after the
  -- founder dropped items from the card raises nothing.
  if coalesce(current_setting('opencmo.plan_resync', true), '') <> '1' then
    update public.approvals set status = 'cancelled', decided_at = now()
    where user_id = p_user and kind = 'plan' and status in ('waiting', 'held') and ref_id <> v_root.id;
    perform public.approval_raise(p_user, 'work_order', v_root.id);
  end if;

  if not exists (select 1 from public.work_orders where root_id = v_root.id and kind = 'review_week') then
    perform public.work_order_create(p_user, v_week, v_root.id, 'review_week', 'Sunday review',
      jsonb_build_object('objective', 'Measure the week against its goal and propose the next one.'),
      0, (v_week + 6)::timestamptz + interval '12 hours');
  end if;
  return v_root;
end;
$$;


--
-- Name: write_budget_bytes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.write_budget_bytes() RETURNS bigint
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select 128::bigint * 1024 * 1024;
$$;


--
-- Name: write_budget_rows(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.write_budget_rows(p_table text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_table when 'marketing_documents' then 300 else 1200 end;
$$;


--
-- Name: writer_order_start(public.work_orders, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.writer_order_start(p_order public.work_orders, p_input jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  begin
    perform public.cmo_enqueue(p_order.user_id, p_order.kind, p_input || jsonb_build_object('order_id', p_order.id, 'source', 'event'));
  exception when others then
    perform public.work_order_move(p_order.id, 'failed', null, jsonb_build_object('code', 'not_started',
      'message', left(sqlerrm, 200), 'retryable', true));
  end;
end;
$$;


--
-- Name: x_news_purge(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.x_news_purge(p_days integer DEFAULT 14) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_rows integer;
begin
  if p_days is null or p_days < 1 then
    raise exception 'Keep at least one day of news.' using errcode = '22023';
  end if;
  delete from public.x_news_stories where taken_at < now() - make_interval(days => p_days);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;


--
-- Name: zernio_profile_save(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.zernio_profile_save(p_user uuid, p_profile text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.zernio_profiles (user_id, zernio_profile_id) values (p_user, p_profile)
  on conflict (user_id) do nothing;
  if not exists (select 1 from public.zernio_profiles where user_id = p_user and zernio_profile_id = p_profile) then
    raise exception 'This founder already has another Zernio profile.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: zernio_receipt_claim(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.zernio_receipt_claim(p_event_id text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then
    raise exception 'The event id is not valid.' using errcode = '22023';
  end if;
  insert into public.zernio_receipts (event_id) values (p_event_id) on conflict do nothing;
  return found;
end;
$$;


--
-- Name: account_deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_deletions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    source text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    done_at timestamp with time zone,
    outcome_recorded boolean DEFAULT false NOT NULL,
    CONSTRAINT account_deletions_source_check CHECK ((source = ANY (ARRAY['self'::text, 'unpaid'::text])))
);


--
-- Name: account_deletions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.account_deletions ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.account_deletions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: account_metrics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    social_account_id uuid,
    platform text NOT NULL,
    handle text NOT NULL,
    day date NOT NULL,
    followers bigint,
    impressions bigint,
    engagements bigint,
    video_views bigint,
    posts integer,
    measured_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_metrics_engagements_check CHECK ((engagements >= 0)),
    CONSTRAINT account_metrics_followers_check CHECK ((followers >= 0)),
    CONSTRAINT account_metrics_handle_check CHECK (((char_length(handle) >= 1) AND (char_length(handle) <= 100))),
    CONSTRAINT account_metrics_impressions_check CHECK ((impressions >= 0)),
    CONSTRAINT account_metrics_platform_check CHECK ((platform = ANY (ARRAY['x'::text, 'threads'::text, 'linkedin'::text, 'facebook'::text, 'tiktok'::text, 'youtube'::text, 'instagram'::text]))),
    CONSTRAINT account_metrics_posts_check CHECK ((posts >= 0)),
    CONSTRAINT account_metrics_video_views_check CHECK ((video_views >= 0))
);


--
-- Name: product_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    platform text,
    paid boolean NOT NULL,
    ref_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT product_events_kind_check CHECK ((kind = ANY (ARRAY['onboarded'::text, 'approve'::text, 'schedule'::text, 'posted'::text, 'reply_copied'::text]))),
    CONSTRAINT product_events_platform_check CHECK (((platform IS NULL) OR (platform ~ '^[a-z_]{1,40}$'::text)))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text,
    plan text DEFAULT 'free'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    credit_balance integer DEFAULT 0 NOT NULL,
    retention_from timestamp with time zone DEFAULT now() NOT NULL,
    retention_exempt boolean DEFAULT false NOT NULL,
    weekly_credit_budget integer DEFAULT 80 NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    digest_hour smallint DEFAULT 8,
    cmo_paused_at timestamp with time zone,
    timezone_source text DEFAULT 'default'::text NOT NULL,
    creem_customer_id text,
    x_handle text,
    post_platforms text[],
    heard_from text,
    heard_from_note text,
    autopilot_platforms text[] DEFAULT '{}'::text[] NOT NULL,
    autopilot_hours smallint DEFAULT 12 NOT NULL,
    autopilot_note text,
    posting_plan jsonb,
    autopilot_paused boolean DEFAULT false NOT NULL,
    digest_days text DEFAULT 'weekdays'::text NOT NULL,
    sells_to text,
    first_touch jsonb,
    reddit_username text,
    reddit_karma integer,
    reddit_created_at date,
    CONSTRAINT profiles_autopilot_hours_check CHECK ((autopilot_hours = ANY (ARRAY[6, 12, 24]))),
    CONSTRAINT profiles_autopilot_note_check CHECK ((char_length(autopilot_note) <= 200)),
    CONSTRAINT profiles_autopilot_platforms_check CHECK ((autopilot_platforms <@ ARRAY['x'::text, 'threads'::text, 'linkedin'::text])),
    CONSTRAINT profiles_digest_days_check CHECK ((digest_days = ANY (ARRAY['weekdays'::text, 'daily'::text, 'monday'::text, 'off'::text]))),
    CONSTRAINT profiles_digest_hour_check CHECK (((digest_hour >= 0) AND (digest_hour <= 23))),
    CONSTRAINT profiles_first_touch_check CHECK (((first_touch IS NULL) OR ((jsonb_typeof(first_touch) = 'object'::text) AND (octet_length((first_touch)::text) <= 1000)))),
    CONSTRAINT profiles_heard_from_check CHECK (((heard_from IS NULL) OR (heard_from = ANY (ARRAY['search'::text, 'x'::text, 'reddit'::text, 'linkedin'::text, 'youtube'::text, 'ai_assistant'::text, 'friend'::text, 'newsletter'::text, 'product_hunt'::text, 'hacker_news'::text, 'threads'::text, 'other'::text])))),
    CONSTRAINT profiles_heard_from_note_check CHECK (((heard_from_note IS NULL) OR (char_length(heard_from_note) <= 100))),
    CONSTRAINT profiles_post_platforms_check CHECK (((post_platforms IS NULL) OR (((cardinality(post_platforms) >= 1) AND (cardinality(post_platforms) <= 3)) AND (post_platforms <@ ARRAY['x'::text, 'threads'::text, 'linkedin'::text])))),
    CONSTRAINT profiles_reddit_created_at_check CHECK (((reddit_created_at IS NULL) OR ((reddit_created_at >= '2005-06-01'::date) AND (reddit_created_at <= (CURRENT_DATE + 1))))),
    CONSTRAINT profiles_reddit_karma_check CHECK (((reddit_karma IS NULL) OR ((reddit_karma >= 0) AND (reddit_karma <= 10000000)))),
    CONSTRAINT profiles_reddit_username_check CHECK (((reddit_username IS NULL) OR (reddit_username ~ '^[A-Za-z0-9_-]{3,20}$'::text))),
    CONSTRAINT profiles_sells_to_check CHECK (((sells_to IS NULL) OR ((char_length(sells_to) >= 1) AND (char_length(sells_to) <= 160)))),
    CONSTRAINT profiles_timezone_check CHECK (((char_length(timezone) >= 1) AND (char_length(timezone) <= 64))),
    CONSTRAINT profiles_timezone_source_check CHECK ((timezone_source = ANY (ARRAY['default'::text, 'browser'::text, 'founder'::text]))),
    CONSTRAINT profiles_weekly_credit_budget_check CHECK (((weekly_credit_budget >= 0) AND (weekly_credit_budget <= 10000))),
    CONSTRAINT profiles_x_handle_check CHECK (((x_handle IS NULL) OR (x_handle ~ '^[A-Za-z0-9_]{1,15}$'::text)))
);


--
-- Name: activation; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.activation WITH (security_invoker='true') AS
 WITH onboarded AS (
         SELECT product_events.user_id,
            min(product_events.at) AS at
           FROM public.product_events
          WHERE (product_events.kind = 'onboarded'::text)
          GROUP BY product_events.user_id
        ), approved AS (
         SELECT product_events.user_id,
            min(product_events.at) AS at
           FROM public.product_events
          WHERE (product_events.kind = 'approve'::text)
          GROUP BY product_events.user_id
        )
 SELECT ((p.created_at AT TIME ZONE 'UTC'::text))::date AS signup_day,
    public.cmo_paid(p.id) AS paid,
    (count(*))::integer AS signups,
    (count(o.user_id))::integer AS onboarded,
    (count(a.user_id) FILTER (WHERE (a.at <= (o.at + '24:00:00'::interval))))::integer AS approved_24h,
    round(((100.0 * (count(a.user_id) FILTER (WHERE (a.at <= (o.at + '24:00:00'::interval))))::numeric) / (NULLIF(count(o.user_id), 0))::numeric), 1) AS approved_24h_pct
   FROM ((public.profiles p
     LEFT JOIN onboarded o ON ((o.user_id = p.id)))
     LEFT JOIN approved a ON ((a.user_id = p.id)))
  GROUP BY (((p.created_at AT TIME ZONE 'UTC'::text))::date), (public.cmo_paid(p.id));


--
-- Name: agent_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    turn_id uuid NOT NULL,
    seq integer NOT NULL,
    role text NOT NULL,
    content jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_messages_content_check CHECK ((jsonb_typeof(content) = 'array'::text)),
    CONSTRAINT agent_messages_role_check CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text])))
);


--
-- Name: agent_tool_calls; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_tool_calls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    turn_id uuid NOT NULL,
    tool_use_id text NOT NULL,
    name text NOT NULL,
    input jsonb NOT NULL,
    status text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    content jsonb,
    CONSTRAINT agent_tool_calls_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 64))),
    CONSTRAINT agent_tool_calls_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT agent_tool_calls_tool_use_id_check CHECK (((char_length(tool_use_id) >= 1) AND (char_length(tool_use_id) <= 128)))
);


--
-- Name: agent_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    turn_id uuid NOT NULL,
    model text NOT NULL,
    input_tokens integer NOT NULL,
    output_tokens integer NOT NULL,
    cache_read_tokens integer NOT NULL,
    cache_write_tokens integer NOT NULL,
    micro_usd bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_usage_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
    CONSTRAINT agent_usage_cache_write_tokens_check CHECK ((cache_write_tokens >= 0)),
    CONSTRAINT agent_usage_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT agent_usage_micro_usd_check CHECK ((micro_usd >= 0)),
    CONSTRAINT agent_usage_output_tokens_check CHECK ((output_tokens >= 0))
);


--
-- Name: api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    prefix text NOT NULL,
    key_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT api_keys_key_hash_check CHECK ((key_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT api_keys_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60)))
);


--
-- Name: app_owners; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_owners (
    email text NOT NULL,
    CONSTRAINT app_owners_email_check CHECK (((email = lower(email)) AND ((char_length(email) >= 3) AND (char_length(email) <= 320))))
);


--
-- Name: best_slots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.best_slots (
    user_id uuid NOT NULL,
    platform text NOT NULL,
    hour smallint NOT NULL,
    median_views_per_hour double precision NOT NULL,
    posts integer NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT best_slots_hour_check CHECK (((hour >= 0) AND (hour <= 23))),
    CONSTRAINT best_slots_median_views_per_hour_check CHECK ((median_views_per_hour >= (0)::double precision)),
    CONSTRAINT best_slots_platform_check CHECK ((platform = ANY (ARRAY['x'::text, 'threads'::text, 'linkedin'::text, 'facebook'::text, 'tiktok'::text, 'youtube'::text, 'instagram'::text]))),
    CONSTRAINT best_slots_posts_check CHECK ((posts >= 1))
);


--
-- Name: caption_translations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.caption_translations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    clip_id uuid NOT NULL,
    credits integer NOT NULL,
    status text DEFAULT 'charged'::text NOT NULL,
    hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT caption_translations_credits_check CHECK ((credits > 0)),
    CONSTRAINT caption_translations_hash_check CHECK (((hash IS NULL) OR (hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT caption_translations_status_check CHECK ((status = ANY (ARRAY['charged'::text, 'done'::text, 'refunded'::text])))
);


--
-- Name: card_budget; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.card_budget (
    user_id uuid NOT NULL,
    day date NOT NULL,
    raised integer DEFAULT 0 NOT NULL,
    held integer DEFAULT 0 NOT NULL,
    CONSTRAINT card_budget_held_check CHECK ((held >= 0)),
    CONSTRAINT card_budget_raised_check CHECK ((raised >= 0))
);


--
-- Name: cmo_draft_outcomes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_draft_outcomes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    item_id uuid NOT NULL,
    department text NOT NULL,
    action text NOT NULL,
    chosen_version smallint,
    similarity real,
    edit_mode text,
    model text DEFAULT ''::text NOT NULL,
    prompt_version text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    classified_at timestamp with time zone,
    platform text,
    voice_note_deleted_at timestamp with time zone,
    mentioned_product boolean,
    outcome_url text,
    outcome_votes integer,
    outcome_replies integer,
    outcome_checked_at timestamp with time zone,
    outcome_status text,
    reason_code text,
    labelled_by text,
    auto boolean DEFAULT false NOT NULL,
    CONSTRAINT cmo_draft_outcomes_action_check CHECK ((action = ANY (ARRAY['approve'::text, 'skip'::text, 'replied'::text, 'dismissed'::text]))),
    CONSTRAINT cmo_draft_outcomes_chosen_version_check CHECK (((chosen_version >= 0) AND (chosen_version <= 2))),
    CONSTRAINT cmo_draft_outcomes_department_check CHECK ((department = ANY (ARRAY['post'::text, 'sales'::text]))),
    CONSTRAINT cmo_draft_outcomes_edit_mode_check CHECK ((edit_mode = ANY (ARRAY['NO_MEANINGFUL_EDIT'::text, 'TOO_SALESY'::text, 'WRONG_VOICE'::text, 'INVENTED_CLAIM'::text, 'TOO_LONG'::text, 'HOOK_REWRITTEN'::text, 'CTA_REMOVED'::text, 'FULL_REWRITE'::text]))),
    CONSTRAINT cmo_draft_outcomes_labelled_by_check CHECK ((labelled_by = ANY (ARRAY['founder'::text, 'model'::text]))),
    CONSTRAINT cmo_draft_outcomes_model_check CHECK ((char_length(model) <= 100)),
    CONSTRAINT cmo_draft_outcomes_outcome_replies_check CHECK (((outcome_replies >= 0) AND (outcome_replies <= 1000000))),
    CONSTRAINT cmo_draft_outcomes_outcome_status_check CHECK ((outcome_status = ANY (ARRAY['found'::text, 'not_found'::text, 'gone'::text]))),
    CONSTRAINT cmo_draft_outcomes_outcome_url_check CHECK (((outcome_url ~ '^https://'::text) AND (char_length(outcome_url) <= 500))),
    CONSTRAINT cmo_draft_outcomes_outcome_votes_check CHECK (((outcome_votes >= '-100000'::integer) AND (outcome_votes <= 10000000))),
    CONSTRAINT cmo_draft_outcomes_platform_check CHECK (((platform IS NULL) OR (public.platform_profile(platform) IS NOT NULL))),
    CONSTRAINT cmo_draft_outcomes_prompt_version_check CHECK ((char_length(prompt_version) <= 40)),
    CONSTRAINT cmo_draft_outcomes_reason_code_check CHECK ((reason_code = ANY (ARRAY['TOO_SALESY'::text, 'WRONG_VOICE'::text, 'INVENTED_CLAIM'::text, 'TOO_LONG'::text, 'HOOK_REWRITTEN'::text, 'OFF_TOPIC'::text, 'OTHER'::text]))),
    CONSTRAINT cmo_draft_outcomes_similarity_check CHECK (((similarity >= (0)::double precision) AND (similarity <= (1)::double precision)))
);


--
-- Name: cmo_draft_quality_weekly; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.cmo_draft_quality_weekly WITH (security_invoker='true') AS
 WITH modes AS (
         SELECT (date_trunc('week'::text, cmo_draft_outcomes.decided_at))::date AS week,
            cmo_draft_outcomes.department,
            cmo_draft_outcomes.model,
            cmo_draft_outcomes.prompt_version,
            cmo_draft_outcomes.edit_mode,
            count(*) AS n
           FROM public.cmo_draft_outcomes
          WHERE ((cmo_draft_outcomes.edit_mode IS NOT NULL) AND (cmo_draft_outcomes.action = 'approve'::text))
          GROUP BY ((date_trunc('week'::text, cmo_draft_outcomes.decided_at))::date), cmo_draft_outcomes.department, cmo_draft_outcomes.model, cmo_draft_outcomes.prompt_version, cmo_draft_outcomes.edit_mode
        ), totals AS (
         SELECT (date_trunc('week'::text, cmo_draft_outcomes.decided_at))::date AS week,
            cmo_draft_outcomes.department,
            cmo_draft_outcomes.model,
            cmo_draft_outcomes.prompt_version,
            count(*) AS decided,
            count(*) FILTER (WHERE ((cmo_draft_outcomes.action = 'approve'::text) AND (cmo_draft_outcomes.similarity >= public.cmo_as_written()))) AS approved_as_written,
            count(*) FILTER (WHERE ((cmo_draft_outcomes.action = 'approve'::text) AND (cmo_draft_outcomes.similarity < public.cmo_as_written()))) AS approved_edited,
            count(*) FILTER (WHERE (cmo_draft_outcomes.action = 'replied'::text)) AS replied,
            count(*) FILTER (WHERE (cmo_draft_outcomes.action = ANY (ARRAY['skip'::text, 'dismissed'::text]))) AS skipped,
            round((avg(cmo_draft_outcomes.similarity))::numeric, 3) AS mean_similarity
           FROM public.cmo_draft_outcomes
          GROUP BY ((date_trunc('week'::text, cmo_draft_outcomes.decided_at))::date), cmo_draft_outcomes.department, cmo_draft_outcomes.model, cmo_draft_outcomes.prompt_version
        )
 SELECT week,
    department,
    model,
    prompt_version,
    decided,
    approved_as_written,
    approved_edited,
    replied,
    skipped,
    mean_similarity,
    COALESCE(( SELECT jsonb_object_agg(m.edit_mode, m.n) AS jsonb_object_agg
           FROM modes m
          WHERE ((m.week = t.week) AND (m.department = t.department) AND (m.model = t.model) AND (m.prompt_version = t.prompt_version))), '{}'::jsonb) AS edit_modes
   FROM totals t;


--
-- Name: cmo_draft_ratings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_draft_ratings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    item_id uuid NOT NULL,
    version smallint NOT NULL,
    verdict text NOT NULL,
    reason_code text,
    note text,
    words text NOT NULL,
    round uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cmo_draft_ratings_note_check CHECK ((char_length(note) <= 200)),
    CONSTRAINT cmo_draft_ratings_reason_code_check CHECK ((reason_code = ANY (ARRAY['TOO_SALESY'::text, 'WRONG_VOICE'::text, 'INVENTED_CLAIM'::text, 'TOO_LONG'::text, 'HOOK_REWRITTEN'::text, 'OFF_TOPIC'::text, 'OTHER'::text]))),
    CONSTRAINT cmo_draft_ratings_reason_on_down CHECK (((reason_code IS NULL) OR (verdict = 'down'::text))),
    CONSTRAINT cmo_draft_ratings_verdict_check CHECK ((verdict = ANY (ARRAY['up'::text, 'down'::text]))),
    CONSTRAINT cmo_draft_ratings_version_check CHECK (((version >= 0) AND (version <= 2))),
    CONSTRAINT cmo_draft_ratings_words_check CHECK (((char_length(words) >= 1) AND (char_length(words) <= 3000)))
);


--
-- Name: cmo_lessons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cmo_lessons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    run_id uuid,
    week date NOT NULL,
    topic text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cmo_lessons_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 600))),
    CONSTRAINT cmo_lessons_topic_check CHECK ((topic = ANY (ARRAY['general'::text, 'post'::text, 'sales'::text, 'video'::text, 'research'::text]))),
    CONSTRAINT cmo_lessons_week_check CHECK ((EXTRACT(isodow FROM week) = (1)::numeric))
);


--
-- Name: cmo_voice_events_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.cmo_voice_events ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.cmo_voice_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: credit_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    delta integer NOT NULL,
    reason text NOT NULL,
    job_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    external_id text,
    ref_kind text,
    ref_id uuid,
    CONSTRAINT credit_ledger_ref_kind_check CHECK ((ref_kind = ANY (ARRAY['job'::text, 'job_fee'::text, 'generation'::text, 'captions'::text, 'caption_translation'::text, 'agent_turn'::text, 'cmo_run'::text, 'work_order'::text, 'credit_order'::text]))),
    CONSTRAINT credit_ledger_ref_pair CHECK (((ref_kind IS NULL) = (ref_id IS NULL)))
);


--
-- Name: creem_customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creem_customers (
    customer_id text NOT NULL,
    user_id uuid
);


--
-- Name: creem_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creem_subscriptions (
    subscription_id text NOT NULL,
    customer_id text NOT NULL,
    user_id uuid,
    product_id text NOT NULL,
    plan text NOT NULL,
    "interval" text NOT NULL,
    status text NOT NULL,
    current_period_end timestamp with time zone,
    provider_event_at timestamp with time zone NOT NULL,
    status_priority integer NOT NULL,
    event_id text NOT NULL,
    current_transaction_id text,
    grant_anchor timestamp with time zone,
    grants_in_period integer DEFAULT 0 NOT NULL,
    CONSTRAINT creem_subscriptions_grants_in_period_check CHECK ((grants_in_period >= 0)),
    CONSTRAINT creem_subscriptions_interval_check CHECK (("interval" = ANY (ARRAY['month'::text, 'year'::text]))),
    CONSTRAINT creem_subscriptions_plan_check CHECK ((plan = ANY (ARRAY['starter'::text, 'creator'::text]))),
    CONSTRAINT creem_subscriptions_status_check CHECK ((status = ANY (ARRAY['active'::text, 'trialing'::text, 'paused'::text, 'past_due'::text, 'unpaid'::text, 'scheduled_cancel'::text, 'canceled'::text, 'expired'::text])))
);


--
-- Name: creem_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creem_transactions (
    transaction_id text NOT NULL,
    order_id text,
    customer_id text NOT NULL,
    user_id uuid,
    product_id text NOT NULL,
    subscription_id text,
    amount bigint DEFAULT 0 NOT NULL,
    currency text,
    granted_credits integer DEFAULT 0 NOT NULL,
    clawed_credits integer DEFAULT 0 NOT NULL,
    refunded_amount bigint DEFAULT 0 NOT NULL,
    paid_at timestamp with time zone NOT NULL,
    CONSTRAINT creem_transactions_amount_check CHECK ((amount >= 0)),
    CONSTRAINT creem_transactions_clawed_credits_check CHECK ((clawed_credits >= 0)),
    CONSTRAINT creem_transactions_granted_credits_check CHECK ((granted_credits >= 0)),
    CONSTRAINT creem_transactions_refunded_amount_check CHECK ((refunded_amount >= 0))
);


--
-- Name: creem_webhook_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creem_webhook_receipts (
    event_id text NOT NULL,
    event_type text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    user_id uuid,
    result jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: editor_feedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editor_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    clip_id uuid,
    category text NOT NULL,
    summary text NOT NULL,
    details text,
    severity text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT editor_feedback_category_check CHECK ((category = ANY (ARRAY['missing_capability'::text, 'wrong_result'::text, 'confusing_ux'::text, 'failure'::text, 'suggestion'::text]))),
    CONSTRAINT editor_feedback_details_check CHECK (((details IS NULL) OR (char_length(details) <= 4000))),
    CONSTRAINT editor_feedback_severity_check CHECK (((severity IS NULL) OR (severity = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text])))),
    CONSTRAINT editor_feedback_summary_check CHECK (((char_length(summary) >= 1) AND (char_length(summary) <= 300)))
);


--
-- Name: editor_transcripts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.editor_transcripts (
    clip_id uuid NOT NULL,
    hash text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT editor_transcripts_body_check CHECK ((octet_length(body) < 524288)),
    CONSTRAINT editor_transcripts_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: email_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    day date NOT NULL,
    approval_ids uuid[] NOT NULL,
    status text DEFAULT 'claimed'::text NOT NULL,
    provider_id text,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    subject text,
    summary jsonb,
    CONSTRAINT email_log_approval_ids_check CHECK (((cardinality(approval_ids) <= 50) AND ((cardinality(approval_ids) >= 1) OR (kind = ANY (ARRAY['digest'::text, 'weekly'::text]))))),
    CONSTRAINT email_log_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT email_log_kind_check CHECK ((kind = ANY (ARRAY['digest'::text, 'weekly'::text, 'push'::text, 'expiring'::text]))),
    CONSTRAINT email_log_provider_id_check CHECK ((char_length(provider_id) <= 100)),
    CONSTRAINT email_log_status_check CHECK ((status = ANY (ARRAY['claimed'::text, 'sent'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT email_log_subject_check CHECK ((char_length(subject) <= 200)),
    CONSTRAINT email_log_summary_check CHECK (((jsonb_typeof(summary) = 'object'::text) AND (octet_length((summary)::text) <= 4096)))
);


--
-- Name: generations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.generations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    job_id uuid NOT NULL,
    clip_id uuid,
    kind text NOT NULL,
    model text NOT NULL,
    spec jsonb NOT NULL,
    spec_hash text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    credits_reserved integer NOT NULL,
    credits_final integer,
    task_id uuid,
    media_asset_id uuid,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    after_id uuid,
    sent_at timestamp with time zone,
    quality jsonb,
    start_after_id uuid,
    end_after_id uuid,
    CONSTRAINT generations_credits_final_check CHECK ((credits_final >= 0)),
    CONSTRAINT generations_credits_reserved_check CHECK ((credits_reserved >= 0)),
    CONSTRAINT generations_kind_check CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'voice'::text, 'audio'::text]))),
    CONSTRAINT generations_quality_check CHECK (((quality IS NULL) OR public.generation_quality_ok(quality))),
    CONSTRAINT generations_spec_hash_check CHECK ((spec_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT generations_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: legacy_photo_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_photo_posts (
    id uuid,
    user_id uuid,
    photos text[],
    caption text,
    platforms text[],
    status text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: library_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.library_entries (
    opportunity_id uuid NOT NULL,
    user_id uuid NOT NULL,
    theme_id uuid,
    summary text NOT NULL,
    quotes jsonb DEFAULT '[]'::jsonb NOT NULL,
    platform text NOT NULL,
    community text DEFAULT ''::text NOT NULL,
    posted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT library_entries_community_check CHECK ((char_length(community) <= 100)),
    CONSTRAINT library_entries_platform_check CHECK ((platform = ANY (ARRAY['reddit'::text, 'hn'::text, 'facebook'::text, 'threads'::text]))),
    CONSTRAINT library_entries_quotes_check CHECK (((jsonb_typeof(quotes) = 'array'::text) AND (jsonb_array_length(quotes) <= 4) AND (octet_length((quotes)::text) <= 2048))),
    CONSTRAINT library_entries_summary_check CHECK (((char_length(summary) >= 1) AND (char_length(summary) <= 200)))
);


--
-- Name: library_themes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.library_themes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT library_themes_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80)))
);


--
-- Name: marketing_documents_latest; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.marketing_documents_latest WITH (security_invoker='true') AS
 SELECT DISTINCT ON (user_id, kind) id,
    user_id,
    kind,
    version,
    body,
    created_by,
    created_at
   FROM public.marketing_documents
  ORDER BY user_id, kind, version DESC;


--
-- Name: mcp_confirms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mcp_confirms (
    user_id uuid NOT NULL,
    nonce uuid NOT NULL,
    used_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: mcp_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mcp_grants (
    user_id uuid NOT NULL,
    client_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT mcp_grants_client_id_check CHECK (((char_length(client_id) >= 1) AND (char_length(client_id) <= 200)))
);


--
-- Name: media_transcripts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_transcripts (
    asset_id uuid NOT NULL,
    user_id uuid NOT NULL,
    hash text NOT NULL,
    body text NOT NULL,
    seconds numeric NOT NULL,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_transcripts_body_check CHECK ((octet_length(body) < 524288)),
    CONSTRAINT media_transcripts_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT media_transcripts_seconds_check CHECK ((seconds > (0)::numeric)),
    CONSTRAINT media_transcripts_source_check CHECK ((source = ANY (ARRAY['scribe'::text, 'fake'::text, 'import'::text])))
);


--
-- Name: my_competitor_mentions; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.my_competitor_mentions WITH (security_invoker='true') AS
 SELECT c.id AS competitor_id,
    c.name,
    (date_trunc('week'::text, o.created_at))::date AS week,
    (count(*))::integer AS mentions
   FROM (public.competitors c
     JOIN public.opportunities o ON (((o.user_id = c.user_id) AND (((o.title || ' '::text) || o.snippet) ~* (('\m'::text || regexp_replace(c.name, '([.^$*+?()\[\]{}|\\-])'::text, '\\\1'::text, 'g'::text)) || '\M'::text)))))
  WHERE ((c.user_id = ( SELECT auth.uid() AS uid)) AND (char_length(c.name) >= 3))
  GROUP BY c.id, c.name, (date_trunc('week'::text, o.created_at));


--
-- Name: operation_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.operation_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    platform text NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    result text DEFAULT 'ok'::text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: orphan_scan_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orphan_scan_cursors (
    bucket text NOT NULL,
    after_path text DEFAULT ''::text NOT NULL,
    CONSTRAINT orphan_scan_cursors_bucket_check CHECK ((bucket = ANY (ARRAY['sources'::text, 'media'::text])))
);


--
-- Name: page_captures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.page_captures (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    url text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    error text,
    task_id uuid,
    title text,
    width integer,
    height integer,
    image_path text,
    boxes_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT page_captures_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT page_captures_height_check CHECK ((height > 0)),
    CONSTRAINT page_captures_ready_check CHECK (((status <> 'ready'::text) OR ((image_path IS NOT NULL) AND (boxes_path IS NOT NULL) AND (width IS NOT NULL) AND (height IS NOT NULL)))),
    CONSTRAINT page_captures_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT page_captures_title_check CHECK ((char_length(title) <= 300)),
    CONSTRAINT page_captures_url_check CHECK (((char_length(url) >= 1) AND (char_length(url) <= 2048))),
    CONSTRAINT page_captures_width_check CHECK ((width > 0))
);


--
-- Name: post_metrics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.post_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    item_id uuid NOT NULL,
    url text NOT NULL,
    views bigint,
    likes bigint,
    replies bigint,
    reposts bigint,
    measured_at timestamp with time zone DEFAULT now() NOT NULL,
    source text DEFAULT 'public'::text NOT NULL,
    impressions bigint,
    engagements bigint,
    CONSTRAINT post_metrics_engagements_check CHECK ((engagements >= 0)),
    CONSTRAINT post_metrics_impressions_check CHECK ((impressions >= 0)),
    CONSTRAINT post_metrics_likes_check CHECK ((likes >= 0)),
    CONSTRAINT post_metrics_replies_check CHECK ((replies >= 0)),
    CONSTRAINT post_metrics_reposts_check CHECK ((reposts >= 0)),
    CONSTRAINT post_metrics_source_check CHECK ((source = ANY (ARRAY['public'::text, 'zernio'::text]))),
    CONSTRAINT post_metrics_url_check CHECK ((char_length(url) <= 500)),
    CONSTRAINT post_metrics_views_check CHECK ((views >= 0))
);


--
-- Name: product_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.product_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.product_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    job_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT projects_kind_check CHECK ((kind = ANY (ARRAY['clip'::text, 'edit'::text])))
);


--
-- Name: provider_prices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_prices (
    provider text NOT NULL,
    unit text NOT NULL,
    micro_usd numeric NOT NULL,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    note text,
    CONSTRAINT provider_prices_micro_usd_check CHECK ((micro_usd >= (0)::numeric)),
    CONSTRAINT provider_prices_note_check CHECK (((note IS NULL) OR (char_length(note) <= 300))),
    CONSTRAINT provider_prices_provider_check CHECK ((provider = ANY (ARRAY['scrapecreators'::text, 'fal'::text, 'elevenlabs'::text]))),
    CONSTRAINT provider_prices_unit_check CHECK ((unit ~ '^[a-z0-9_:.-]{1,80}$'::text))
);


--
-- Name: provider_spend_cap; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_spend_cap (
    id boolean DEFAULT true NOT NULL,
    micro_usd bigint NOT NULL,
    CONSTRAINT provider_spend_cap_id_check CHECK (id),
    CONSTRAINT provider_spend_cap_micro_usd_check CHECK ((micro_usd > 0))
);


--
-- Name: provider_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    provider text NOT NULL,
    model_or_endpoint text NOT NULL,
    units jsonb DEFAULT '{}'::jsonb NOT NULL,
    micro_usd bigint DEFAULT 0 NOT NULL,
    priced boolean DEFAULT true NOT NULL,
    ref_kind text,
    ref_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT provider_usage_micro_usd_check CHECK ((micro_usd >= 0)),
    CONSTRAINT provider_usage_model_or_endpoint_check CHECK (((char_length(model_or_endpoint) >= 1) AND (char_length(model_or_endpoint) <= 120))),
    CONSTRAINT provider_usage_provider_check CHECK ((provider = ANY (ARRAY['anthropic'::text, 'gemini'::text, 'groq'::text, 'openai_compat'::text, 'scrapecreators'::text, 'fal'::text, 'elevenlabs'::text]))),
    CONSTRAINT provider_usage_ref_kind_check CHECK ((ref_kind = ANY (ARRAY['cmo_run'::text, 'agent_turn'::text, 'generation'::text, 'task'::text, 'work_order'::text, 'mcp'::text]))),
    CONSTRAINT provider_usage_units_check CHECK (((jsonb_typeof(units) = 'object'::text) AND (octet_length((units)::text) <= 1024)))
);


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    failed_at timestamp with time zone,
    last_pushed_at timestamp with time zone,
    failures smallint DEFAULT 0 NOT NULL,
    CONSTRAINT push_subscriptions_auth_check CHECK ((auth ~ '^[A-Za-z0-9_-]{8,100}={0,2}$'::text)),
    CONSTRAINT push_subscriptions_endpoint_check CHECK (public.push_endpoint_allowed(endpoint)),
    CONSTRAINT push_subscriptions_p256dh_check CHECK ((p256dh ~ '^[A-Za-z0-9_-]{20,200}={0,2}$'::text)),
    CONSTRAINT push_subscriptions_user_agent_check CHECK ((char_length(user_agent) <= 300))
);


--
-- Name: rate_limits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rate_limits (
    user_id uuid NOT NULL,
    bucket text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    count integer NOT NULL
);


--
-- Name: scene_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scene_codes (
    user_id uuid NOT NULL,
    hash text NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scene_codes_code_check CHECK (((char_length(code) >= 1) AND (char_length(code) <= 32000))),
    CONSTRAINT scene_codes_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: short_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    parent_clip_id uuid NOT NULL,
    parent_hash text NOT NULL,
    order_id uuid,
    status text DEFAULT 'picking'::text NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT short_batches_error_check CHECK ((char_length(error) <= 500)),
    CONSTRAINT short_batches_parent_hash_check CHECK ((parent_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT short_batches_status_check CHECK ((status = ANY (ARRAY['picking'::text, 'building'::text, 'rendering'::text, 'waiting_founder'::text, 'approved'::text, 'sent_back'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: shorts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shorts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    parent_clip_id uuid,
    short_clip_id uuid,
    source_start numeric NOT NULL,
    source_end numeric NOT NULL,
    hook text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'building'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shorts_check CHECK (((source_end > source_start) AND ((source_end - source_start) <= (180)::numeric))),
    CONSTRAINT shorts_hook_check CHECK (((char_length(hook) >= 1) AND (char_length(hook) <= 120))),
    CONSTRAINT shorts_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 300))),
    CONSTRAINT shorts_source_start_check CHECK ((source_start >= (0)::numeric)),
    CONSTRAINT shorts_status_check CHECK ((status = ANY (ARRAY['building'::text, 'rendering'::text, 'ready'::text, 'approved'::text, 'sent_back'::text, 'failed'::text])))
);


--
-- Name: signup_outcomes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.signup_outcomes (
    id bigint NOT NULL,
    signup_day date NOT NULL,
    channel text NOT NULL,
    heard_from text,
    free_scan boolean DEFAULT false NOT NULL,
    people_found integer DEFAULT 0 NOT NULL,
    paid boolean DEFAULT false NOT NULL,
    deleted_as text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT signup_outcomes_deleted_as_check CHECK ((deleted_as = ANY (ARRAY['self'::text, 'unpaid'::text])))
);


--
-- Name: signup_outcomes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.signup_outcomes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.signup_outcomes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: storage_deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storage_deletions (
    id bigint NOT NULL,
    bucket text NOT NULL,
    path text NOT NULL,
    job_id uuid,
    user_id uuid,
    attempts integer DEFAULT 0 NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    deferred_at timestamp with time zone,
    CONSTRAINT storage_deletions_bucket_check CHECK ((bucket = ANY (ARRAY['clips'::text, 'sources'::text, 'renders'::text, 'media'::text, 'exports'::text, 'brand'::text, 'captures'::text, 'photos'::text]))),
    CONSTRAINT storage_deletions_path_check CHECK (((path <> ''::text) AND (path !~~ '%..%'::text)))
);


--
-- Name: storage_deletions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.storage_deletions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: storage_deletions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.storage_deletions_id_seq OWNED BY public.storage_deletions.id;


--
-- Name: subreddit_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subreddit_rules (
    subreddit text NOT NULL,
    verdict text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL,
    min_karma integer,
    min_account_age_days integer,
    megathread boolean DEFAULT false NOT NULL,
    no_dms boolean DEFAULT false NOT NULL,
    rules_text text,
    submit_text text,
    guide jsonb,
    CONSTRAINT subreddit_rules_guide_check CHECK (((guide IS NULL) OR (jsonb_typeof(guide) = 'object'::text))),
    CONSTRAINT subreddit_rules_min_account_age_days_check CHECK (((min_account_age_days >= 0) AND (min_account_age_days <= 3650))),
    CONSTRAINT subreddit_rules_min_karma_check CHECK (((min_karma >= 0) AND (min_karma <= 1000000))),
    CONSTRAINT subreddit_rules_rules_text_check CHECK (((rules_text IS NULL) OR (char_length(rules_text) <= 6000))),
    CONSTRAINT subreddit_rules_submit_text_check CHECK (((submit_text IS NULL) OR (char_length(submit_text) <= 2000))),
    CONSTRAINT subreddit_rules_subreddit_check CHECK ((subreddit ~ '^[a-z0-9_]{2,21}$'::text)),
    CONSTRAINT subreddit_rules_summary_check CHECK ((char_length(summary) <= 200)),
    CONSTRAINT subreddit_rules_verdict_check CHECK ((verdict = ANY (ARRAY['safe'::text, 'requires_disclosure'::text, 'no_product_mention'::text, 'not_verified'::text, 'skip'::text, 'mention_ok'::text, 'help_only'::text])))
);


--
-- Name: upload_reservations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.upload_reservations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    bucket text NOT NULL,
    object_name text NOT NULL,
    declared_size bigint NOT NULL,
    content_type text NOT NULL,
    project_id uuid,
    status text DEFAULT 'reserved'::text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT upload_reservations_bucket_check CHECK ((bucket = ANY (ARRAY['sources'::text, 'media'::text, 'exports'::text, 'photos'::text]))),
    CONSTRAINT upload_reservations_content_type_check CHECK (((content_type ~~ 'video/%'::text) OR ((bucket = 'photos'::text) AND (content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text]))))),
    CONSTRAINT upload_reservations_declared_size_check CHECK (((declared_size > 0) AND (declared_size <= '2147483648'::bigint))),
    CONSTRAINT upload_reservations_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'consumed'::text])))
);


--
-- Name: work_order_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_order_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    order_id uuid NOT NULL,
    department text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    kind text NOT NULL,
    text text NOT NULL,
    CONSTRAINT work_order_events_kind_check CHECK ((kind = ANY (ARRAY['created'::text, 'running'::text, 'waiting_founder'::text, 'waiting_order'::text, 'deferred'::text, 'queued'::text, 'done'::text, 'failed'::text, 'cancelled'::text, 'note'::text]))),
    CONSTRAINT work_order_events_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 200)))
);


--
-- Name: work_order_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.work_order_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.work_order_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: work_order_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_order_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    order_id uuid NOT NULL,
    model text NOT NULL,
    input_tokens integer NOT NULL,
    output_tokens integer NOT NULL,
    cache_read_tokens integer NOT NULL,
    cache_write_tokens integer NOT NULL,
    micro_usd bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT work_order_usage_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
    CONSTRAINT work_order_usage_cache_write_tokens_check CHECK ((cache_write_tokens >= 0)),
    CONSTRAINT work_order_usage_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT work_order_usage_micro_usd_check CHECK ((micro_usd >= 0)),
    CONSTRAINT work_order_usage_model_check CHECK (((char_length(model) >= 1) AND (char_length(model) <= 64))),
    CONSTRAINT work_order_usage_output_tokens_check CHECK ((output_tokens >= 0))
);


--
-- Name: worker_draft_initializations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.worker_draft_initializations (
    job_id uuid NOT NULL,
    attempt_id uuid NOT NULL,
    revisions jsonb NOT NULL
);


--
-- Name: worker_operations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.worker_operations (
    operation_key text NOT NULL,
    job_id uuid NOT NULL,
    kind text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: write_budget_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.write_budget_ledger (
    user_id uuid NOT NULL,
    table_name text NOT NULL,
    bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    id bigint NOT NULL
);


--
-- Name: write_budget_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.write_budget_ledger ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.write_budget_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: x_news_stories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.x_news_stories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    taken_at timestamp with time zone NOT NULL,
    story_id text NOT NULL,
    name text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    hook text DEFAULT ''::text NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    post_ids text[] DEFAULT '{}'::text[] NOT NULL,
    story_updated_at timestamp with time zone,
    relevant boolean DEFAULT false NOT NULL,
    topic_key text DEFAULT ''::text NOT NULL,
    CONSTRAINT x_news_stories_category_check CHECK ((char_length(category) <= 60)),
    CONSTRAINT x_news_stories_check CHECK (((NOT relevant) OR (topic_key <> ''::text))),
    CONSTRAINT x_news_stories_hook_check CHECK ((char_length(hook) <= 400)),
    CONSTRAINT x_news_stories_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120))),
    CONSTRAINT x_news_stories_post_ids_check CHECK ((cardinality(post_ids) <= 10)),
    CONSTRAINT x_news_stories_story_id_check CHECK ((story_id ~ '^[0-9]{1,19}$'::text)),
    CONSTRAINT x_news_stories_summary_check CHECK ((char_length(summary) <= 1000)),
    CONSTRAINT x_news_stories_topic_key_check CHECK ((topic_key ~ '^[a-z0-9-]{0,60}$'::text))
);


--
-- Name: zernio_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.zernio_profiles (
    user_id uuid NOT NULL,
    zernio_profile_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT zernio_profiles_zernio_profile_id_check CHECK (((char_length(zernio_profile_id) >= 1) AND (char_length(zernio_profile_id) <= 100)))
);


--
-- Name: zernio_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.zernio_receipts (
    event_id text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT zernio_receipts_event_id_check CHECK (((char_length(event_id) >= 1) AND (char_length(event_id) <= 200)))
);


--
-- Name: storage_deletions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_deletions ALTER COLUMN id SET DEFAULT nextval('public.storage_deletions_id_seq'::regclass);


--
-- Name: account_deletions account_deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_deletions
    ADD CONSTRAINT account_deletions_pkey PRIMARY KEY (id);


--
-- Name: account_metrics account_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_metrics
    ADD CONSTRAINT account_metrics_pkey PRIMARY KEY (id);


--
-- Name: account_metrics account_metrics_user_id_platform_handle_day_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_metrics
    ADD CONSTRAINT account_metrics_user_id_platform_handle_day_key UNIQUE (user_id, platform, handle, day);


--
-- Name: agent_messages agent_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_pkey PRIMARY KEY (id);


--
-- Name: agent_messages agent_messages_session_id_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_session_id_seq_key UNIQUE (session_id, seq);


--
-- Name: agent_model_prices agent_model_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_model_prices
    ADD CONSTRAINT agent_model_prices_pkey PRIMARY KEY (pattern);


--
-- Name: agent_sessions agent_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_sessions
    ADD CONSTRAINT agent_sessions_pkey PRIMARY KEY (id);


--
-- Name: agent_tool_calls agent_tool_calls_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tool_calls
    ADD CONSTRAINT agent_tool_calls_pkey PRIMARY KEY (id);


--
-- Name: agent_turn_ratings agent_turn_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turn_ratings
    ADD CONSTRAINT agent_turn_ratings_pkey PRIMARY KEY (session_id, turn_number);


--
-- Name: agent_turns agent_turns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turns
    ADD CONSTRAINT agent_turns_pkey PRIMARY KEY (id);


--
-- Name: agent_turns agent_turns_session_id_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turns
    ADD CONSTRAINT agent_turns_session_id_number_key UNIQUE (session_id, number);


--
-- Name: agent_usage agent_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_usage
    ADD CONSTRAINT agent_usage_pkey PRIMARY KEY (id);


--
-- Name: ai_models ai_models_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_models
    ADD CONSTRAINT ai_models_pkey PRIMARY KEY (id);


--
-- Name: api_keys api_keys_key_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: api_keys api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);


--
-- Name: app_owners app_owners_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_owners
    ADD CONSTRAINT app_owners_pkey PRIMARY KEY (email);


--
-- Name: approvals approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_pkey PRIMARY KEY (id);


--
-- Name: artifacts artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT artifacts_pkey PRIMARY KEY (job_id, kind, version);


--
-- Name: best_slots best_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.best_slots
    ADD CONSTRAINT best_slots_pkey PRIMARY KEY (user_id, platform, hour);


--
-- Name: billing_catalog billing_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_catalog
    ADD CONSTRAINT billing_catalog_pkey PRIMARY KEY (creem_product_id);


--
-- Name: billing_catalog billing_catalog_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_catalog
    ADD CONSTRAINT billing_catalog_slug_key UNIQUE (slug);


--
-- Name: brand_kits brand_kits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_pkey PRIMARY KEY (id);


--
-- Name: caption_translations caption_translations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.caption_translations
    ADD CONSTRAINT caption_translations_pkey PRIMARY KEY (id);


--
-- Name: card_budget card_budget_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_budget
    ADD CONSTRAINT card_budget_pkey PRIMARY KEY (user_id, day);


--
-- Name: clips clips_job_id_idx_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clips
    ADD CONSTRAINT clips_job_id_idx_key UNIQUE (job_id, idx);


--
-- Name: clips clips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clips
    ADD CONSTRAINT clips_pkey PRIMARY KEY (id);


--
-- Name: cmo_corrections cmo_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_corrections
    ADD CONSTRAINT cmo_corrections_pkey PRIMARY KEY (id);


--
-- Name: cmo_draft_outcomes cmo_draft_outcomes_department_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_outcomes
    ADD CONSTRAINT cmo_draft_outcomes_department_item_id_key UNIQUE (department, item_id);


--
-- Name: cmo_draft_outcomes cmo_draft_outcomes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_outcomes
    ADD CONSTRAINT cmo_draft_outcomes_pkey PRIMARY KEY (id);


--
-- Name: cmo_draft_ratings cmo_draft_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_ratings
    ADD CONSTRAINT cmo_draft_ratings_pkey PRIMARY KEY (id);


--
-- Name: cmo_draft_ratings cmo_draft_ratings_round_item_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_ratings
    ADD CONSTRAINT cmo_draft_ratings_round_item_id_version_key UNIQUE (round, item_id, version);


--
-- Name: cmo_goals cmo_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_goals
    ADD CONSTRAINT cmo_goals_pkey PRIMARY KEY (id);


--
-- Name: cmo_goals cmo_goals_user_id_week_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_goals
    ADD CONSTRAINT cmo_goals_user_id_week_key UNIQUE (user_id, week);


--
-- Name: cmo_insights cmo_insights_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_insights
    ADD CONSTRAINT cmo_insights_pkey PRIMARY KEY (id);


--
-- Name: cmo_lessons cmo_lessons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_lessons
    ADD CONSTRAINT cmo_lessons_pkey PRIMARY KEY (id);


--
-- Name: cmo_lessons cmo_lessons_user_id_week_topic_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_lessons
    ADD CONSTRAINT cmo_lessons_user_id_week_topic_key UNIQUE (user_id, week, topic);


--
-- Name: cmo_memories cmo_memories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_memories
    ADD CONSTRAINT cmo_memories_pkey PRIMARY KEY (id);


--
-- Name: cmo_runs cmo_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_runs
    ADD CONSTRAINT cmo_runs_pkey PRIMARY KEY (id);


--
-- Name: cmo_voice_events cmo_voice_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_voice_events
    ADD CONSTRAINT cmo_voice_events_pkey PRIMARY KEY (id);


--
-- Name: competitors competitors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.competitors
    ADD CONSTRAINT competitors_pkey PRIMARY KEY (id);


--
-- Name: competitors competitors_user_id_site_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.competitors
    ADD CONSTRAINT competitors_user_id_site_key UNIQUE (user_id, site);


--
-- Name: content_items content_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_items
    ADD CONSTRAINT content_items_pkey PRIMARY KEY (id);


--
-- Name: credit_ledger credit_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_pkey PRIMARY KEY (id);


--
-- Name: credit_orders credit_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_orders
    ADD CONSTRAINT credit_orders_pkey PRIMARY KEY (id);


--
-- Name: credit_orders credit_orders_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_orders
    ADD CONSTRAINT credit_orders_request_id_key UNIQUE (request_id);


--
-- Name: creem_customers creem_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_customers
    ADD CONSTRAINT creem_customers_pkey PRIMARY KEY (customer_id);


--
-- Name: creem_subscriptions creem_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_subscriptions
    ADD CONSTRAINT creem_subscriptions_pkey PRIMARY KEY (subscription_id);


--
-- Name: creem_transactions creem_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_transactions
    ADD CONSTRAINT creem_transactions_pkey PRIMARY KEY (transaction_id);


--
-- Name: creem_webhook_receipts creem_webhook_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_webhook_receipts
    ADD CONSTRAINT creem_webhook_receipts_pkey PRIMARY KEY (event_id);


--
-- Name: deliverables deliverables_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliverables
    ADD CONSTRAINT deliverables_pkey PRIMARY KEY (id);


--
-- Name: deliverables deliverables_ref_kind_ref_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliverables
    ADD CONSTRAINT deliverables_ref_kind_ref_id_key UNIQUE (ref_kind, ref_id);


--
-- Name: editor_feedback editor_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_feedback
    ADD CONSTRAINT editor_feedback_pkey PRIMARY KEY (id);


--
-- Name: editor_projects editor_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_projects
    ADD CONSTRAINT editor_projects_pkey PRIMARY KEY (clip_id);


--
-- Name: editor_revisions editor_revisions_clip_id_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_revisions
    ADD CONSTRAINT editor_revisions_clip_id_number_key UNIQUE (clip_id, number);


--
-- Name: editor_revisions editor_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_revisions
    ADD CONSTRAINT editor_revisions_pkey PRIMARY KEY (id);


--
-- Name: editor_skills editor_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_skills
    ADD CONSTRAINT editor_skills_pkey PRIMARY KEY (id);


--
-- Name: editor_skills editor_skills_user_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_skills
    ADD CONSTRAINT editor_skills_user_id_name_key UNIQUE (user_id, name);


--
-- Name: editor_transcripts editor_transcripts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_transcripts
    ADD CONSTRAINT editor_transcripts_pkey PRIMARY KEY (clip_id, hash);


--
-- Name: email_log email_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_log
    ADD CONSTRAINT email_log_pkey PRIMARY KEY (id);


--
-- Name: generations generations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: library_entries library_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.library_entries
    ADD CONSTRAINT library_entries_pkey PRIMARY KEY (opportunity_id);


--
-- Name: library_themes library_themes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.library_themes
    ADD CONSTRAINT library_themes_pkey PRIMARY KEY (id);


--
-- Name: look_checks look_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.look_checks
    ADD CONSTRAINT look_checks_pkey PRIMARY KEY (id);


--
-- Name: marketing_documents marketing_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.marketing_documents
    ADD CONSTRAINT marketing_documents_pkey PRIMARY KEY (id);


--
-- Name: marketing_documents marketing_documents_user_id_kind_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.marketing_documents
    ADD CONSTRAINT marketing_documents_user_id_kind_version_key UNIQUE (user_id, kind, version);


--
-- Name: mcp_confirms mcp_confirms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_confirms
    ADD CONSTRAINT mcp_confirms_pkey PRIMARY KEY (user_id, nonce);


--
-- Name: mcp_grants mcp_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_grants
    ADD CONSTRAINT mcp_grants_pkey PRIMARY KEY (user_id, client_id);


--
-- Name: media_assets media_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_pkey PRIMARY KEY (id);


--
-- Name: media_assets media_assets_storage_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_storage_path_key UNIQUE (storage_path);


--
-- Name: media_transcripts media_transcripts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_transcripts
    ADD CONSTRAINT media_transcripts_pkey PRIMARY KEY (asset_id);


--
-- Name: notify_settings notify_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notify_settings
    ADD CONSTRAINT notify_settings_pkey PRIMARY KEY (user_id);


--
-- Name: notify_settings notify_settings_unsubscribe_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notify_settings
    ADD CONSTRAINT notify_settings_unsubscribe_token_key UNIQUE (unsubscribe_token);


--
-- Name: operation_log operation_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_log
    ADD CONSTRAINT operation_log_pkey PRIMARY KEY (id);


--
-- Name: operation_log operation_log_user_id_platform_action_target_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_log
    ADD CONSTRAINT operation_log_user_id_platform_action_target_key UNIQUE (user_id, platform, action, target);


--
-- Name: opportunities opportunities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opportunities
    ADD CONSTRAINT opportunities_pkey PRIMARY KEY (id);


--
-- Name: opportunities opportunities_user_id_url_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opportunities
    ADD CONSTRAINT opportunities_user_id_url_key UNIQUE (user_id, url);


--
-- Name: orphan_scan_cursors orphan_scan_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orphan_scan_cursors
    ADD CONSTRAINT orphan_scan_cursors_pkey PRIMARY KEY (bucket);


--
-- Name: page_captures page_captures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_captures
    ADD CONSTRAINT page_captures_pkey PRIMARY KEY (id);


--
-- Name: post_metrics post_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_metrics
    ADD CONSTRAINT post_metrics_pkey PRIMARY KEY (id);


--
-- Name: post_variants post_variants_item_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_variants
    ADD CONSTRAINT post_variants_item_platform_key UNIQUE (item_id, platform);


--
-- Name: post_variants post_variants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_variants
    ADD CONSTRAINT post_variants_pkey PRIMARY KEY (id);


--
-- Name: product_events product_events_kind_ref_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_events
    ADD CONSTRAINT product_events_kind_ref_id_key UNIQUE (kind, ref_id);


--
-- Name: product_events product_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_events
    ADD CONSTRAINT product_events_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: projects projects_job_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_job_id_key UNIQUE (job_id);


--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);


--
-- Name: provider_prices provider_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_prices
    ADD CONSTRAINT provider_prices_pkey PRIMARY KEY (provider, unit, valid_from);


--
-- Name: provider_spend_cap provider_spend_cap_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_spend_cap
    ADD CONSTRAINT provider_spend_cap_pkey PRIMARY KEY (id);


--
-- Name: provider_usage provider_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_usage
    ADD CONSTRAINT provider_usage_pkey PRIMARY KEY (id);


--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: rate_limits rate_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_limits
    ADD CONSTRAINT rate_limits_pkey PRIMARY KEY (user_id, bucket, window_start);


--
-- Name: sales_settings sales_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_settings
    ADD CONSTRAINT sales_settings_pkey PRIMARY KEY (user_id);


--
-- Name: scene_codes scene_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scene_codes
    ADD CONSTRAINT scene_codes_pkey PRIMARY KEY (user_id, hash);


--
-- Name: schedule_slots schedule_slots_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: schedule_slots schedule_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_pkey PRIMARY KEY (id);


--
-- Name: short_batches short_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_batches
    ADD CONSTRAINT short_batches_pkey PRIMARY KEY (id);


--
-- Name: shorts shorts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shorts
    ADD CONSTRAINT shorts_pkey PRIMARY KEY (id);


--
-- Name: shorts shorts_short_clip_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shorts
    ADD CONSTRAINT shorts_short_clip_id_key UNIQUE (short_clip_id);


--
-- Name: signup_outcomes signup_outcomes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_outcomes
    ADD CONSTRAINT signup_outcomes_pkey PRIMARY KEY (id);


--
-- Name: social_accounts social_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_pkey PRIMARY KEY (id);


--
-- Name: social_accounts social_accounts_user_id_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_user_id_platform_key UNIQUE (user_id, platform);


--
-- Name: social_accounts social_accounts_zernio_account_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_zernio_account_id_key UNIQUE (zernio_account_id);


--
-- Name: storage_deletions storage_deletions_bucket_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_deletions
    ADD CONSTRAINT storage_deletions_bucket_path_key UNIQUE (bucket, path);


--
-- Name: storage_deletions storage_deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_deletions
    ADD CONSTRAINT storage_deletions_pkey PRIMARY KEY (id);


--
-- Name: studio_steps studio_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.studio_steps
    ADD CONSTRAINT studio_steps_pkey PRIMARY KEY (id);


--
-- Name: subreddit_rules subreddit_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subreddit_rules
    ADD CONSTRAINT subreddit_rules_pkey PRIMARY KEY (subreddit);


--
-- Name: tasks tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);


--
-- Name: tasks tasks_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_request_id_key UNIQUE (request_id);


--
-- Name: upload_reservations upload_reservations_bucket_object_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_reservations
    ADD CONSTRAINT upload_reservations_bucket_object_name_key UNIQUE (bucket, object_name);


--
-- Name: upload_reservations upload_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_reservations
    ADD CONSTRAINT upload_reservations_pkey PRIMARY KEY (id);


--
-- Name: work_order_events work_order_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_order_events
    ADD CONSTRAINT work_order_events_pkey PRIMARY KEY (id);


--
-- Name: work_order_usage work_order_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_order_usage
    ADD CONSTRAINT work_order_usage_pkey PRIMARY KEY (id);


--
-- Name: work_orders work_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_orders
    ADD CONSTRAINT work_orders_pkey PRIMARY KEY (id);


--
-- Name: worker_draft_initializations worker_draft_initializations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.worker_draft_initializations
    ADD CONSTRAINT worker_draft_initializations_pkey PRIMARY KEY (job_id, attempt_id);


--
-- Name: worker_operations worker_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.worker_operations
    ADD CONSTRAINT worker_operations_pkey PRIMARY KEY (operation_key);


--
-- Name: write_budget_ledger write_budget_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.write_budget_ledger
    ADD CONSTRAINT write_budget_ledger_pkey PRIMARY KEY (id);


--
-- Name: x_news_stories x_news_stories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.x_news_stories
    ADD CONSTRAINT x_news_stories_pkey PRIMARY KEY (id);


--
-- Name: x_news_stories x_news_stories_taken_at_story_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.x_news_stories
    ADD CONSTRAINT x_news_stories_taken_at_story_id_key UNIQUE (taken_at, story_id);


--
-- Name: zernio_profiles zernio_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zernio_profiles
    ADD CONSTRAINT zernio_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: zernio_profiles zernio_profiles_zernio_profile_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zernio_profiles
    ADD CONSTRAINT zernio_profiles_zernio_profile_id_key UNIQUE (zernio_profile_id);


--
-- Name: zernio_receipts zernio_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zernio_receipts
    ADD CONSTRAINT zernio_receipts_pkey PRIMARY KEY (event_id);


--
-- Name: account_deletions_open_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX account_deletions_open_key ON public.account_deletions USING btree (user_id) WHERE (done_at IS NULL);


--
-- Name: account_metrics_social_account_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_metrics_social_account_id_idx ON public.account_metrics USING btree (social_account_id);


--
-- Name: account_metrics_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_metrics_user_idx ON public.account_metrics USING btree (user_id, day DESC);


--
-- Name: agent_messages_turn_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_messages_turn_id_idx ON public.agent_messages USING btree (turn_id);


--
-- Name: agent_sessions_clip_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_sessions_clip_idx ON public.agent_sessions USING btree (clip_id, created_at DESC);


--
-- Name: agent_sessions_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_sessions_job_idx ON public.agent_sessions USING btree (job_id, created_at DESC);


--
-- Name: agent_sessions_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_sessions_user_id_idx ON public.agent_sessions USING btree (user_id);


--
-- Name: agent_tool_calls_turn_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_tool_calls_turn_idx ON public.agent_tool_calls USING btree (turn_id, created_at);


--
-- Name: agent_turn_ratings_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_turn_ratings_user_idx ON public.agent_turn_ratings USING btree (user_id, created_at DESC);


--
-- Name: agent_turns_checkpoint_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_turns_checkpoint_id_idx ON public.agent_turns USING btree (checkpoint_id);


--
-- Name: agent_turns_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_turns_open_idx ON public.agent_turns USING btree (created_at) WHERE (status = ANY (ARRAY['running'::text, 'awaiting_browser'::text, 'awaiting_approval'::text, 'awaiting_input'::text, 'awaiting_continue'::text]));


--
-- Name: agent_usage_turn_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_usage_turn_id_idx ON public.agent_usage USING btree (turn_id);


--
-- Name: api_keys_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX api_keys_user_idx ON public.api_keys USING btree (user_id, created_at DESC);


--
-- Name: approvals_auto_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approvals_auto_idx ON public.approvals USING btree (auto_at) WHERE ((status = 'waiting'::text) AND (auto_at IS NOT NULL));


--
-- Name: approvals_held_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approvals_held_idx ON public.approvals USING btree (held_until) WHERE (status = 'held'::text);


--
-- Name: approvals_one_waiting; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approvals_one_waiting ON public.approvals USING btree (ref_kind, ref_id) WHERE (status = ANY (ARRAY['waiting'::text, 'held'::text]));


--
-- Name: approvals_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approvals_user_idx ON public.approvals USING btree (user_id, status, created_at);


--
-- Name: artifacts_attempt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX artifacts_attempt_idx ON public.artifacts USING btree (job_id, kind, attempt_id);


--
-- Name: brand_kits_one_default_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brand_kits_one_default_idx ON public.brand_kits USING btree (user_id) WHERE is_default;


--
-- Name: brand_kits_user_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brand_kits_user_name_idx ON public.brand_kits USING btree (user_id, lower(name));


--
-- Name: caption_translations_clip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX caption_translations_clip_id_idx ON public.caption_translations USING btree (clip_id);


--
-- Name: caption_translations_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX caption_translations_user_idx ON public.caption_translations USING btree (user_id, created_at DESC);


--
-- Name: clips_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX clips_parent_idx ON public.clips USING btree (parent_clip_id) WHERE (parent_clip_id IS NOT NULL);


--
-- Name: cmo_corrections_mode_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_corrections_mode_idx ON public.cmo_corrections USING btree (user_id, edit_mode, created_at DESC) WHERE (edit_mode IS NOT NULL);


--
-- Name: cmo_corrections_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_corrections_user_idx ON public.cmo_corrections USING btree (user_id, status, created_at DESC);


--
-- Name: cmo_draft_outcomes_unclassified_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_draft_outcomes_unclassified_idx ON public.cmo_draft_outcomes USING btree (decided_at) WHERE ((classified_at IS NULL) AND (action = 'approve'::text));


--
-- Name: cmo_draft_outcomes_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_draft_outcomes_user_idx ON public.cmo_draft_outcomes USING btree (user_id, decided_at DESC);


--
-- Name: cmo_draft_ratings_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_draft_ratings_item_idx ON public.cmo_draft_ratings USING btree (item_id);


--
-- Name: cmo_draft_ratings_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_draft_ratings_user_idx ON public.cmo_draft_ratings USING btree (user_id, created_at DESC);


--
-- Name: cmo_goals_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_goals_run_id_idx ON public.cmo_goals USING btree (run_id);


--
-- Name: cmo_goals_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_goals_user_idx ON public.cmo_goals USING btree (user_id, week DESC);


--
-- Name: cmo_insights_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_insights_run_id_idx ON public.cmo_insights USING btree (run_id);


--
-- Name: cmo_insights_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_insights_user_idx ON public.cmo_insights USING btree (user_id, kind, created_at DESC);


--
-- Name: cmo_lessons_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_lessons_run_id_idx ON public.cmo_lessons USING btree (run_id);


--
-- Name: cmo_lessons_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_lessons_user_idx ON public.cmo_lessons USING btree (user_id, week DESC);


--
-- Name: cmo_memories_source_outcome_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cmo_memories_source_outcome_key ON public.cmo_memories USING btree (source_outcome) WHERE (source_outcome IS NOT NULL);


--
-- Name: cmo_memories_source_run_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_memories_source_run_idx ON public.cmo_memories USING btree (source_run);


--
-- Name: cmo_memories_topic_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_memories_topic_idx ON public.cmo_memories USING btree (user_id, topic, importance DESC, created_at DESC);


--
-- Name: cmo_memories_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_memories_user_idx ON public.cmo_memories USING btree (user_id, created_at DESC);


--
-- Name: cmo_memories_voice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_memories_voice_idx ON public.cmo_memories USING btree (user_id, created_at DESC) WHERE ((topic = 'post'::text) AND (kind = 'preference'::text));


--
-- Name: cmo_runs_lease_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_runs_lease_idx ON public.cmo_runs USING btree (lease_until) WHERE (status = 'running'::text);


--
-- Name: cmo_runs_queue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_runs_queue_idx ON public.cmo_runs USING btree (created_at) WHERE (status = 'queued'::text);


--
-- Name: cmo_runs_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_runs_user_created_idx ON public.cmo_runs USING btree (user_id, created_at DESC);


--
-- Name: cmo_voice_events_correction_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_voice_events_correction_id_idx ON public.cmo_voice_events USING btree (correction_id);


--
-- Name: cmo_voice_events_document_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_voice_events_document_id_idx ON public.cmo_voice_events USING btree (document_id);


--
-- Name: cmo_voice_events_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cmo_voice_events_user_idx ON public.cmo_voice_events USING btree (user_id, seq DESC);


--
-- Name: content_items_caption_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX content_items_caption_key ON public.content_items USING btree (clip_id, platform) WHERE (clip_id IS NOT NULL);


--
-- Name: content_items_clip_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_items_clip_idx ON public.content_items USING btree (clip_id) WHERE (clip_id IS NOT NULL);


--
-- Name: content_items_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_items_run_id_idx ON public.content_items USING btree (run_id);


--
-- Name: content_items_user_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_items_user_status_idx ON public.content_items USING btree (user_id, status, day);


--
-- Name: credit_ledger_external_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX credit_ledger_external_idx ON public.credit_ledger USING btree (external_id) WHERE (external_id IS NOT NULL);


--
-- Name: credit_ledger_legacy_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_ledger_legacy_job_idx ON public.credit_ledger USING btree (job_id) WHERE (ref_kind IS NULL);


--
-- Name: credit_ledger_ref_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_ledger_ref_idx ON public.credit_ledger USING btree (ref_kind, ref_id) WHERE (ref_kind IS NOT NULL);


--
-- Name: credit_ledger_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_ledger_user_idx ON public.credit_ledger USING btree (user_id, created_at DESC);


--
-- Name: credit_orders_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_orders_open_idx ON public.credit_orders USING btree (created_at) WHERE (status = 'open'::text);


--
-- Name: credit_orders_subject_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_orders_subject_idx ON public.credit_orders USING btree (user_id, kind, subject) WHERE (status = 'open'::text);


--
-- Name: credit_orders_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_orders_user_idx ON public.credit_orders USING btree (user_id, created_at DESC);


--
-- Name: creem_customers_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX creem_customers_user_id_idx ON public.creem_customers USING btree (user_id);


--
-- Name: creem_subscriptions_annual_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX creem_subscriptions_annual_due_idx ON public.creem_subscriptions USING btree (grant_anchor) WHERE ("interval" = 'year'::text);


--
-- Name: creem_subscriptions_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX creem_subscriptions_user_idx ON public.creem_subscriptions USING btree (user_id);


--
-- Name: creem_transactions_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX creem_transactions_user_idx ON public.creem_transactions USING btree (user_id);


--
-- Name: creem_webhook_receipts_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX creem_webhook_receipts_user_id_idx ON public.creem_webhook_receipts USING btree (user_id);


--
-- Name: deliverables_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deliverables_order_idx ON public.deliverables USING btree (order_id);


--
-- Name: deliverables_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deliverables_parent_idx ON public.deliverables USING btree (parent_id) WHERE (parent_id IS NOT NULL);


--
-- Name: deliverables_post_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deliverables_post_idx ON public.deliverables USING btree (post_id) WHERE (post_id IS NOT NULL);


--
-- Name: deliverables_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deliverables_user_id_idx ON public.deliverables USING btree (user_id);


--
-- Name: editor_feedback_clip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX editor_feedback_clip_id_idx ON public.editor_feedback USING btree (clip_id);


--
-- Name: editor_feedback_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX editor_feedback_created_idx ON public.editor_feedback USING btree (created_at DESC);


--
-- Name: editor_feedback_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX editor_feedback_user_id_idx ON public.editor_feedback USING btree (user_id);


--
-- Name: editor_revisions_clip_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX editor_revisions_clip_created_idx ON public.editor_revisions USING btree (clip_id, created_at);


--
-- Name: editor_revisions_clip_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX editor_revisions_clip_number_idx ON public.editor_revisions USING btree (clip_id, number DESC);


--
-- Name: editor_transcripts_clip_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX editor_transcripts_clip_created_idx ON public.editor_transcripts USING btree (clip_id, created_at);


--
-- Name: email_log_one_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX email_log_one_digest ON public.email_log USING btree (user_id, day) WHERE (kind = 'digest'::text);


--
-- Name: email_log_one_weekly; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX email_log_one_weekly ON public.email_log USING btree (user_id, day) WHERE (kind = 'weekly'::text);


--
-- Name: email_log_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_log_user_idx ON public.email_log USING btree (user_id, created_at DESC);


--
-- Name: generations_after_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_after_idx ON public.generations USING btree (after_id) WHERE (after_id IS NOT NULL);


--
-- Name: generations_clip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_clip_id_idx ON public.generations USING btree (clip_id);


--
-- Name: generations_end_after_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_end_after_idx ON public.generations USING btree (end_after_id) WHERE (end_after_id IS NOT NULL);


--
-- Name: generations_job_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_job_id_idx ON public.generations USING btree (job_id);


--
-- Name: generations_live_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX generations_live_hash_idx ON public.generations USING btree (job_id, spec_hash) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text]));


--
-- Name: generations_media_asset_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_media_asset_id_idx ON public.generations USING btree (media_asset_id);


--
-- Name: generations_start_after_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_start_after_idx ON public.generations USING btree (start_after_id) WHERE (start_after_id IS NOT NULL);


--
-- Name: generations_task_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_task_idx ON public.generations USING btree (task_id);


--
-- Name: generations_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX generations_user_idx ON public.generations USING btree (user_id, created_at DESC);


--
-- Name: jobs_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_expiry_idx ON public.jobs USING btree (expires_at) WHERE (status = 'done'::public.job_status);


--
-- Name: jobs_expiry_sweep_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_expiry_sweep_idx ON public.jobs USING btree (expires_at, id) WHERE (purging_at IS NULL);


--
-- Name: jobs_lease_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_lease_idx ON public.jobs USING btree (lease_until) WHERE ((status = 'running'::public.job_status) AND (attempt_id IS NOT NULL));


--
-- Name: jobs_queue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_queue_idx ON public.jobs USING btree (created_at) WHERE (status = 'queued'::public.job_status);


--
-- Name: jobs_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_user_created_idx ON public.jobs USING btree (user_id, created_at DESC);


--
-- Name: jobs_user_keyset_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_user_keyset_idx ON public.jobs USING btree (user_id, created_at DESC, id DESC);


--
-- Name: jobs_warnings_finished_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_warnings_finished_idx ON public.jobs USING btree (finished_at) WHERE ((status = 'done'::public.job_status) AND (media_manifest ? 'warnings'::text));


--
-- Name: library_entries_user_theme_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX library_entries_user_theme_idx ON public.library_entries USING btree (user_id, theme_id, created_at DESC);


--
-- Name: library_themes_user_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX library_themes_user_name_idx ON public.library_themes USING btree (user_id, lower(name));


--
-- Name: look_checks_one_round; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX look_checks_one_round ON public.look_checks USING btree (ref_kind, COALESCE(order_id, ref_id), round) WHERE (status <> 'superseded'::text);


--
-- Name: look_checks_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX look_checks_order_id_idx ON public.look_checks USING btree (order_id);


--
-- Name: look_checks_sent_back_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX look_checks_sent_back_idx ON public.look_checks USING btree (created_at) WHERE (status = ANY (ARRAY['sent_back'::text, 'claimed'::text]));


--
-- Name: look_checks_task_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX look_checks_task_idx ON public.look_checks USING btree (task_id);


--
-- Name: look_checks_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX look_checks_user_id_idx ON public.look_checks USING btree (user_id);


--
-- Name: marketing_documents_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX marketing_documents_user_created_idx ON public.marketing_documents USING btree (user_id, created_at);


--
-- Name: mcp_confirms_used_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mcp_confirms_used_at ON public.mcp_confirms USING btree (user_id, used_at);


--
-- Name: media_assets_job_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_assets_job_created_idx ON public.media_assets USING btree (job_id, created_at);


--
-- Name: media_assets_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_assets_user_idx ON public.media_assets USING btree (user_id, created_at DESC);


--
-- Name: media_transcripts_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_transcripts_user_id_idx ON public.media_transcripts USING btree (user_id);


--
-- Name: operation_log_user_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operation_log_user_at_idx ON public.operation_log USING btree (user_id, platform, action, at DESC);


--
-- Name: opportunities_nudges_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opportunities_nudges_due_idx ON public.opportunities USING btree (user_id, replied_at) WHERE ((person_status = 'replied'::text) AND (nudge_draft IS NULL));


--
-- Name: opportunities_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opportunities_run_id_idx ON public.opportunities USING btree (run_id);


--
-- Name: opportunities_user_person_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opportunities_user_person_idx ON public.opportunities USING btree (user_id, person_status, status_at DESC);


--
-- Name: opportunities_user_person_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opportunities_user_person_key_idx ON public.opportunities USING btree (user_id, platform, lower(btrim(author)));


--
-- Name: opportunities_user_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opportunities_user_status_idx ON public.opportunities USING btree (user_id, status, created_at DESC);


--
-- Name: page_captures_task_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX page_captures_task_idx ON public.page_captures USING btree (task_id);


--
-- Name: page_captures_user_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX page_captures_user_recent_idx ON public.page_captures USING btree (user_id, created_at DESC);


--
-- Name: post_metrics_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_metrics_item_idx ON public.post_metrics USING btree (item_id, measured_at DESC);


--
-- Name: post_metrics_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_metrics_user_idx ON public.post_metrics USING btree (user_id, measured_at DESC);


--
-- Name: post_variants_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_variants_user_idx ON public.post_variants USING btree (user_id);


--
-- Name: product_events_user_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_events_user_kind ON public.product_events USING btree (user_id, kind, at);


--
-- Name: profiles_creem_customer_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_creem_customer_unique ON public.profiles USING btree (creem_customer_id) WHERE (creem_customer_id IS NOT NULL);


--
-- Name: projects_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_user_created_idx ON public.projects USING btree (user_id, created_at DESC, id DESC);


--
-- Name: provider_usage_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX provider_usage_created_idx ON public.provider_usage USING btree (created_at DESC);


--
-- Name: provider_usage_user_day_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX provider_usage_user_day_idx ON public.provider_usage USING btree (user_id, created_at DESC);


--
-- Name: push_subscriptions_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions USING btree (user_id);


--
-- Name: schedule_slots_account_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_account_id_idx ON public.schedule_slots USING btree (account_id);


--
-- Name: schedule_slots_approval_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_approval_id_idx ON public.schedule_slots USING btree (approval_id);


--
-- Name: schedule_slots_deliverable_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_deliverable_id_idx ON public.schedule_slots USING btree (deliverable_id);


--
-- Name: schedule_slots_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_due_idx ON public.schedule_slots USING btree (publish_at) WHERE (status = 'waiting'::text);


--
-- Name: schedule_slots_external_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_external_idx ON public.schedule_slots USING btree (external_id) WHERE (external_id IS NOT NULL);


--
-- Name: schedule_slots_media_task_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_media_task_id_idx ON public.schedule_slots USING btree (media_task_id);


--
-- Name: schedule_slots_one_live; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX schedule_slots_one_live ON public.schedule_slots USING btree (deliverable_id, platform) WHERE (status = ANY (ARRAY['proposed'::text, 'waiting'::text, 'due'::text, 'reminded'::text, 'publishing'::text, 'published'::text]));


--
-- Name: schedule_slots_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX schedule_slots_user_idx ON public.schedule_slots USING btree (user_id, publish_at);


--
-- Name: short_batches_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX short_batches_order_id_idx ON public.short_batches USING btree (order_id);


--
-- Name: short_batches_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX short_batches_parent_idx ON public.short_batches USING btree (parent_clip_id);


--
-- Name: short_batches_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX short_batches_user_idx ON public.short_batches USING btree (user_id, status, created_at);


--
-- Name: shorts_batch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shorts_batch_idx ON public.shorts USING btree (batch_id);


--
-- Name: shorts_parent_clip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shorts_parent_clip_id_idx ON public.shorts USING btree (parent_clip_id);


--
-- Name: shorts_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shorts_user_idx ON public.shorts USING btree (user_id, created_at);


--
-- Name: storage_deletions_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX storage_deletions_job_idx ON public.storage_deletions USING btree (job_id);


--
-- Name: storage_deletions_work_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX storage_deletions_work_idx ON public.storage_deletions USING btree (attempts, id);


--
-- Name: studio_steps_clip_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX studio_steps_clip_idx ON public.studio_steps USING btree (clip_id);


--
-- Name: studio_steps_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX studio_steps_order_idx ON public.studio_steps USING btree (order_id) WHERE (order_id IS NOT NULL);


--
-- Name: studio_steps_redo_of_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX studio_steps_redo_of_idx ON public.studio_steps USING btree (redo_of);


--
-- Name: studio_steps_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX studio_steps_user_idx ON public.studio_steps USING btree (user_id, status, created_at);


--
-- Name: tasks_asset_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_asset_id_idx ON public.tasks USING btree (asset_id);


--
-- Name: tasks_clip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_clip_id_idx ON public.tasks USING btree (clip_id);


--
-- Name: tasks_editor_revision_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_editor_revision_idx ON public.tasks USING btree (editor_revision_id, created_at DESC) WHERE (editor_revision_id IS NOT NULL);


--
-- Name: tasks_job_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_job_id_idx ON public.tasks USING btree (job_id);


--
-- Name: tasks_lease_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_lease_idx ON public.tasks USING btree (lease_until) WHERE (status = 'running'::text);


--
-- Name: tasks_queue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_queue_idx ON public.tasks USING btree (created_at) WHERE (status = 'queued'::text);


--
-- Name: tasks_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_user_created_idx ON public.tasks USING btree (user_id, created_at DESC);


--
-- Name: upload_reservations_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX upload_reservations_project_id_idx ON public.upload_reservations USING btree (project_id);


--
-- Name: upload_reservations_user_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX upload_reservations_user_status_idx ON public.upload_reservations USING btree (user_id, status, expires_at);


--
-- Name: work_order_events_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_order_events_order_id_idx ON public.work_order_events USING btree (order_id);


--
-- Name: work_order_events_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_order_events_user_idx ON public.work_order_events USING btree (user_id, at DESC);


--
-- Name: work_order_usage_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_order_usage_order_idx ON public.work_order_usage USING btree (order_id);


--
-- Name: work_order_usage_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_order_usage_user_id_idx ON public.work_order_usage USING btree (user_id);


--
-- Name: work_orders_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_orders_item_idx ON public.work_orders USING btree (item_id) WHERE (item_id IS NOT NULL);


--
-- Name: work_orders_one_root; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX work_orders_one_root ON public.work_orders USING btree (user_id, week) WHERE (parent_id IS NULL);


--
-- Name: work_orders_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_orders_parent_id_idx ON public.work_orders USING btree (parent_id);


--
-- Name: work_orders_root_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_orders_root_idx ON public.work_orders USING btree (root_id);


--
-- Name: work_orders_run_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_orders_run_idx ON public.work_orders USING btree (run_id) WHERE (run_id IS NOT NULL);


--
-- Name: work_orders_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_orders_user_idx ON public.work_orders USING btree (user_id, week, status);


--
-- Name: worker_operations_job_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX worker_operations_job_id_idx ON public.worker_operations USING btree (job_id);


--
-- Name: write_budget_ledger_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX write_budget_ledger_user_idx ON public.write_budget_ledger USING btree (user_id, table_name, created_at);


--
-- Name: agent_messages agent_messages_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_messages_immutable BEFORE UPDATE ON public.agent_messages FOR EACH ROW EXECUTE FUNCTION public.agent_messages_immutable();


--
-- Name: credit_ledger apply_credit_ledger_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER apply_credit_ledger_insert AFTER INSERT ON public.credit_ledger FOR EACH ROW EXECUTE FUNCTION public.apply_credit_ledger_insert();


--
-- Name: approvals approvals_autopilot; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_autopilot BEFORE INSERT ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.approvals_autopilot();


--
-- Name: approvals approvals_autopilot_skips; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_autopilot_skips AFTER UPDATE OF status ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.approvals_autopilot_skips();


--
-- Name: approvals approvals_caption_approve; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_caption_approve AFTER UPDATE OF status ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.approvals_caption_approve();


--
-- Name: approvals approvals_caption_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_caption_rules AFTER INSERT ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.approvals_caption_rules();


--
-- Name: approvals approvals_studio_lesson; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_studio_lesson AFTER UPDATE OF status, reason ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.approvals_studio_lesson();


--
-- Name: cmo_corrections approvals_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_sync AFTER INSERT OR DELETE OR UPDATE ON public.cmo_corrections FOR EACH ROW EXECUTE FUNCTION public.approvals_sync('correction');


--
-- Name: cmo_goals approvals_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_sync AFTER INSERT OR DELETE OR UPDATE ON public.cmo_goals FOR EACH ROW EXECUTE FUNCTION public.approvals_sync('goal');


--
-- Name: content_items approvals_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_sync AFTER INSERT OR DELETE OR UPDATE ON public.content_items FOR EACH ROW EXECUTE FUNCTION public.approvals_sync('content_item');


--
-- Name: opportunities approvals_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER approvals_sync AFTER INSERT OR DELETE OR UPDATE ON public.opportunities FOR EACH ROW EXECUTE FUNCTION public.approvals_sync('opportunity');


--
-- Name: billing_catalog billing_catalog_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER billing_catalog_no_delete BEFORE DELETE ON public.billing_catalog FOR EACH ROW EXECUTE FUNCTION public.billing_catalog_refuse_delete();


--
-- Name: clips clips_record_storage_deletions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER clips_record_storage_deletions BEFORE DELETE ON public.clips FOR EACH ROW EXECUTE FUNCTION public.record_clip_storage_deletions();


--
-- Name: cmo_corrections cmo_corrections_ban_risk; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_corrections_ban_risk BEFORE INSERT OR UPDATE ON public.cmo_corrections FOR EACH ROW EXECUTE FUNCTION public.cmo_corrections_ban_risk();


--
-- Name: cmo_draft_outcomes cmo_draft_outcomes_learn; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_draft_outcomes_learn AFTER INSERT OR UPDATE OF edit_mode ON public.cmo_draft_outcomes FOR EACH ROW EXECUTE FUNCTION public.cmo_draft_outcomes_learn();


--
-- Name: cmo_draft_outcomes cmo_draft_outcomes_platform; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_draft_outcomes_platform BEFORE INSERT ON public.cmo_draft_outcomes FOR EACH ROW EXECUTE FUNCTION public.cmo_draft_outcomes_platform();


--
-- Name: cmo_memories cmo_memories_ban_risk; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_memories_ban_risk BEFORE INSERT OR UPDATE ON public.cmo_memories FOR EACH ROW EXECUTE FUNCTION public.cmo_memories_ban_risk();


--
-- Name: cmo_memories cmo_memories_classify; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_memories_classify BEFORE INSERT ON public.cmo_memories FOR EACH ROW EXECUTE FUNCTION public.cmo_memories_classify();


--
-- Name: cmo_runs cmo_runs_budget_gate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_runs_budget_gate BEFORE INSERT ON public.cmo_runs FOR EACH ROW EXECUTE FUNCTION public.cmo_runs_budget_gate();


--
-- Name: cmo_runs cmo_runs_first_draft; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cmo_runs_first_draft AFTER UPDATE OF status ON public.cmo_runs FOR EACH ROW EXECUTE FUNCTION public.cmo_first_draft_after_plan();


--
-- Name: content_items content_items_paywall; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_items_paywall BEFORE INSERT OR UPDATE OF status ON public.content_items FOR EACH ROW EXECUTE FUNCTION public.paywall_on_send();


--
-- Name: content_items content_items_post_proposal; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_items_post_proposal BEFORE INSERT OR UPDATE OF status, body, platform ON public.content_items FOR EACH ROW EXECUTE FUNCTION public.content_items_post_proposal();


--
-- Name: content_items content_items_quote_card_gone; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_items_quote_card_gone BEFORE UPDATE OF photos ON public.content_items FOR EACH ROW EXECUTE FUNCTION public.content_items_quote_card_gone();


--
-- Name: deliverables deliverables_caption_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER deliverables_caption_rules AFTER INSERT ON public.deliverables FOR EACH ROW EXECUTE FUNCTION public.deliverables_caption_rules();


--
-- Name: deliverables deliverables_parent_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER deliverables_parent_guard BEFORE INSERT OR UPDATE OF parent_id, user_id ON public.deliverables FOR EACH ROW EXECUTE FUNCTION public.deliverables_parent_guard();


--
-- Name: editor_projects editor_projects_clear_finished; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER editor_projects_clear_finished BEFORE UPDATE OF document ON public.editor_projects FOR EACH ROW EXECUTE FUNCTION public.editor_projects_clear_finished();


--
-- Name: editor_projects editor_projects_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER editor_projects_rules AFTER UPDATE ON public.editor_projects FOR EACH ROW EXECUTE FUNCTION public.editor_projects_rules();


--
-- Name: editor_revisions editor_revisions_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER editor_revisions_immutable BEFORE UPDATE ON public.editor_revisions FOR EACH ROW EXECUTE FUNCTION public.freeze_clip_revision();


--
-- Name: editor_revisions editor_revisions_write_budget; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER editor_revisions_write_budget BEFORE INSERT ON public.editor_revisions FOR EACH ROW EXECUTE FUNCTION public.enforce_write_budget();


--
-- Name: editor_transcripts editor_transcripts_write_budget; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER editor_transcripts_write_budget BEFORE INSERT ON public.editor_transcripts FOR EACH ROW EXECUTE FUNCTION public.enforce_write_budget();


--
-- Name: jobs jobs_project; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER jobs_project AFTER INSERT ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.project_from_job();


--
-- Name: jobs jobs_record_storage_deletions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER jobs_record_storage_deletions BEFORE DELETE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.record_job_storage_deletions();


--
-- Name: jobs jobs_storage_expiry; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER jobs_storage_expiry BEFORE UPDATE OF status, finished_at ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.set_job_storage_expiry();


--
-- Name: marketing_documents marketing_documents_voice_events; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER marketing_documents_voice_events AFTER INSERT OR UPDATE OF created_by ON public.marketing_documents FOR EACH ROW EXECUTE FUNCTION public.marketing_documents_voice_events();


--
-- Name: marketing_documents marketing_documents_write_budget; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER marketing_documents_write_budget BEFORE INSERT ON public.marketing_documents FOR EACH ROW EXECUTE FUNCTION public.enforce_write_budget();


--
-- Name: media_assets media_assets_record_storage_deletions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER media_assets_record_storage_deletions BEFORE DELETE ON public.media_assets FOR EACH ROW EXECUTE FUNCTION public.record_media_storage_deletions();


--
-- Name: opportunities opportunities_person_replied; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER opportunities_person_replied BEFORE UPDATE OF status ON public.opportunities FOR EACH ROW EXECUTE FUNCTION public.opportunities_person_replied();


--
-- Name: approvals product_events_approve; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_events_approve AFTER UPDATE OF status ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.product_events_approve();


--
-- Name: cmo_runs product_events_onboarded; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_events_onboarded AFTER UPDATE OF status ON public.cmo_runs FOR EACH ROW EXECUTE FUNCTION public.product_events_onboarded();


--
-- Name: content_items product_events_posted; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_events_posted AFTER UPDATE OF status ON public.content_items FOR EACH ROW EXECUTE FUNCTION public.product_events_posted();


--
-- Name: opportunities product_events_reply; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_events_reply AFTER UPDATE OF status ON public.opportunities FOR EACH ROW EXECUTE FUNCTION public.product_events_reply();


--
-- Name: schedule_slots product_events_slot; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_events_slot AFTER INSERT OR UPDATE OF status ON public.schedule_slots FOR EACH ROW EXECUTE FUNCTION public.product_events_slot();


--
-- Name: credit_ledger reject_credit_ledger_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_credit_ledger_change BEFORE DELETE OR UPDATE ON public.credit_ledger FOR EACH ROW EXECUTE FUNCTION public.reject_credit_ledger_change();


--
-- Name: content_items schedule_follow_content; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER schedule_follow_content AFTER UPDATE OF status ON public.content_items FOR EACH ROW EXECUTE FUNCTION public.schedule_follow_content();


--
-- Name: deliverables schedule_follow_deliverable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER schedule_follow_deliverable AFTER INSERT OR UPDATE OF status ON public.deliverables FOR EACH ROW EXECUTE FUNCTION public.schedule_follow_deliverable();


--
-- Name: schedule_slots schedule_slots_paywall; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER schedule_slots_paywall BEFORE INSERT OR UPDATE OF status ON public.schedule_slots FOR EACH ROW EXECUTE FUNCTION public.paywall_on_send();


--
-- Name: studio_steps studio_steps_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER studio_steps_sync AFTER INSERT OR DELETE OR UPDATE ON public.studio_steps FOR EACH ROW EXECUTE FUNCTION public.studio_steps_sync();


--
-- Name: tasks tasks_look_check_settle; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_look_check_settle AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tasks_look_check_settle();


--
-- Name: tasks tasks_record_storage_deletions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_record_storage_deletions BEFORE DELETE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.record_task_storage_deletions();


--
-- Name: tasks tasks_refund_media_captions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_refund_media_captions AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.refund_media_captions_from_task();


--
-- Name: tasks tasks_studio_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_studio_rules AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tasks_studio_rules();


--
-- Name: tasks tasks_sync_asset_transcript; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_sync_asset_transcript AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.sync_asset_transcript_from_task();


--
-- Name: tasks tasks_sync_generation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_sync_generation AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.sync_generation_from_task();


--
-- Name: tasks tasks_sync_page_capture; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tasks_sync_page_capture AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.sync_page_capture_from_task();


--
-- Name: work_orders work_orders_brief_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER work_orders_brief_rules AFTER UPDATE OF status ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.work_orders_brief_rules();


--
-- Name: approvals work_orders_follow_approval; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER work_orders_follow_approval AFTER UPDATE OF status ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.work_orders_follow_approval();


--
-- Name: cmo_runs work_orders_follow_run; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER work_orders_follow_run AFTER INSERT OR UPDATE OF status ON public.cmo_runs FOR EACH ROW EXECUTE FUNCTION public.work_orders_follow_run();


--
-- Name: work_orders work_orders_release_hold; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER work_orders_release_hold AFTER UPDATE OF status ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.studio_order_release_hold();


--
-- Name: account_metrics account_metrics_social_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_metrics
    ADD CONSTRAINT account_metrics_social_account_id_fkey FOREIGN KEY (social_account_id) REFERENCES public.social_accounts(id) ON DELETE SET NULL;


--
-- Name: account_metrics account_metrics_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_metrics
    ADD CONSTRAINT account_metrics_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: agent_messages agent_messages_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.agent_sessions(id) ON DELETE CASCADE;


--
-- Name: agent_messages agent_messages_turn_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_messages
    ADD CONSTRAINT agent_messages_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES public.agent_turns(id) ON DELETE CASCADE;


--
-- Name: agent_sessions agent_sessions_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_sessions
    ADD CONSTRAINT agent_sessions_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: agent_sessions agent_sessions_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_sessions
    ADD CONSTRAINT agent_sessions_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: agent_sessions agent_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_sessions
    ADD CONSTRAINT agent_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: agent_tool_calls agent_tool_calls_turn_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tool_calls
    ADD CONSTRAINT agent_tool_calls_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES public.agent_turns(id) ON DELETE CASCADE;


--
-- Name: agent_turn_ratings agent_turn_ratings_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turn_ratings
    ADD CONSTRAINT agent_turn_ratings_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.agent_sessions(id) ON DELETE CASCADE;


--
-- Name: agent_turn_ratings agent_turn_ratings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turn_ratings
    ADD CONSTRAINT agent_turn_ratings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: agent_turns agent_turns_checkpoint_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turns
    ADD CONSTRAINT agent_turns_checkpoint_id_fkey FOREIGN KEY (checkpoint_id) REFERENCES public.editor_revisions(id) ON DELETE SET NULL;


--
-- Name: agent_turns agent_turns_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_turns
    ADD CONSTRAINT agent_turns_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.agent_sessions(id) ON DELETE CASCADE;


--
-- Name: agent_usage agent_usage_turn_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_usage
    ADD CONSTRAINT agent_usage_turn_id_fkey FOREIGN KEY (turn_id) REFERENCES public.agent_turns(id) ON DELETE CASCADE;


--
-- Name: api_keys api_keys_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: approvals approvals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: artifacts artifacts_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifacts
    ADD CONSTRAINT artifacts_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: best_slots best_slots_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.best_slots
    ADD CONSTRAINT best_slots_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: brand_kits brand_kits_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_kits
    ADD CONSTRAINT brand_kits_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: caption_translations caption_translations_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.caption_translations
    ADD CONSTRAINT caption_translations_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: caption_translations caption_translations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.caption_translations
    ADD CONSTRAINT caption_translations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: card_budget card_budget_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_budget
    ADD CONSTRAINT card_budget_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: clips clips_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clips
    ADD CONSTRAINT clips_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: clips clips_parent_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clips
    ADD CONSTRAINT clips_parent_clip_id_fkey FOREIGN KEY (parent_clip_id) REFERENCES public.clips(id) ON DELETE SET NULL;


--
-- Name: cmo_corrections cmo_corrections_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_corrections
    ADD CONSTRAINT cmo_corrections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_draft_outcomes cmo_draft_outcomes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_outcomes
    ADD CONSTRAINT cmo_draft_outcomes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_draft_ratings cmo_draft_ratings_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_ratings
    ADD CONSTRAINT cmo_draft_ratings_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.content_items(id) ON DELETE CASCADE;


--
-- Name: cmo_draft_ratings cmo_draft_ratings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_draft_ratings
    ADD CONSTRAINT cmo_draft_ratings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_goals cmo_goals_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_goals
    ADD CONSTRAINT cmo_goals_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: cmo_goals cmo_goals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_goals
    ADD CONSTRAINT cmo_goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_insights cmo_insights_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_insights
    ADD CONSTRAINT cmo_insights_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: cmo_insights cmo_insights_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_insights
    ADD CONSTRAINT cmo_insights_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_lessons cmo_lessons_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_lessons
    ADD CONSTRAINT cmo_lessons_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: cmo_lessons cmo_lessons_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_lessons
    ADD CONSTRAINT cmo_lessons_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_memories cmo_memories_source_outcome_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_memories
    ADD CONSTRAINT cmo_memories_source_outcome_fkey FOREIGN KEY (source_outcome) REFERENCES public.cmo_draft_outcomes(id) ON DELETE SET NULL;


--
-- Name: cmo_memories cmo_memories_source_run_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_memories
    ADD CONSTRAINT cmo_memories_source_run_fkey FOREIGN KEY (source_run) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: cmo_memories cmo_memories_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_memories
    ADD CONSTRAINT cmo_memories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_runs cmo_runs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_runs
    ADD CONSTRAINT cmo_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: cmo_voice_events cmo_voice_events_correction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_voice_events
    ADD CONSTRAINT cmo_voice_events_correction_id_fkey FOREIGN KEY (correction_id) REFERENCES public.cmo_corrections(id) ON DELETE CASCADE;


--
-- Name: cmo_voice_events cmo_voice_events_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_voice_events
    ADD CONSTRAINT cmo_voice_events_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.marketing_documents(id) ON DELETE CASCADE;


--
-- Name: cmo_voice_events cmo_voice_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cmo_voice_events
    ADD CONSTRAINT cmo_voice_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: competitors competitors_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.competitors
    ADD CONSTRAINT competitors_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: content_items content_items_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_items
    ADD CONSTRAINT content_items_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: content_items content_items_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_items
    ADD CONSTRAINT content_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: content_items content_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_items
    ADD CONSTRAINT content_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: credit_ledger credit_ledger_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: credit_orders credit_orders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_orders
    ADD CONSTRAINT credit_orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: creem_customers creem_customers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_customers
    ADD CONSTRAINT creem_customers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: creem_subscriptions creem_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_subscriptions
    ADD CONSTRAINT creem_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: creem_transactions creem_transactions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_transactions
    ADD CONSTRAINT creem_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: creem_webhook_receipts creem_webhook_receipts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creem_webhook_receipts
    ADD CONSTRAINT creem_webhook_receipts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: deliverables deliverables_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliverables
    ADD CONSTRAINT deliverables_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.work_orders(id) ON DELETE CASCADE;


--
-- Name: deliverables deliverables_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliverables
    ADD CONSTRAINT deliverables_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.deliverables(id) ON DELETE CASCADE;


--
-- Name: deliverables deliverables_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliverables
    ADD CONSTRAINT deliverables_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.content_items(id) ON DELETE CASCADE;


--
-- Name: deliverables deliverables_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliverables
    ADD CONSTRAINT deliverables_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: editor_feedback editor_feedback_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_feedback
    ADD CONSTRAINT editor_feedback_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE SET NULL;


--
-- Name: editor_feedback editor_feedback_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_feedback
    ADD CONSTRAINT editor_feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: editor_projects editor_projects_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_projects
    ADD CONSTRAINT editor_projects_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: editor_revisions editor_revisions_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_revisions
    ADD CONSTRAINT editor_revisions_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: editor_skills editor_skills_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_skills
    ADD CONSTRAINT editor_skills_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: editor_transcripts editor_transcripts_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.editor_transcripts
    ADD CONSTRAINT editor_transcripts_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: email_log email_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_log
    ADD CONSTRAINT email_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: generations generations_after_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_after_id_fkey FOREIGN KEY (after_id) REFERENCES public.generations(id) ON DELETE SET NULL;


--
-- Name: generations generations_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE SET NULL;


--
-- Name: generations generations_end_after_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_end_after_id_fkey FOREIGN KEY (end_after_id) REFERENCES public.generations(id) ON DELETE SET NULL;


--
-- Name: generations generations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: generations generations_media_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_media_asset_id_fkey FOREIGN KEY (media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: generations generations_model_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_model_fkey FOREIGN KEY (model) REFERENCES public.ai_models(id);


--
-- Name: generations generations_start_after_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_start_after_id_fkey FOREIGN KEY (start_after_id) REFERENCES public.generations(id) ON DELETE SET NULL;


--
-- Name: generations generations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.generations
    ADD CONSTRAINT generations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: jobs jobs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: library_entries library_entries_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.library_entries
    ADD CONSTRAINT library_entries_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.opportunities(id) ON DELETE CASCADE;


--
-- Name: library_entries library_entries_theme_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.library_entries
    ADD CONSTRAINT library_entries_theme_id_fkey FOREIGN KEY (theme_id) REFERENCES public.library_themes(id) ON DELETE SET NULL;


--
-- Name: library_entries library_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.library_entries
    ADD CONSTRAINT library_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: library_themes library_themes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.library_themes
    ADD CONSTRAINT library_themes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: look_checks look_checks_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.look_checks
    ADD CONSTRAINT look_checks_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.work_orders(id) ON DELETE SET NULL;


--
-- Name: look_checks look_checks_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.look_checks
    ADD CONSTRAINT look_checks_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE SET NULL;


--
-- Name: look_checks look_checks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.look_checks
    ADD CONSTRAINT look_checks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: marketing_documents marketing_documents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.marketing_documents
    ADD CONSTRAINT marketing_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: mcp_confirms mcp_confirms_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_confirms
    ADD CONSTRAINT mcp_confirms_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: mcp_grants mcp_grants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_grants
    ADD CONSTRAINT mcp_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: media_assets media_assets_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: media_assets media_assets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: media_transcripts media_transcripts_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_transcripts
    ADD CONSTRAINT media_transcripts_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.media_assets(id) ON DELETE CASCADE;


--
-- Name: media_transcripts media_transcripts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_transcripts
    ADD CONSTRAINT media_transcripts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: notify_settings notify_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notify_settings
    ADD CONSTRAINT notify_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: operation_log operation_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_log
    ADD CONSTRAINT operation_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: opportunities opportunities_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opportunities
    ADD CONSTRAINT opportunities_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: opportunities opportunities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opportunities
    ADD CONSTRAINT opportunities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: page_captures page_captures_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_captures
    ADD CONSTRAINT page_captures_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE SET NULL;


--
-- Name: page_captures page_captures_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_captures
    ADD CONSTRAINT page_captures_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: post_metrics post_metrics_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_metrics
    ADD CONSTRAINT post_metrics_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.content_items(id) ON DELETE CASCADE;


--
-- Name: post_metrics post_metrics_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_metrics
    ADD CONSTRAINT post_metrics_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: post_variants post_variants_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_variants
    ADD CONSTRAINT post_variants_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.content_items(id) ON DELETE CASCADE;


--
-- Name: post_variants post_variants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_variants
    ADD CONSTRAINT post_variants_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: product_events product_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_events
    ADD CONSTRAINT product_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: projects projects_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: projects projects_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: provider_usage provider_usage_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_usage
    ADD CONSTRAINT provider_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: sales_settings sales_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_settings
    ADD CONSTRAINT sales_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: scene_codes scene_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scene_codes
    ADD CONSTRAINT scene_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: schedule_slots schedule_slots_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.social_accounts(id) ON DELETE SET NULL;


--
-- Name: schedule_slots schedule_slots_approval_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES public.approvals(id) ON DELETE SET NULL;


--
-- Name: schedule_slots schedule_slots_deliverable_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_deliverable_id_fkey FOREIGN KEY (deliverable_id) REFERENCES public.deliverables(id) ON DELETE CASCADE;


--
-- Name: schedule_slots schedule_slots_media_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_media_task_id_fkey FOREIGN KEY (media_task_id) REFERENCES public.tasks(id) ON DELETE SET NULL;


--
-- Name: schedule_slots schedule_slots_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schedule_slots
    ADD CONSTRAINT schedule_slots_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: short_batches short_batches_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_batches
    ADD CONSTRAINT short_batches_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.work_orders(id) ON DELETE SET NULL;


--
-- Name: short_batches short_batches_parent_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_batches
    ADD CONSTRAINT short_batches_parent_clip_id_fkey FOREIGN KEY (parent_clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: short_batches short_batches_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_batches
    ADD CONSTRAINT short_batches_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: shorts shorts_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shorts
    ADD CONSTRAINT shorts_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.short_batches(id) ON DELETE CASCADE;


--
-- Name: shorts shorts_parent_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shorts
    ADD CONSTRAINT shorts_parent_clip_id_fkey FOREIGN KEY (parent_clip_id) REFERENCES public.clips(id) ON DELETE SET NULL;


--
-- Name: shorts shorts_short_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shorts
    ADD CONSTRAINT shorts_short_clip_id_fkey FOREIGN KEY (short_clip_id) REFERENCES public.clips(id) ON DELETE SET NULL;


--
-- Name: shorts shorts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shorts
    ADD CONSTRAINT shorts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: social_accounts social_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: studio_steps studio_steps_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.studio_steps
    ADD CONSTRAINT studio_steps_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: studio_steps studio_steps_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.studio_steps
    ADD CONSTRAINT studio_steps_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.work_orders(id) ON DELETE SET NULL;


--
-- Name: studio_steps studio_steps_redo_of_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.studio_steps
    ADD CONSTRAINT studio_steps_redo_of_fkey FOREIGN KEY (redo_of) REFERENCES public.studio_steps(id) ON DELETE SET NULL;


--
-- Name: studio_steps studio_steps_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.studio_steps
    ADD CONSTRAINT studio_steps_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: tasks tasks_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.media_assets(id) ON DELETE CASCADE;


--
-- Name: tasks tasks_clip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_clip_id_fkey FOREIGN KEY (clip_id) REFERENCES public.clips(id) ON DELETE CASCADE;


--
-- Name: tasks tasks_editor_revision_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_editor_revision_id_fkey FOREIGN KEY (editor_revision_id) REFERENCES public.editor_revisions(id);


--
-- Name: tasks tasks_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: tasks tasks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: upload_reservations upload_reservations_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_reservations
    ADD CONSTRAINT upload_reservations_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: upload_reservations upload_reservations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_reservations
    ADD CONSTRAINT upload_reservations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: work_order_events work_order_events_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_order_events
    ADD CONSTRAINT work_order_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.work_orders(id) ON DELETE CASCADE;


--
-- Name: work_order_events work_order_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_order_events
    ADD CONSTRAINT work_order_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: work_order_usage work_order_usage_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_order_usage
    ADD CONSTRAINT work_order_usage_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.work_orders(id) ON DELETE CASCADE;


--
-- Name: work_order_usage work_order_usage_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_order_usage
    ADD CONSTRAINT work_order_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: work_orders work_orders_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_orders
    ADD CONSTRAINT work_orders_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.content_items(id) ON DELETE SET NULL;


--
-- Name: work_orders work_orders_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_orders
    ADD CONSTRAINT work_orders_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.work_orders(id) ON DELETE CASCADE;


--
-- Name: work_orders work_orders_root_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_orders
    ADD CONSTRAINT work_orders_root_id_fkey FOREIGN KEY (root_id) REFERENCES public.work_orders(id) ON DELETE CASCADE;


--
-- Name: work_orders work_orders_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_orders
    ADD CONSTRAINT work_orders_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.cmo_runs(id) ON DELETE SET NULL;


--
-- Name: work_orders work_orders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_orders
    ADD CONSTRAINT work_orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: worker_draft_initializations worker_draft_initializations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.worker_draft_initializations
    ADD CONSTRAINT worker_draft_initializations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: worker_operations worker_operations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.worker_operations
    ADD CONSTRAINT worker_operations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: write_budget_ledger write_budget_ledger_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.write_budget_ledger
    ADD CONSTRAINT write_budget_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: zernio_profiles zernio_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zernio_profiles
    ADD CONSTRAINT zernio_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: account_deletions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;

--
-- Name: account_metrics; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_metrics ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_model_prices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_model_prices ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_tool_calls; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_tool_calls ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_turn_ratings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_turn_ratings ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_turns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_turns ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_models; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_models ENABLE ROW LEVEL SECURITY;

--
-- Name: api_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: app_owners; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.app_owners ENABLE ROW LEVEL SECURITY;

--
-- Name: approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: artifacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.artifacts ENABLE ROW LEVEL SECURITY;

--
-- Name: best_slots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.best_slots ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_catalog; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_catalog ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_catalog billing_catalog_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY billing_catalog_read ON public.billing_catalog FOR SELECT TO authenticated, anon USING (on_sale);


--
-- Name: brand_kits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_kits ENABLE ROW LEVEL SECURITY;

--
-- Name: caption_translations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.caption_translations ENABLE ROW LEVEL SECURITY;

--
-- Name: card_budget; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.card_budget ENABLE ROW LEVEL SECURITY;

--
-- Name: clips; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.clips ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_corrections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_corrections ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_draft_outcomes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_draft_outcomes ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_draft_ratings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_draft_ratings ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_goals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_goals ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_insights; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_insights ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_lessons; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_lessons ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_memories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_memories ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_voice_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cmo_voice_events ENABLE ROW LEVEL SECURITY;

--
-- Name: competitors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.competitors ENABLE ROW LEVEL SECURITY;

--
-- Name: content_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_items ENABLE ROW LEVEL SECURITY;

--
-- Name: credit_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credit_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: credit_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credit_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: credit_orders credit_orders_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY credit_orders_own ON public.credit_orders FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: creem_customers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creem_customers ENABLE ROW LEVEL SECURITY;

--
-- Name: creem_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creem_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: creem_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creem_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: creem_webhook_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creem_webhook_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: deliverables; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.deliverables ENABLE ROW LEVEL SECURITY;

--
-- Name: editor_feedback; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editor_feedback ENABLE ROW LEVEL SECURITY;

--
-- Name: editor_projects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editor_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: editor_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editor_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: editor_skills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editor_skills ENABLE ROW LEVEL SECURITY;

--
-- Name: editor_transcripts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.editor_transcripts ENABLE ROW LEVEL SECURITY;

--
-- Name: email_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_log ENABLE ROW LEVEL SECURITY;

--
-- Name: generations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.generations ENABLE ROW LEVEL SECURITY;

--
-- Name: jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: legacy_photo_posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.legacy_photo_posts ENABLE ROW LEVEL SECURITY;

--
-- Name: library_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.library_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: library_themes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.library_themes ENABLE ROW LEVEL SECURITY;

--
-- Name: look_checks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.look_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: marketing_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.marketing_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: mcp_confirms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.mcp_confirms ENABLE ROW LEVEL SECURITY;

--
-- Name: mcp_grants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.mcp_grants ENABLE ROW LEVEL SECURITY;

--
-- Name: mcp_grants mcp_grants_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY mcp_grants_select_own ON public.mcp_grants FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: media_assets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: media_transcripts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_transcripts ENABLE ROW LEVEL SECURITY;

--
-- Name: notify_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notify_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: operation_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.operation_log ENABLE ROW LEVEL SECURITY;

--
-- Name: opportunities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.opportunities ENABLE ROW LEVEL SECURITY;

--
-- Name: orphan_scan_cursors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.orphan_scan_cursors ENABLE ROW LEVEL SECURITY;

--
-- Name: page_captures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.page_captures ENABLE ROW LEVEL SECURITY;

--
-- Name: post_metrics; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.post_metrics ENABLE ROW LEVEL SECURITY;

--
-- Name: post_variants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.post_variants ENABLE ROW LEVEL SECURITY;

--
-- Name: product_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: projects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_prices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_prices ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_spend_cap; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_spend_cap ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: rate_limits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: cmo_goals read own CMO goals; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own CMO goals" ON public.cmo_goals FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: cmo_lessons read own CMO lessons; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own CMO lessons" ON public.cmo_lessons FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: account_metrics read own account metrics; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own account metrics" ON public.account_metrics FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: approvals read own approvals; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own approvals" ON public.approvals FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: best_slots read own best slots; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own best slots" ON public.best_slots FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: card_budget read own card budget; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own card budget" ON public.card_budget FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: competitors read own competitors; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own competitors" ON public.competitors FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: cmo_corrections read own corrections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own corrections" ON public.cmo_corrections FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: deliverables read own deliverables; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own deliverables" ON public.deliverables FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: cmo_draft_outcomes read own draft outcomes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own draft outcomes" ON public.cmo_draft_outcomes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: cmo_draft_ratings read own draft ratings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own draft ratings" ON public.cmo_draft_ratings FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: email_log read own email log; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own email log" ON public.email_log FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: library_entries read own library entries; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own library entries" ON public.library_entries FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: library_themes read own library themes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own library themes" ON public.library_themes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: look_checks read own look checks; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own look checks" ON public.look_checks FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: media_transcripts read own media transcripts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own media transcripts" ON public.media_transcripts FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: notify_settings read own notify settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own notify settings" ON public.notify_settings FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: work_order_events read own order events; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own order events" ON public.work_order_events FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: work_order_usage read own order usage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own order usage" ON public.work_order_usage FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: page_captures read own page captures; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own page captures" ON public.page_captures FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: post_variants read own post variants; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own post variants" ON public.post_variants FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: push_subscriptions read own push subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own push subscriptions" ON public.push_subscriptions FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: sales_settings read own sales settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own sales settings" ON public.sales_settings FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: schedule_slots read own schedule slots; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own schedule slots" ON public.schedule_slots FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: short_batches read own short batches; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own short batches" ON public.short_batches FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: shorts read own shorts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own shorts" ON public.shorts FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: social_accounts read own social accounts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own social accounts" ON public.social_accounts FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: studio_steps read own studio steps; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own studio steps" ON public.studio_steps FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: agent_turn_ratings read own turn ratings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own turn ratings" ON public.agent_turn_ratings FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: cmo_voice_events read own voice events; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own voice events" ON public.cmo_voice_events FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: work_orders read own work orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own work orders" ON public.work_orders FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: zernio_profiles read own zernio profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own zernio profile" ON public.zernio_profiles FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: subreddit_rules read subreddit rules; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read subreddit rules" ON public.subreddit_rules FOR SELECT TO authenticated USING (true);


--
-- Name: sales_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sales_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: scene_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.scene_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: schedule_slots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.schedule_slots ENABLE ROW LEVEL SECURITY;

--
-- Name: short_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: shorts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shorts ENABLE ROW LEVEL SECURITY;

--
-- Name: signup_outcomes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.signup_outcomes ENABLE ROW LEVEL SECURITY;

--
-- Name: social_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.social_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: storage_deletions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.storage_deletions ENABLE ROW LEVEL SECURITY;

--
-- Name: studio_steps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.studio_steps ENABLE ROW LEVEL SECURITY;

--
-- Name: subreddit_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subreddit_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: upload_reservations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.upload_reservations ENABLE ROW LEVEL SECURITY;

--
-- Name: work_order_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.work_order_events ENABLE ROW LEVEL SECURITY;

--
-- Name: work_order_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.work_order_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: work_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: worker_draft_initializations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.worker_draft_initializations ENABLE ROW LEVEL SECURITY;

--
-- Name: worker_operations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.worker_operations ENABLE ROW LEVEL SECURITY;

--
-- Name: write_budget_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.write_budget_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: x_news_stories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.x_news_stories ENABLE ROW LEVEL SECURITY;

--
-- Name: zernio_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.zernio_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: zernio_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.zernio_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: media_assets đọc B-roll của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc B-roll của chính mình" ON public.media_assets FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (NOT (EXISTS ( SELECT 1
   FROM public.jobs j
  WHERE ((j.id = media_assets.job_id) AND (j.purging_at IS NOT NULL)))))));


--
-- Name: artifacts đọc artifact thuộc job của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc artifact thuộc job của mình" ON public.artifacts FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.jobs j
  WHERE ((j.id = artifacts.job_id) AND (j.user_id = ( SELECT auth.uid() AS uid))))));


--
-- Name: brand_kits đọc brand kit của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc brand kit của mình" ON public.brand_kits FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: ai_models đọc catalog; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc catalog" ON public.ai_models FOR SELECT TO authenticated USING (true);


--
-- Name: clips đọc clip thuộc job của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc clip thuộc job của mình" ON public.clips FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.jobs j
  WHERE ((j.id = clips.job_id) AND (j.user_id = ( SELECT auth.uid() AS uid)) AND (j.purging_at IS NULL)))));


--
-- Name: scene_codes đọc code cảnh của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc code cảnh của mình" ON public.scene_codes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: opportunities đọc cơ hội của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc cơ hội của mình" ON public.opportunities FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: marketing_documents đọc document marketing của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc document marketing của mình" ON public.marketing_documents FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: editor_projects đọc editor project thuộc clip của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc editor project thuộc clip của mình" ON public.editor_projects FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.clips c
     JOIN public.jobs j ON ((j.id = c.job_id)))
  WHERE ((c.id = editor_projects.clip_id) AND (j.user_id = ( SELECT auth.uid() AS uid)) AND (j.purging_at IS NULL)))));


--
-- Name: editor_revisions đọc editor revision thuộc clip của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc editor revision thuộc clip của mình" ON public.editor_revisions FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.clips c
     JOIN public.jobs j ON ((j.id = c.job_id)))
  WHERE ((c.id = editor_revisions.clip_id) AND (j.user_id = ( SELECT auth.uid() AS uid)) AND (j.purging_at IS NULL)))));


--
-- Name: generations đọc generation của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc generation của chính mình" ON public.generations FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (NOT (EXISTS ( SELECT 1
   FROM public.jobs j
  WHERE ((j.id = generations.job_id) AND (j.purging_at IS NOT NULL)))))));


--
-- Name: profiles đọc hồ sơ của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc hồ sơ của chính mình" ON public.profiles FOR SELECT USING ((( SELECT auth.uid() AS uid) = id));


--
-- Name: cmo_insights đọc insight của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc insight của mình" ON public.cmo_insights FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: jobs đọc job của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc job của chính mình" ON public.jobs FOR SELECT USING (((( SELECT auth.uid() AS uid) = user_id) AND (purging_at IS NULL)));


--
-- Name: api_keys đọc khoá của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc khoá của mình" ON public.api_keys FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: cmo_runs đọc lượt CMO của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc lượt CMO của mình" ON public.cmo_runs FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: agent_turns đọc lượt assistant của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc lượt assistant của mình" ON public.agent_turns FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.agent_sessions s
  WHERE ((s.id = agent_turns.session_id) AND (s.user_id = ( SELECT auth.uid() AS uid))))));


--
-- Name: caption_translations đọc lượt dịch của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc lượt dịch của chính mình" ON public.caption_translations FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: content_items đọc lịch và bài của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc lịch và bài của mình" ON public.content_items FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: operation_log đọc nhật ký của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc nhật ký của mình" ON public.operation_log FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: agent_sessions đọc phiên assistant của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc phiên assistant của mình" ON public.agent_sessions FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: editor_feedback đọc phản hồi của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc phản hồi của mình" ON public.editor_feedback FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: projects đọc project của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc project của mình" ON public.projects FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: editor_skills đọc skill của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc skill của mình" ON public.editor_skills FOR SELECT USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: post_metrics đọc số liệu của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc số liệu của mình" ON public.post_metrics FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: credit_ledger đọc sổ cái của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc sổ cái của chính mình" ON public.credit_ledger FOR SELECT USING ((( SELECT auth.uid() AS uid) = user_id));


--
-- Name: tasks đọc task của chính mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc task của chính mình" ON public.tasks FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (NOT (EXISTS ( SELECT 1
   FROM public.jobs j
  WHERE ((j.id = tasks.job_id) AND (j.purging_at IS NOT NULL))))) AND (NOT (EXISTS ( SELECT 1
   FROM (public.clips c
     JOIN public.jobs j ON ((j.id = c.job_id)))
  WHERE ((c.id = tasks.clip_id) AND (j.purging_at IS NOT NULL)))))));


--
-- Name: agent_messages đọc tin nhắn assistant của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc tin nhắn assistant của mình" ON public.agent_messages FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.agent_sessions s
  WHERE ((s.id = agent_messages.session_id) AND (s.user_id = ( SELECT auth.uid() AS uid))))));


--
-- Name: agent_tool_calls đọc tool call assistant của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc tool call assistant của mình" ON public.agent_tool_calls FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.agent_turns t
     JOIN public.agent_sessions s ON ((s.id = t.session_id)))
  WHERE ((t.id = agent_tool_calls.turn_id) AND (s.user_id = ( SELECT auth.uid() AS uid))))));


--
-- Name: editor_transcripts đọc transcript editor thuộc clip của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc transcript editor thuộc clip của mình" ON public.editor_transcripts FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.clips c
     JOIN public.jobs j ON ((j.id = c.job_id)))
  WHERE ((c.id = editor_transcripts.clip_id) AND (j.user_id = ( SELECT auth.uid() AS uid)) AND (j.purging_at IS NULL)))));


--
-- Name: cmo_memories đọc trí nhớ CMO của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc trí nhớ CMO của mình" ON public.cmo_memories FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: agent_usage đọc usage assistant của mình; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "đọc usage assistant của mình" ON public.agent_usage FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.agent_turns t
     JOIN public.agent_sessions s ON ((s.id = t.session_id)))
  WHERE ((t.id = agent_usage.turn_id) AND (s.user_id = ( SELECT auth.uid() AS uid))))));


--
-- PostgreSQL database dump complete
--


