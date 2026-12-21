-- 20270221010000: an approved post goes out with the founder's words (`final_text`), not the draft they replaced; a
-- slot approved before the fix is given its new snapshot, so it still goes out at its time.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(7);

insert into auth.users (id, email) values ('e3870000-0000-4000-8000-00000000000a', 'edited@test.local');
insert into public.profiles (id, email) values ('e3870000-0000-4000-8000-00000000000a', 'edited@test.local')
on conflict (id) do nothing;
update public.profiles set plan = 'starter' where id = 'e3870000-0000-4000-8000-00000000000a';
insert into public.social_accounts (id, user_id, platform, handle, zernio_account_id) values
  ('e3871100-0000-4000-8000-00000000000a', 'e3870000-0000-4000-8000-00000000000a', 'x', '@founder', 'z-x-387');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3870000-0000-4000-8000-00000000000a","role":"authenticated"}';
create temp table booked on commit drop as
  select public.composer_schedule('x', 'The draft as written.', null, date_trunc('minute', now()) + interval '2 days') as r;
reset role;

create temp table slot on commit drop as
  select s.* from public.schedule_slots s where s.id = (select (r->>'slot_id')::uuid from booked);

select is((select public.schedule_content(deliverable_id, 'x')->>'text' from slot), 'The draft as written.',
  'with no edit, the draft goes out');
select ok((select public.schedule_approval_holds(s) from public.schedule_slots s where s.id = (select id from slot)),
  'and its approval holds');

-- The founder's edit, as `cmo_decide_post` keeps it.
update public.content_items set final_text = 'The words the founder approved.'
where id = (select (r->>'item_id')::uuid from booked);

select is((select public.schedule_content(deliverable_id, 'x')->>'text' from slot), 'The words the founder approved.',
  'an edited post goes out with the edit');
select ok(not (select public.schedule_approval_holds(s) from public.schedule_slots s where s.id = (select id from slot)),
  'a slot approved on the draft''s words no longer matches');

select is(public.schedule_approval_resnapshot(array(select id from slot)), 1, 'the resnapshot gives it the words now');
select ok((select public.schedule_approval_holds(s) from public.schedule_slots s where s.id = (select id from slot)),
  'so the slot still goes out at its time');
select is(public.schedule_approval_resnapshot(array(select id from slot)), 0, 'a second run changes nothing');

select * from finish();
rollback;
