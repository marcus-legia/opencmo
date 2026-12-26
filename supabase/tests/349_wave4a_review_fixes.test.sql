-- Review of #241 (20270202030000): a founder's own deletion takes over an open row the unpaid cleanup left, so the self-deletion retry sees it.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(2);

insert into auth.users (id, email) values
  ('e3490000-0000-4000-8000-00000000000a', 'rf-fail@test.local'),
  ('e3490000-0000-4000-8000-00000000000b', 'rf-del@test.local');
create function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

-- The unpaid cleanup's open row, left when its deleteUser failed.
insert into public.account_deletions (user_id, source) values ('e3490000-0000-4000-8000-00000000000b', 'unpaid');
select pg_temp.as_user('e3490000-0000-4000-8000-00000000000b');
set local role authenticated;
select lives_ok($$ select public.account_delete('rf-del@test.local') $$, 'the founder deletes their account');
reset role;
select is((select source from public.account_deletions where user_id = 'e3490000-0000-4000-8000-00000000000b' and done_at is null),
  'self', 'their request takes over the open row, so the self-deletion retry sees it');

select * from finish();
rollback;
