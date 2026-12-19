/**
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/composer/account.check.ts
 */
import assert from "node:assert/strict";

import { readiness, redditUser } from "./account";
import type { AccountContext, SubredditContext } from "./types";

assert.equal(redditUser("u/My_Handle"), "My_Handle");
assert.equal(redditUser("/u/abc"), "abc");
assert.equal(redditUser("bad name"), null, "spaces are refused");
assert.equal(redditUser("x) OR author:spez"), null, "nothing that could change the search");
assert.equal(redditUser(null), null);

const now = new Date("2026-11-25T00:00:00Z");
const sub: SubredditContext = {
  name: "SaaS", rules: [], submitText: "", verdict: "requires_disclosure", summary: "",
  megathread: false, noAiPosts: false, guide: { avoid: [], use: [] }, readAt: now.toISOString(),
};
const ok: AccountContext = { username: "me", karma: 500, accountCreatedAt: "2025-01-01T00:00:00Z", postsInSub: 2, lastPostInSubAt: null };

assert.equal(readiness(sub, ok, now).level, "ready");
assert.equal(readiness(sub, { ...ok, username: null }, now).level, "unknown", "no username");
// No subreddit publishes a karma or account-age requirement (owner, 2026-12-20): a low-karma or young account is a
// caution about Reddit's own filter, never a refusal on the sub's behalf.
assert.equal(readiness(sub, { ...ok, karma: 40 }, now).level, "caution", "low karma cautions, never refuses");
assert.ok(readiness(sub, { ...ok, karma: 40 }, now).reasons.some((r) => r.includes("Under 50 karma")));
assert.equal(readiness(sub, { ...ok, accountCreatedAt: "2026-11-10T00:00:00Z" }, now).level, "caution", "a young account cautions");
// Username only (owner, 2026-11-25): no stated minimum and posts in the sub is ready; none in the sub is caution.
assert.equal(readiness({ ...sub}, { ...ok, karma: null, accountCreatedAt: null }, now).level, "ready", "posted in the sub before");
assert.equal(readiness({ ...sub}, { ...ok, karma: null, accountCreatedAt: null, postsInSub: null }, now).level, "caution", "never ready on nothing checked");
assert.equal(readiness({ ...sub}, { ...ok, karma: null, accountCreatedAt: null, postsInSub: 0 }, now).level, "caution");
const fresh = readiness({ ...sub}, { ...ok, karma: 20, postsInSub: 0 }, now);
assert.equal(fresh.level, "caution");
assert.ok(fresh.reasons.some((r) => r.includes("Under 50 karma")) && fresh.reasons.some((r) => r.includes("not posted in r/SaaS")));
assert.equal(readiness({ ...sub, verdict: "skip" }, ok, now).level, "not_ready");
// An unknown post count gives no "not posted yet" line.
assert.ok(!readiness({ ...sub}, { ...ok, postsInSub: null }, now).reasons.some((r) => r.includes("not posted")));
console.log("composer account: ok");
