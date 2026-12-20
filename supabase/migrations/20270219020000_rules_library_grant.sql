-- The Rules library (owner, 2026-12-17) is the first screen to read `subreddit_rules` with a founder's own session:
-- `app/app/agents/reddit/rules/page.tsx` lists what each community allows. Until now only the service role and
-- SECURITY DEFINER RPCs read the table, so `20270129010000_table_grants` took the grant away and left the policy
-- ("read subreddit rules", `using (true)`) in place for exactly this case. Without the grant the page renders
-- "The library could not be read." — PostgREST refuses before the policy is ever consulted.
--
-- A community's rules are the same for every founder and carry nothing private: they are the moderators' own public
-- words, read once and shared. `using (true)` is the whole rule, and no row is user-scoped.
grant select on public.subreddit_rules to authenticated;
