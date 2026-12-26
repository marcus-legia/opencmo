import assert from "node:assert/strict";

import { TEXT_MAX } from "../cmo/posting-plan";
import { DEFAULT_SETTINGS } from "../outreach/view";
import { dollars, estimateMonth, mostPosts, NETWORKS, spreadPosts } from "./estimate";

const row = (kind: string, price: number) => ({ kind, label: kind, unit: "x", price });
const prices = [row("email_agent_day", 750), row("post_draft", 209), row("plan_week", 197), row("account_day", 250), row("mailbox_day", 250)];
const month = (emails: number, posts: number, networks = NETWORKS) => estimateMonth({ emails, posts, networks }, prices, TEXT_MAX, DEFAULT_SETTINGS.perDay)!;

// 1,000 emails: 334 businesses at 0.075, and a Gmail for 30 days.
assert.deepEqual(month(1000, 0), { emails: 25050, posts: 0, accounts: 7500, total: 32550 });
assert.equal(dollars(32550), 33);
// 120 posts on four networks: X and Threads share 30 drafts, LinkedIn and Facebook take 30 each.
assert.equal(Math.round(month(0, 120).posts), 90 * 209 + Math.round((197 * 30) / 7));
assert.equal(month(0, 120).accounts, 30000);
// Only the accounts in use are counted, and nothing costs nothing.
assert.equal(month(0, 30, ["linkedin"]).accounts, 7500);
assert.equal(month(0, 0).total, 0);
// A network never takes more than the app posts there; the rest goes to the others.
assert.deepEqual(spreadPosts(200, NETWORKS, TEXT_MAX), { x: 57, threads: 57, linkedin: 30, facebook: 56 });
assert.deepEqual(spreadPosts(9999, NETWORKS, TEXT_MAX), { x: 300, threads: 60, linkedin: 30, facebook: 60 });
assert.equal(mostPosts(NETWORKS, TEXT_MAX), 450);
// A missing price is no estimate.
assert.equal(estimateMonth({ emails: 1, posts: 0, networks: [] }, prices.slice(1), TEXT_MAX, 10), null);
console.log("estimate: ok");
