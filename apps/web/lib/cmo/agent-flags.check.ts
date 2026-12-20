/**
 * The per-channel agent switches:
 *
 *     cd apps/web && npx tsx lib/cmo/agent-flags.check.ts
 */
import assert from "node:assert/strict";

import { AGENT_CHANNELS, activeChannels, activeLine, agentFlags, isPaused, writesOwnPosts } from "./agent-flags";

const failures: string[] = [];
function check(label: string, run: () => void): void {
  try {
    run();
  } catch (err) {
    failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

check("the five channels, in the Feed's order", () => {
  assert.deepEqual([...AGENT_CHANNELS], ["x", "threads", "linkedin", "facebook", "reddit"]);
});

check("a profile with nothing set has every agent active and none writing its own posts", () => {
  const flags = agentFlags({});
  assert.deepEqual(flags, { paused: [], ownPosts: [] });
  assert.equal(activeChannels(flags).length, 5);
  assert.equal(activeLine(flags), "5 of 5 active");
});

check("a paused channel is out of the active list, and only that one", () => {
  const flags = agentFlags({ agents_paused: ["linkedin"], agents_own_posts: ["x"] });
  assert.equal(isPaused(flags, "linkedin"), true);
  assert.equal(isPaused(flags, "x"), false);
  assert.equal(writesOwnPosts(flags, "x"), true);
  assert.equal(writesOwnPosts(flags, "linkedin"), false);
  assert.deepEqual(activeChannels(flags), ["x", "threads", "facebook", "reddit"]);
  assert.equal(activeLine(flags), "4 of 5 active");
});

check("unreadable flags read as nothing set, never as paused", () => {
  // A row from before the column, a bad type, a channel that is not one of ours: none of these may silently stop
  // an agent, because a founder would see no drafts and no reason for it.
  for (const bad of [null, undefined, { agents_paused: "linkedin" }, { agents_paused: [3, null] }, { agents_paused: ["myspace"] }]) {
    const flags = agentFlags(bad as never);
    assert.deepEqual(flags.paused, [], `paused: ${JSON.stringify(bad)}`);
    assert.equal(activeChannels(flags).length, 5);
  }
});

if (failures.length) {
  console.error(`agent-flags.check: ${failures.length} failed\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("agent-flags.check: ok");
