/**
 * The ingredient store as the jobs see it (owner, 2026-12-23).
 *
 *   npx tsx lib/cmo/ingredients.check.ts
 */
import assert from "node:assert/strict";

import { readyOn, shelfName, stocked, type Ingredient } from "./ingredients";
import type { Documents } from "./jobs/types";

let n = 0;
const row = (over: Partial<Ingredient>): Ingredient => ({
  id: `i${(n += 1)}`, pillar: "Order", line: `line ${n}`, kind: "tip", quote: "", url: "", place: "", score: null, origin: "scan", status: "new", pinned: false, used_at: null, created_at: "2026-12-20T00:00:00Z", ...over,
});
const docs = { post_plan: { topics: ["t"], pillars: [{ name: "  Order ", promise: "p", evidence: ["old line"] }, { name: "Mixing", evidence: ["mix line"] }] } } as Documents;
const pillarsOf = (d: Documents) => d.post_plan!.pillars as { name: string; promise?: string; evidence: string[]; used: string[] }[];

assert.equal(stocked(docs, []), docs, "nothing in the store: the document as it is");
assert.equal(stocked({}, [row({})]).post_plan, undefined, "no plan, nothing to fill");

// Pinned first, then the most answered, then the newest.
const rows = [
  row({ line: "newest", created_at: "2026-12-21T00:00:00Z" }),
  row({ line: "answered", score: 3 }),
  row({ line: "pinned", pinned: true }),
  row({ line: "plain" }),
  row({ line: "used", status: "used", used_at: "2026-12-10T00:00:00Z" }),
  row({ line: "removed", status: "removed" }),
  row({ line: "put away", status: "shelved" }),
  row({ line: "other shelf", pillar: "Mixing" }),
];
assert.deepEqual(readyOn(rows, "Order").map((r) => r.line), ["pinned", "answered", "newest", "plain"]);
const [order, mixing] = pillarsOf(stocked(docs, rows));
assert.deepEqual(order!.evidence, ["pinned", "answered", "newest", "plain"], "used, removed and put-away ideas are not offered");
assert.deepEqual(order!.used, ["used"], "a post planned from it still finds its pillar");
assert.equal(order!.promise, "p", "the pillar itself is untouched");
assert.deepEqual(mixing!.evidence, ["other shelf"]);
assert.deepEqual(pillarsOf(docs)[0]!.evidence, ["old line"], "the documents given are not changed");

// A shelf that ran out offers what was used longest ago, never an empty pillar.
const spent = [row({ line: "last week", status: "used", used_at: "2026-12-15T00:00:00Z" }), row({ line: "last month", status: "used", used_at: "2026-11-15T00:00:00Z" }), row({ line: "yesterday", status: "used", used_at: "2026-12-22T00:00:00Z" })];
assert.deepEqual(pillarsOf(stocked(docs, spent))[0]!.evidence, ["last month", "last week"]);
assert.deepEqual(pillarsOf(stocked(docs, [...spent, row({ line: "fresh" })]))[0]!.evidence, ["fresh", "last month"]);

assert.equal(shelfName(" a \n b "), "a b");
assert.equal(shelfName(7), "");
console.log("ingredients.check: ok");
