-- No subreddit publishes a karma or account-age requirement (owner, 2026-12-20). The two columns were filled by a
-- model reading the sidebar, which means every number in them was the model's guess about a rule the moderators
-- never wrote down — and the Composer then refused to let a founder post over a gate that may not exist.
--
-- What replaces them: the rules themselves, in the moderators' own words. `rules_text` already holds those, the
-- Rules library prints them, and the Composer shows the ones that matter beside the box.
--
-- `opportunities` keeps its own `min_karma` / `min_account_age_days`: that table belonged to the Sales scan, which
-- was deleted on 2026-12-18, and nothing writes it any more. Dropping its columns is a separate cleanup.
alter table public.subreddit_rules drop column if exists min_karma;
alter table public.subreddit_rules drop column if exists min_account_age_days;
