-- 20270217030000: pausing one channel's agent, and letting one write its own posts.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(12);

select has_column('public', 'profiles', 'agents_paused', 'a founder has a list of paused agents');
select has_column('public', 'profiles', 'agents_own_posts', 'and a list of agents that write their own posts');

insert into auth.users (id, email) values ('e3810000-0000-4000-8000-00000000000a', 'agent-flags@test.local');
insert into public.profiles (id, email) values ('e3810000-0000-4000-8000-00000000000a', 'agent-flags@test.local')
on conflict (id) do nothing;

select is(
  (select agents_paused from public.profiles where id = 'e3810000-0000-4000-8000-00000000000a'),
  '{}'::text[],
  'every agent starts active');
select is(
  (select agents_own_posts from public.profiles where id = 'e3810000-0000-4000-8000-00000000000a'),
  '{}'::text[],
  'and every agent starts on the day''s core post');

-- A channel that is not one of the five is refused by the column, whoever writes it.
select throws_ok(
  $$ update public.profiles set agents_paused = array['myspace'] where id = 'e3810000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'only the five channels can be paused');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e3810000-0000-4000-8000-00000000000a"}';

select is(public.set_agent_flags('linkedin', true), '{"paused": ["linkedin"], "ownPosts": []}'::jsonb,
  'pausing LinkedIn leaves the other switch alone');
select is(public.set_agent_flags('x', null, true), '{"paused": ["linkedin"], "ownPosts": ["x"]}'::jsonb,
  'X writes its own posts, and LinkedIn stays paused');
select is(public.set_agent_flags('linkedin', false), '{"paused": [], "ownPosts": ["x"]}'::jsonb,
  'turning LinkedIn back on does not touch what X writes');
select is(public.set_agent_flags('x', true, true), '{"paused": ["x"], "ownPosts": ["x"]}'::jsonb,
  'both switches at once');
-- Pausing twice is not two entries.
select is(public.set_agent_flags('x', true), '{"paused": ["x"], "ownPosts": ["x"]}'::jsonb, 'pausing an agent twice changes nothing');

select throws_ok(
  $$ select public.set_agent_flags('myspace', true) $$,
  '22023', 'An agent is one of X, Threads, LinkedIn, Facebook or Reddit.',
  'an unknown channel is refused');
select throws_ok(
  $$ select public.set_agent_flags('x') $$,
  '22023', 'Say what to change: paused, writes its own posts, or both.',
  'a call that changes nothing is refused');
reset role;

select * from finish();
rollback;
