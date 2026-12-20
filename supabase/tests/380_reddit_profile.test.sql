-- 20270217020000: Reddit's platform profile, and the profiles beside it left where they were.
create extension if not exists pgtap with schema extensions;

begin;
set search_path to public, extensions;

select plan(8);

select is(public.platform_profile('reddit'),
  '{"kind": "post", "limit": 4000, "title": 300, "hashtags": 0, "label": "Reddit"}'::jsonb,
  'Reddit is a post with a title of 300, the one post kind that has one');
select is(public.platform_profile_id('reddit'), 'reddit', 'a Reddit item reads its own profile back');
select is(public.platform_profile_id('Reddit'), 'reddit', 'the label is matched whatever its case');

-- One function body holds every profile: a change to one can drop another.
select is(public.platform_profile('x')->>'limit', '4000', 'X still takes 4,000');
select is(public.platform_profile('threads')->>'limit', '500', 'Threads is still 500');
select is(public.platform_profile('core')->>'label', 'Post', 'the core post is still there');
select is(public.platform_profile('youtube')->>'title', '100', 'YouTube still has its title');
select is(public.platform_profile_id('twitter'), 'x', 'twitter still maps to X');

select * from finish();
rollback;
