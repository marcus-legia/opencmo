-- Every `public` function a signed-in user (or any OAuth client holding their token) can call
-- through PostgREST, as one fixed list (security plan fix 9).
--
-- A new function is on this surface by default (Postgres grants EXECUTE to PUBLIC). This test
-- fails until it is either listed here — a conscious decision that users may call it directly,
-- with its own ownership checks and limits — or revoked from `authenticated`.
-- Trigger functions are never listed: 320_advisor_guard requires them revoked (20270127010000).
-- `create_generation` skips the route's moderation when called directly; the worker checks the prompt again (`check_prompt`).
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(2);

create temp table allowed (signature text primary key) on commit drop;
insert into allowed values
  ('account_delete(text)'),  -- wave 4 A2: typed email, then the existing purge
  ('account_retention()'),
  ('account_summary()'),
  ('agent_3d_hold_credits()'),
  ('account_connect_check()'),  -- pay as you go: asked before Connect opens
  ('agent_auto_extend(uuid)'),
  ('agent_auto_hold_cap()'),
  ('agent_begin_turn(uuid,text,jsonb)'),
  ('agent_complete_tool(uuid,text,text,jsonb)'),
  ('agent_credits(bigint)'),
  ('agent_extend_credits()'),
  ('agent_extend_hold(uuid)'),
  ('agent_hold_credits()'),
  ('agent_mark_undone(uuid)'),
  ('agent_new_session(uuid,text)'),
  ('agent_open_cmo_session(text,boolean)'),
  ('agent_open_session(uuid,text)'),
  ('agent_pause_turn(uuid,text)'),
  ('agent_raise_hold_3d(uuid)'),
  ('agent_resume_turn(uuid,text,text[])'),
  ('agent_set_checkpoint(uuid,uuid)'),
  ('agent_stop(uuid)'),
  ('ai_check_spec(ai_models,jsonb)'),
  ('ai_price(ai_models,jsonb)'),
  ('approval_decide(uuid,text,jsonb)'),
  ('approval_show_now(text,uuid)'),
  ('auto_transcript_daily_seconds()'),
  ('brand_logo_allows(text)'),
  ('cancel_export(uuid)'),
  ('cancel_generation(uuid)'),
  ('cancel_job(uuid)'),
  ('captions_credits(numeric)'),
  ('captions_max_seconds()'),
  ('capture_create(text)'),
  ('capture_daily_limit()'),
  ('charge_caption_translation(uuid,numeric)'),
  ('text_has_link(text)'),
  ('topup_check()'),
  ('check_transcript_body(text)'),
  ('checkpoint_editor_project(uuid,text,text,integer)'),
  ('cmo_add_item(text,text,date,text,jsonb)'),
  ('cmo_as_written()'),
  ('cmo_chat_save_document(text,jsonb)'),
  ('cmo_accept_corrections(uuid,uuid[],text[])'),
  ('cmo_decide_correction(uuid,text,text)'),
  ('cmo_decide_goal(uuid,text,text,integer)'),
  ('cmo_decide_opportunity(uuid,text,text,text)'),
  ('cmo_decide_post(uuid,text,text,text)'),
  ('cmo_edit_correction(uuid,text,boolean)'),
  ('cmo_funnel_report(integer)'),  -- 20270126010000: refuses anyone not in app_owners, like provider_spend_report
  ('profile_set_first_touch(jsonb)'),  -- 20270204020000: the caller's own profile, once, within a day of sign-up
  ('ops_failures_report(integer)'),  -- 20270128010000 (round 3, C): refuses anyone not in app_owners, like cmo_funnel_report
  ('ops_is_owner()'),  -- 20270128010000 (round 3, C): whether the caller is an owner, nothing about anyone else
  ('cmo_post_myself(uuid,text,text)'),
  ('cmo_script_edit_beat(uuid,integer,text,text,timestamp with time zone)'),
  -- CMO review 3, B0: a founder asks about themselves only (another account is not found).
  ('cmo_require_paid(uuid)'),
  -- CMO review 3, 3.2: steps on the founder's own onboarding run, and the three optional answers.
  ('cmo_onboard_step(uuid,jsonb)'),
  ('cmo_onboarding_answers(jsonb)'),
  ('billing_switch_target(text)'),  -- wave 2 A7: own subscription only, read-only; the route calls Creem
  ('my_email_log(integer)'),  -- wave 2 A4: the founder's own email log, read-only
  ('my_autopilot_due()'),  -- review of #238: the founder's autopilot posts due soon, for the service worker
  -- wave 2 A2: the founder's own fair-use bar, read-only
  ('post_video_start(uuid,uuid)'),
  ('post_video_wanted(uuid)'),
  ('cmo_job_daily_limit(text)'),
  ('cmo_job_price(text)'),
  ('cmo_mark_posted(uuid,text)'),
  ('cmo_pause()'),
  ('cmo_rate_drafts(jsonb)'),
  ('cmo_read_hit(text)'),
  ('cmo_read_limit(text)'),
  ('cmo_remember(text,text,text)'),
  ('cmo_remove_item(uuid)'),
  ('cmo_resume()'),
  ('cmo_set_week_goal(date,text,text,integer)'),
  ('cmo_update_item(uuid,text,date)'),
  ('cmo_voice_undo(uuid)'),
  ('complete_caption_translation(uuid,text)'),
  ('create_api_key(text)'),
  ('create_blank_edit(text,text)'),
  ('create_slideshow(text,text,uuid)'),
  ('create_generation(uuid,uuid,text,jsonb,text,uuid,uuid)'),
  ('credit_order_close(uuid)'),
  ('credit_order_open(text,integer,text,uuid,uuid,text)'),
  ('create_upload_edit(text,text,boolean)'),
  ('cut_shorts_order(uuid)'),
  ('credit_balance(uuid)'),
  ('delete_brand_kit(uuid)'),
  ('delete_editor_skill(text)'),
  ('delete_job(uuid)'),
  ('delete_media_asset(uuid)'),
  ('document_hash(editor_projects)'),
  ('editor_document_hash(jsonb)'),
  ('editor_document_shape_ok(jsonb)'),
  ('email_unsubscribe(uuid,text)'),
  ('enqueue_cmo_run(text,jsonb)'),
  ('finish_cmo_run(uuid,boolean,text)'),
  ('generation_active_limit()'),
  ('get_or_create_editor_project(uuid,jsonb,jsonb)'),
  ('is_paid(uuid)'),
  ('job_hold_credits()'),
  ('list_projects(timestamp with time zone,uuid,text,integer)'),
  ('mark_finished(uuid,text)'),
  ('mcp_admit(integer)'),
  ('mcp_confirm_use(uuid)'),
  ('mcp_grant_record(text)'),
  ('mcp_grant_revoke(text)'),
  ('ingredient_add(text,text)'),  -- the Library (2026-12-23): the founder's own idea
  ('ingredient_set(uuid,text)'),  -- the Library: Pin and Remove
  ('my_library(text)'),  -- wave 3 A2
  ('competitor_add(text,text,text,text,text,text)'),  -- wave 3 A6
  ('competitor_remove(uuid)'),  -- wave 3 A6
  ('my_funnel(integer)'),  -- wave 3 A5
  ('my_credit_history(integer)'),  -- pay as you go: where the founder's own credits went, read-only
  ('price_list()'),  -- pay as you go: the public price list
  ('my_payments()'),  -- Billing: the founder's own payments and automatic top-up, read-only
  ('my_credits()'),  -- pay as you go: the founder's own balance and what it covers, read-only
  ('my_trial_end()'),  -- hard paywall (20270211010000): the founder's own trial end, read-only
  ('setup_finish()'),  -- hard paywall: records the end of the founder's own setup tour
  ('trial_credits()'),  -- hard paywall: a constant (60), no data
  ('my_published_items(timestamp with time zone)'),
  ('normalize_capture_url(text)'),
  ('notify_settings_save(boolean,boolean)'),
  ('opportunity_mark_replied(uuid,text)'),  -- wave 3 A3
  ('opportunity_mark_sent(uuid,text)'),  -- wave 3 review: I sent it on a DM or email
  ('opportunity_reply_url(uuid,text)'),
  ('opportunity_set_status(uuid,text)'),  -- wave 3 A3
  ('purge_in_progress()'),
  ('push_subscribe(text,text,text,text)'),
  ('push_unsubscribe(text)'),
  ('put_editor_transcript(uuid,text)'),
  ('profile_timezone_detect(text)'),  -- cmo-review B1.7: own row only, writes only a zone the founder never chose
  ('provider_spend_allowed()'),
  ('provider_spend_report(integer)'),
  ('provider_usage_record_mine(text,integer,text)'),
  ('rate_agent_turn(uuid,integer,text,text)'),
  ('rate_limit_hit(text,integer,integer)'),
  ('register_media_asset(uuid,text,text,uuid)'),
  ('rename_blank_edit(uuid,text)'),
  ('repurpose_post(uuid,text)'),
  ('post_photos_save(uuid,text[],text[])'),
  ('post_set_quote_card(uuid,uuid,text,text)'),
  ('sales_settings_save(text[],jsonb,text[],text)'),  -- wave 3 A5: cadence
  ('rename_project(uuid,text)'),
  ('sales_mention_count()'),
  ('request_document_export(uuid,uuid,uuid,integer)'),
  ('request_media_captions(uuid,uuid,numeric,numeric,uuid)'),
  ('request_media_transcript(uuid)'),
  ('reserve_upload(text,text,bigint,text,uuid)'),
  ('reset_editor_project(uuid,integer)'),
  ('retry_job(uuid)'),
  ('revoke_api_key(uuid)'),
  ('save_autopilot(text[],smallint)'),
  ('composer_schedule(text,text,jsonb,timestamp with time zone,uuid)'),  -- 2026-12-20: schedule what the founder wrote in the Composer; 2026-12-21: and the draft it replaces
  ('set_agent_flags(text,boolean,boolean)'),
  ('outreach_settings_set(boolean,integer,text,jsonb)'),  -- 2026-12-24: the Radar tab's switch, emails a day, place and places
  ('outreach_sources()'),  -- 2026-12-24: the ways the radar can search (cold outreach spec 08)
  ('geo_places_search(text,integer)'),  -- 2026-12-24: the place picker on the Radar tab
  ('outreach_zones_save(jsonb)'),
  ('outreach_person_decide(uuid,text,text)'),  -- 2026-12-22: skip, not a fit or back (cold outreach spec 03)
  ('outreach_person_use_email(uuid,text)'),  -- 2026-12-22: write to a backup address the radar found
  ('outreach_drafts_request()'),  -- 2026-12-22: the Drafts tab asks for first emails (cold outreach spec 04)
  ('outreach_draft_edit(uuid,text,text)'),  -- 2026-12-22: the founder edits a first email
  ('outreach_draft_redo(uuid)'),  -- 2026-12-22: write a first email again
  ('outreach_mailbox_remove(text)'),  -- 2026-12-22: the founder disconnects their Gmail (cold outreach spec 05)
  ('outreach_signature_set(text)'),  -- 2026-12-22: the signature under every email
  ('outreach_block_set(text,boolean)'),  -- 2026-12-22: the founder's own block list
  ('outreach_send_begin(uuid,text,text)'),  -- 2026-12-22: Send: every rule checked before Zernio is called
  ('outreach_send_today()'),  -- 2026-12-22: the founder's sent-today and cap  -- 2026-12-22: the founder edits their outreach zones  -- 2026-12-17: pause one channel's agent, or let it write its own posts
  ('outreach_sending_resume()'),  -- 2026-12-26: start cold emails again before a stop is over
  ('outreach_reply_begin(uuid,text,text,uuid)'),  -- 2026-12-24: send a follow-up or an answer in the thread (cold outreach spec 06)
  ('outreach_person_close(uuid)'),  -- 2026-12-24: Done, or Stop following up
  ('outreach_send_settle(uuid,boolean)'),  -- 2026-12-25: the founder says if an unconfirmed email is in their Sent folder
  ('outreach_open()'),  -- 2026-12-25: whether row security shows a founder the people found (a plan is needed)
  ('outreach_address_set(text)'),  -- 2026-12-25: the postal address under every cold email
  ('outreach_reply_alerts_set(boolean)'),  -- 2026-12-25: an email when someone writes back, on or off
  ('outreach_person_later(uuid,date)'),  -- 2026-12-25: Not now, with the day they come back
  ('outreach_person_won(uuid,bigint,text)'),  -- 2026-12-26: Won, with what the customer is worth
  -- 2026-12-27: competitors' customers, agencies behind the founder's list, notes on a person. Their own rows only.
  ('competitor_ideas()'),
  ('competitor_idea_hide(text)'),
  ('competitor_customer_hide(uuid)'),
  ('outreach_note_add(uuid,text,text)'),
  ('outreach_note_remove(uuid)'),
  ('outreach_reply_draft_redo(uuid)'),  -- 2026-12-26: draft the answer to a reply again
  ('outreach_person_reopen(uuid)'),  -- 2026-12-25: undo Won, Done or Not now
  ('outreach_people_add(jsonb)'),  -- 2026-12-26: businesses the founder adds to their list
  ('outreach_search_now(integer)'),  -- 2026-12-26: a search the founder asks for, beside the morning's
  ('outreach_book(text,text,integer,integer)'),  -- 2026-12-26: everyone in one list, what comes next first
  ('outreach_book_person(text)'),  -- 2026-12-26: one person and what was said both ways
  ('outreach_book_prices()'),  -- 2026-12-26: what a search and an added business cost at most
  ('outreach_contact_check(text)'),  -- 2026-12-26: may the founder write to this address
  ('outreach_todo()'),  -- 2026-12-25: what waits on the founder in the Email agent, for the Feed
  ('outreach_demo_people()'),  -- demo mode: the free look's people, the address masked
  ('outreach_numbers(integer)'),  -- 2026-12-24: the Email agent's Numbers tab (cold outreach spec 07)
  ('set_autopilot_paused(boolean)'),
  ('save_brand_kit(uuid,text,jsonb)'),
  ('save_cmo_settings(integer,text,smallint,text)'),
  ('save_cmo_settings_patch(jsonb)'),  -- review of #238: one statement, only the keys sent
  ('save_editor_document(uuid,integer,jsonb,jsonb)'),
  ('save_editor_skill(text,text,text)'),
  ('save_marketing_document(text,jsonb,uuid)'),
  ('save_posting_plan(jsonb)'),
  -- A planned post on the Calendar (20270223050000): move it, write its idea, see its likely time. Their own only.
  ('edit_planned_post(uuid,text)'),
  ('move_planned_post(uuid,date)'),
  ('planned_post_times()'),
  -- The Composer (20270206010000): the founder's own Reddit account.
  ('save_reddit_account(text,integer,date)'),
  ('save_scene_code(text)'),
  ('schedule_change(uuid,text,jsonb)'),
  ('schedule_mark_posted(uuid)'),
  ('send_feedback(text,text,text,text,uuid)'),
  ('set_default_brand_kit(uuid)'),
  ('set_auto_topup(boolean,integer,integer,integer)'),  -- the founder's own yes to automatic top-ups
  ('set_project_pinned(uuid,boolean)'),
  ('social_account_remove(uuid)'),
  ('short_batch_create(uuid,text,uuid,jsonb)'),
  ('short_render_refused(uuid)'),
  ('studio_record_usage(uuid,text,integer,integer,integer,integer)'),
  ('studio_brain_call()'),
  ('studio_order_hold(uuid)'),
  ('studio_plan_hold()'),
  ('signup_credits()'),
  ('slice_transcript(jsonb,numeric,numeric)'),
  ('snapshot_editor_revision(uuid,text)'),
  ('snapshot_editor_variant(uuid,text,jsonb,text)'),
  ('start_cmo_run(text,jsonb)'),
  ('studio_step_finish(uuid,text,text,uuid,jsonb,uuid[])'),
  ('studio_step_raise(uuid,text,text,jsonb,jsonb,integer,uuid,uuid)'),
  ('upload_reservation_allows(text,text,jsonb)'),
  ('upload_usage()'),
  ('use_media_transcript(uuid,uuid,numeric,numeric)'),
  -- P3 A1: voice notes, the founder's own (owner check inside).
  ('voice_note_add(uuid)'),
  ('voice_note_delete(uuid)'),
  ('voice_notes(integer,text)');

create temp table callable on commit drop as
select p.oid::regprocedure::text as signature
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute');

select is_empty(
  $$ select signature from callable except select signature from allowed order by 1 $$,
  'no function is callable by authenticated without an entry here'
);
select is_empty(
  $$ select signature from allowed except select signature from callable order by 1 $$,
  'every entry here is still callable (drop stale entries)'
);

select * from finish();
rollback;
