/**
 * The Reddit scan without a model or network (owner, 2026-12-18): what it reads, what it refuses, and the one thing
 * it must never do — look for people to reply to.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/reddit-scan.check.ts
 */
import assert from "node:assert/strict";

process.env.OPENCMO_AGENT_FAKE = "1";

import { memoryStore } from "./memory-store";
import { drainCmoQueue } from "./runner";
import { MAX_SUBS, SCAN_WINDOWS, TOP_POSTS, postScore } from "./reddit-scan";
import type { Documents } from "./types";

const docs: Documents = {
  product: { name: "Paylane", one_liner: "Invoicing that chases late payments.", pricing: "$12/month" },
  strategy: { icp: "Freelancers who invoice 3–15 clients a month" },
};

// How well a post did, from the two numbers Reddit publishes for a listing: a reply weighs more than an upvote.
assert.equal(postScore({ likes: 10, replies: 0 }), 10);
assert.equal(postScore({ likes: 10, replies: 5 }), 20);
assert.equal(postScore({}), 0, "a post with neither scores nothing rather than NaN");
assert.deepEqual([...SCAN_WINDOWS], ["day", "three_days"]);

type Community = { sub: string; verdict: string; posts: { title: string; url: string }[] };

async function main() {
  // One community: its rules land in the shared library, and the posts come back with it.
  const mem = memoryStore(docs);
  const run = mem.enqueue("reddit_scan", { sub: "r/SaaS", window: "three_days" });
  await drainCmoQueue(mem.store);
  assert.equal(run.status, "done", `the scan failed: ${String(run.error)}`);
  const out = run.output as { window: string; communities: Community[] };
  assert.equal(out.window, "three_days");
  assert.equal(out.communities.length, 1);
  assert.equal(out.communities[0]!.sub, "saas", "the community is keyed the way the library keys it");
  assert.ok(out.communities[0]!.verdict, "with what its rules allow");
  assert.ok(out.communities[0]!.posts.length > 0, "and the posts that did best");
  assert.ok(out.communities[0]!.posts.length <= TOP_POSTS);
  assert.ok(
    out.communities[0]!.posts.every((p) => p.url.includes("reddit.com")),
    "every post carries the link the founder opens",
  );

  // The rules are in the library now: the Reddit agent and the Composer read them from there.
  const rule = await mem.store.subredditRule("saas");
  assert.ok(rule, "the scan wrote the rules into the shared library");
  assert.ok(rule!.rules_text, "with the full text the Composer needs");

  // It scores nobody and drafts nothing: no opportunity, no card.
  assert.equal(mem.items.length, 0, "a scan raises no approval card");

  // A name that is not a community name: refunded, with what to type instead.
  const bad = memoryStore(docs);
  const badRun = bad.enqueue("reddit_scan", { sub: "r/this is not a sub" });
  await drainCmoQueue(bad.store);
  assert.equal(badRun.status, "done");
  assert.match(String((badRun.output as { reason?: string } | null)?.reason ?? ""), /2 to 21 letters/);

  // Nothing to read at all: refunded the same way, before a provider is called.
  const none = memoryStore(docs);
  const noneRun = none.enqueue("reddit_scan", {});
  await drainCmoQueue(none.store);
  assert.equal(noneRun.status, "done");
  assert.match(String((noneRun.output as { reason?: string } | null)?.reason ?? ""), /which community/);

  // More communities than one run reads: the input is refused rather than silently trimmed.
  const many = memoryStore(docs);
  const manyRun = many.enqueue("reddit_scan", { subs: Array.from({ length: MAX_SUBS + 1 }, (_, i) => `sub${i}`) });
  await drainCmoQueue(many.store);
  assert.equal(manyRun.status, "done");
  assert.ok((manyRun.output as { refund?: boolean } | null)?.refund, "and the credit comes back");

  console.log("reddit-scan: the rules into the library, the posts, no cards, and the inputs it refuses");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
