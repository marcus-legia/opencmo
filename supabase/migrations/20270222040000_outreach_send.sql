-- 20270222040000: Gmail and Send (cold outreach spec 05). The founder connects their own Gmail through Zernio and
-- sends each first email with a click; Ferreto never sends on its own. The rules are checked here, before the web app
-- calls Zernio: one first email per person, never to an address that does not exist or that the founder blocked, at
-- most the founder's emails a day (and never more than 200, consumer Gmail's own cap).

begin;

-- One mailbox per founder. `disconnected_at`: Zernio said the mailbox lost its access; the founder reconnects.
create table public.outreach_mailboxes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  zernio_account_id text not null unique check (char_length(zernio_account_id) between 1 and 100),
  address text not null check (char_length(address) between 3 and 254 and address = lower(address)),
  connected_at timestamptz not null default now(),
  disconnected_at timestamptz
);

create table public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  person_id uuid not null references public.outreach_people(id) on delete cascade,
  kind text not null default 'first' check (kind in ('first')),
  zernio_account_id text not null,
  to_email text not null check (char_length(to_email) <= 254),
  subject text not null check (char_length(subject) between 1 and 150),
  body text not null check (char_length(body) between 1 and 7000),
  -- unknown: a send Zernio never answered, closed after 10 minutes so the founder can send again. It may have gone out:
  -- it still counts against the day's cap, and a late confirmation still makes it sent.
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'unknown')),
  provider_message_id text check (provider_message_id is null or char_length(provider_message_id) <= 200),
  thread_id text check (thread_id is null or char_length(thread_id) <= 200),
  error text check (error is null or char_length(error) <= 300),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
-- One first email per person, however many clicks.
create unique index outreach_messages_one_first on public.outreach_messages (person_id)
  where kind = 'first' and status in ('sending', 'sent');
create index outreach_messages_user_day on public.outreach_messages (user_id, created_at desc);

-- The founder's own block list: an address, or a whole domain.
create table public.outreach_blocks (
  user_id uuid not null references auth.users(id) on delete cascade,
  value text not null check (char_length(value) between 3 and 254 and value = lower(value)
    and value ~ '^([^@\s]+@)?[a-z0-9.-]+\.[a-z]{2,}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, value)
);

alter table public.outreach_settings
  add column signature text check (signature is null or char_length(signature) between 1 and 1000);

alter table public.outreach_mailboxes enable row level security;
alter table public.outreach_messages enable row level security;
alter table public.outreach_blocks enable row level security;
create policy "read own mailbox" on public.outreach_mailboxes for select to authenticated using (user_id = (select auth.uid()));
create policy "read own outreach messages" on public.outreach_messages for select to authenticated using (user_id = (select auth.uid()));
create policy "read own outreach blocks" on public.outreach_blocks for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.outreach_mailboxes, public.outreach_messages, public.outreach_blocks from anon, authenticated;
grant select on public.outreach_mailboxes, public.outreach_messages, public.outreach_blocks to authenticated;
grant select, insert, update, delete on public.outreach_mailboxes, public.outreach_messages, public.outreach_blocks to service_role;

-- The cap for today: the founder's emails a day, never above consumer Gmail's 200.
create or replace function public.outreach_send_cap(p_user uuid) returns integer
  language sql stable security definer set search_path to 'public'
as $$
  select least(coalesce((select per_day from public.outreach_settings where user_id = p_user), 30), 200)
$$;
revoke all on function public.outreach_send_cap(uuid) from public, anon, authenticated;

-- Emails sent (or on their way) today, the founder's own day.
create or replace function public.outreach_sent_today(p_user uuid) returns integer
  language sql stable security definer set search_path to 'public'
as $$
  select count(*)::int from public.outreach_messages m
  where m.user_id = p_user and m.status in ('sending', 'sent', 'unknown')
    and (m.created_at at time zone coalesce((select nullif(timezone, '') from public.profiles where id = p_user), 'UTC'))::date
      = public.outreach_local_now(p_user)::date
$$;
revoke all on function public.outreach_sent_today(uuid) from public, anon, authenticated;

-- Zernio confirmed the mailbox is this founder's (the web app checked the profile): keep it. Returns the Zernio account
-- it replaced, if another one, so the web app deletes that one at Zernio (each mailbox is billed there).
create or replace function public.outreach_mailbox_save(p_user uuid, p_account text, p_address text)
returns text language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_old text;
begin
  select zernio_account_id into v_old from public.outreach_mailboxes where user_id = p_user for update;
  insert into public.outreach_mailboxes as m (user_id, zernio_account_id, address)
  values (p_user, p_account, lower(btrim(p_address)))
  on conflict (user_id) do update set zernio_account_id = excluded.zernio_account_id, address = excluded.address,
    connected_at = now(), disconnected_at = null;
  return case when v_old is distinct from p_account then v_old end;
end;
$$;
revoke all on function public.outreach_mailbox_save(uuid, text, text) from public, anon, authenticated;

-- The founder lets go of their mailbox, after the web app deleted it at Zernio (as posting's Disconnect does: a mailbox
-- removed only here would stay billable there). Only the account Zernio let go of is removed: one connected again in
-- between stays.
create or replace function public.outreach_mailbox_remove(p_account text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
begin
  delete from public.outreach_mailboxes where user_id = public.require_user() and zernio_account_id = p_account;
end;
$$;
revoke all on function public.outreach_mailbox_remove(text) from public, anon;
grant execute on function public.outreach_mailbox_remove(text) to authenticated;

-- Mailboxes of founders whose plan lapsed: the daily cleanup deletes them at Zernio, then here (as posting accounts,
-- 20270206070000).
create or replace function public.lapsed_outreach_mailboxes(p_limit integer default 100)
returns table (user_id uuid, zernio_account_id text)
language sql stable security definer set search_path to ''
as $$
  select m.user_id, m.zernio_account_id from public.outreach_mailboxes m
  where not public.cmo_paid(m.user_id)
  order by m.connected_at, m.user_id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;
revoke all on function public.lapsed_outreach_mailboxes(integer) from public, anon, authenticated;
grant execute on function public.lapsed_outreach_mailboxes(integer) to service_role;

create or replace function public.outreach_mailbox_drop(p_user uuid, p_account text)
returns void language sql volatile security definer set search_path to ''
as $$
  delete from public.outreach_mailboxes where user_id = p_user and zernio_account_id = p_account;
$$;
revoke all on function public.outreach_mailbox_drop(uuid, text) from public, anon, authenticated;
grant execute on function public.outreach_mailbox_drop(uuid, text) to service_role;

create or replace function public.outreach_signature_set(p_signature text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_sig text := nullif(btrim(coalesce(p_signature, '')), '');
begin
  if char_length(v_sig) > 1000 then
    raise exception 'The signature is too long (1,000 characters at most).' using errcode = '22023';
  end if;
  insert into public.outreach_settings as s (user_id, signature) values (v_user, v_sig)
  on conflict (user_id) do update set signature = excluded.signature, updated_at = now();
end;
$$;
revoke all on function public.outreach_signature_set(text) from public, anon;
grant execute on function public.outreach_signature_set(text) to authenticated;

create or replace function public.outreach_block_set(p_value text, p_blocked boolean)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_value text := lower(btrim(coalesce(p_value, '')));
begin
  v_value := regexp_replace(v_value, '^(https?://)?(www\.)?', '');
  v_value := regexp_replace(v_value, '/.*$', '');
  if v_value !~ '^([^@\s]+@)?[a-z0-9.-]+\.[a-z]{2,}$' or char_length(v_value) > 254 then
    raise exception 'Type an email address or a domain, like name@acme.com or acme.com.' using errcode = '22023';
  end if;
  if p_blocked then
    if (select count(*) from public.outreach_blocks where user_id = v_user) >= 5000 then
      raise exception 'Your block list is full.' using errcode = '22023';
    end if;
    insert into public.outreach_blocks (user_id, value) values (v_user, v_value) on conflict do nothing;
  else
    delete from public.outreach_blocks where user_id = v_user and value = v_value;
  end if;
end;
$$;
revoke all on function public.outreach_block_set(text, boolean) from public, anon;
grant execute on function public.outreach_block_set(text, boolean) to authenticated;

-- The founder pressed Send. Every rule is checked here, every time, retry included: a plan, a connected mailbox, a
-- checked address, not blocked, not a dead address. A message still in flight (Zernio did not answer) is resumed when
-- it goes from the same mailbox to the same address, under the same idempotency key, so a retry never makes a second
-- email; it keeps the text it was first sent with. One that cannot be resumed (the Gmail was changed since) blocks a new
-- send for 10 minutes, then is closed as unknown: it may have gone out, so it still counts against the day.
create or replace function public.outreach_send_begin(p_person uuid, p_subject text, p_body text)
returns jsonb language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_person public.outreach_people;
  v_box public.outreach_mailboxes;
  v_msg public.outreach_messages;
  v_sig text;
  v_domain text;
begin
  if char_length(coalesce(btrim(p_subject), '')) not between 1 and 150 then
    raise exception 'The subject must be 1 to 150 characters.' using errcode = '22023';
  end if;
  if char_length(coalesce(btrim(p_body), '')) not between 1 and 5000 then
    raise exception 'The email must be 1 to 5,000 characters.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':outreach_send', 1713));
  if not public.cmo_paid(v_user) then
    raise exception 'Pick a plan to send emails.' using errcode = 'P0001';
  end if;
  select * into v_person from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if v_person.state = 'sent' then
    raise exception 'You already wrote to them.' using errcode = '22023';
  end if;
  if v_person.state <> 'waiting' or v_person.email is null then
    raise exception 'This address is still being checked. Try again after the next search.' using errcode = '22023';
  end if;
  select * into v_box from public.outreach_mailboxes where user_id = v_user;
  if not found then
    raise exception 'Connect your Gmail first.' using errcode = 'P0001';
  end if;
  if v_box.disconnected_at is not null then
    raise exception 'Your Gmail lost its connection. Connect it again in Settings.' using errcode = 'P0001';
  end if;
  v_domain := split_part(v_person.email, '@', 2);
  if exists (select 1 from public.outreach_blocks where user_id = v_user and value in (v_person.email, v_domain)) then
    raise exception 'You blocked this address.' using errcode = '22023';
  end if;
  if exists (select 1 from public.email_invalid_addresses where email = v_person.email) then
    raise exception 'That address does not exist: mail to it comes back.' using errcode = '22023';
  end if;

  select * into v_msg from public.outreach_messages where person_id = p_person and kind = 'first' and status = 'sending';
  if found then
    if v_msg.zernio_account_id = v_box.zernio_account_id and v_msg.to_email = v_person.email then
      return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
        'subject', v_msg.subject, 'body', v_msg.body, 'from', v_box.address);
    end if;
    if v_msg.created_at > now() - interval '10 minutes' then
      raise exception 'An earlier email to them is still going out. Try again in a few minutes.' using errcode = 'P0001';
    end if;
    update public.outreach_messages set status = 'unknown', error = 'no answer, replaced' where id = v_msg.id;
  end if;

  if public.outreach_sent_today(v_user) >= public.outreach_send_cap(v_user) then
    raise exception 'That is today''s % emails. The rest wait for tomorrow.', public.outreach_send_cap(v_user)
      using errcode = 'P0001';
  end if;
  select signature into v_sig from public.outreach_settings where user_id = v_user;
  insert into public.outreach_messages (user_id, person_id, zernio_account_id, to_email, subject, body)
  values (v_user, p_person, v_box.zernio_account_id, v_person.email, btrim(p_subject),
    btrim(p_body) || coalesce(E'\n\n' || v_sig, '') || E'\n\n' || 'If this isn''t relevant, just reply "no" and I won''t write again.')
  returning * into v_msg;
  -- The card keeps what was sent (an edit made just before Send counts as an edit), so Sent shows the real email.
  update public.outreach_people set draft_subject = btrim(p_subject), draft_body = btrim(p_body),
    draft_at = coalesce(draft_at, now()),
    draft_edited_at = case when draft_subject is distinct from btrim(p_subject) or draft_body is distinct from btrim(p_body)
      then now() else draft_edited_at end
  where id = p_person;
  return jsonb_build_object('message', v_msg.id, 'account', v_msg.zernio_account_id, 'to', v_msg.to_email,
    'subject', v_msg.subject, 'body', v_msg.body, 'from', v_box.address);
end;
$$;
revoke all on function public.outreach_send_begin(uuid, text, text) from public, anon;
grant execute on function public.outreach_send_begin(uuid, text, text) to authenticated;

-- Zernio took the message: it is sent, and the person moves to Sent.
create or replace function public.outreach_send_done(p_message uuid, p_provider text, p_thread text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_msg public.outreach_messages;
begin
  update public.outreach_messages set status = 'sent', sent_at = now(), provider_message_id = left(p_provider, 200),
    thread_id = left(p_thread, 200), error = null
  where id = p_message and status in ('sending', 'unknown') returning * into v_msg;
  if not found then
    return;
  end if;
  update public.outreach_people set state = 'sent', decided_at = now(), updated_at = now() where id = v_msg.person_id;
end;
$$;
revoke all on function public.outreach_send_done(uuid, text, text) from public, anon, authenticated;

-- Zernio refused or did not answer: the person stays on the list. `p_disconnected`: the mailbox lost its access.
create or replace function public.outreach_send_failed(p_message uuid, p_error text, p_disconnected boolean)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_msg public.outreach_messages;
begin
  update public.outreach_messages set status = 'failed', error = left(coalesce(p_error, 'failed'), 300)
  where id = p_message and status = 'sending' returning * into v_msg;
  if found and p_disconnected then
    update public.outreach_mailboxes set disconnected_at = now() where user_id = v_msg.user_id;
  end if;
end;
$$;
revoke all on function public.outreach_send_failed(uuid, text, boolean) from public, anon, authenticated;

-- The founder's own count for the Send line: sent today and today's cap.
create or replace function public.outreach_send_today()
returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object('sent', public.outreach_sent_today(public.require_user()),
    'cap', public.outreach_send_cap(public.require_user()))
$$;
revoke all on function public.outreach_send_today() from public, anon;
grant execute on function public.outreach_send_today() to authenticated;

-- Rebuilt from 20270222020000 (its newest definition); new: no change of address while an email to them is going out,
-- so a retry always goes to the address the founder first sent to.
create or replace function public.outreach_person_use_email(p_person uuid, p_email text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_row public.outreach_people;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  select * into v_row from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if v_row.state not in ('waiting', 'unchecked') then
    raise exception 'Only people waiting for you can change address.' using errcode = '22023';
  end if;
  if exists (select 1 from public.outreach_messages where person_id = p_person and status = 'sending') then
    raise exception 'An email to them is still going out. Try again in a few minutes.' using errcode = 'P0001';
  end if;
  if not (v_row.backups ? v_email) then
    raise exception 'That address is not one the radar found for them.' using errcode = '22023';
  end if;
  if exists (select 1 from public.email_invalid_addresses where email = v_email) then
    raise exception 'That address does not exist: mail to it comes back.' using errcode = '22023';
  end if;
  update public.outreach_people
  set email = v_email, email_label = 'unclear', email_source = 'another address on ' || v_row.site || ', not checked',
    verify = null,
    backups = (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements_text(v_row.backups) e where e <> v_email)
      || to_jsonb(v_row.email),
    updated_at = now()
  where id = p_person;
end;
$$;
revoke all on function public.outreach_person_use_email(uuid, text) from public, anon;
grant execute on function public.outreach_person_use_email(uuid, text) to authenticated;

commit;
