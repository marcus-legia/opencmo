/**
 * The line a shared core post carries on a channel agent's page:
 *
 *     cd apps/web && npx tsx lib/cmo/shared-post.check.ts
 */
import assert from "node:assert/strict";

import { alsoGoesTo } from "./shared-post";

const failures: string[] = [];
function check(label: string, run: () => void): void {
  try {
    run();
  } catch (err) {
    failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

check("a post that goes nowhere else says nothing", () => {
  assert.equal(alsoGoesTo(["x"], "x"), null);
  assert.equal(alsoGoesTo([], "x"), null);
  assert.equal(alsoGoesTo(["x"], "threads"), null, "a target list without this channel is not this channel's news");
});

check("one other channel", () => {
  assert.equal(alsoGoesTo(["x", "threads"], "x"), "The same post also goes to Threads.");
});

check("two and three others read as a sentence", () => {
  assert.equal(alsoGoesTo(["x", "threads", "linkedin"], "x"), "The same post also goes to Threads and LinkedIn.");
  assert.equal(alsoGoesTo(["x", "threads", "linkedin", "facebook"], "threads"), "The same post also goes to X, LinkedIn and Facebook.");
});

check("the order follows the stored targets, and a channel is never named twice", () => {
  assert.equal(alsoGoesTo(["linkedin", "x", "linkedin"], "x"), "The same post also goes to LinkedIn.");
});

if (failures.length) {
  console.error(`shared-post.check: ${failures.length} failed\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("shared-post.check: ok");
