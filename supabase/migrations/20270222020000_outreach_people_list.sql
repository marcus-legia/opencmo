-- 20270222020000: the people list (cold outreach spec 03). The founder skips a person, marks one not a fit (with an
-- optional reason the radar learns from in spec 07), brings either back, or switches to another address the radar saw.
-- A skipped or not-a-fit person stops counting as waiting, so the next morning's search finds that many more
-- (`outreach_radar_need` counts only waiting and unchecked people), and `outreach_person_save` never rewrites them.

alter table public.outreach_people
  add column not_fit_reason text check (not_fit_reason in ('wrong_kind', 'too_big', 'wrong_place', 'other')),
  add column decided_at timestamptz,
  add constraint outreach_people_reason_is_not_fit check (not_fit_reason is null or state = 'not_fit');

-- Skip, not a fit, or back to the list. Only the founder's own people; only from the list to a decision and back.
create or replace function public.outreach_person_decide(p_person uuid, p_choice text, p_reason text)
returns void language plpgsql volatile security definer set search_path to 'public'
as $$
declare
  v_user uuid := public.require_user();
  v_row public.outreach_people;
begin
  if p_choice is null or p_choice not in ('skip', 'not_fit', 'back') then
    raise exception 'Choose skip, not a fit or back.' using errcode = '22023';
  end if;
  if p_reason is not null and (p_choice <> 'not_fit' or p_reason not in ('wrong_kind', 'too_big', 'wrong_place', 'other')) then
    raise exception 'That reason is not one of the choices.' using errcode = '22023';
  end if;
  select * into v_row from public.outreach_people where id = p_person and user_id = v_user for update;
  if not found then
    raise exception 'That person is no longer on your list.' using errcode = 'P0002';
  end if;
  if p_choice = 'back' then
    if v_row.state not in ('skipped', 'not_fit') then
      raise exception 'That person is already on your list.' using errcode = '22023';
    end if;
    -- Back where the radar left them: checked by the mail server or not yet.
    update public.outreach_people
    set state = case when checked_at is null then 'unchecked' else 'waiting' end, not_fit_reason = null,
      decided_at = null, updated_at = now()
    where id = p_person;
  else
    if v_row.state not in ('waiting', 'unchecked') then
      raise exception 'Only people waiting for you can be skipped or marked not a fit.' using errcode = '22023';
    end if;
    update public.outreach_people
    set state = case when p_choice = 'skip' then 'skipped' else 'not_fit' end,
      not_fit_reason = case when p_choice = 'not_fit' then p_reason end, decided_at = now(), updated_at = now()
    where id = p_person;
  end if;
end;
$$;
revoke all on function public.outreach_person_decide(uuid, text, text) from public, anon;
grant execute on function public.outreach_person_decide(uuid, text, text) to authenticated;

-- Write to another address the radar saw on the same site. It has not been checked by the mail server, so it is
-- Unclear; one on the shared invalid list is refused. The address it replaces becomes a backup.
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
