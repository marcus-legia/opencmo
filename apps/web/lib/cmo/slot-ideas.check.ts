/**
 * Posts a new count adds to the week take their ideas from the Library at once.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/slot-ideas.check.ts
 */
import assert from "node:assert/strict";

import type { Ingredient } from "./ingredients";
import type { ItemRow } from "./jobs/types";
import { ideasFor, missingNote } from "./slot-ideas";

const TODAY = "2026-12-29";
const row = (id: string, day: string, body: Record<string, unknown>, status = "planned") =>
  ({ id, run_id: null, department: "post", platform: "X", day, idea: "", reason: "", status, priority: "medium", body, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: "2026-12-28T08:00:00Z" }) as ItemRow;
const idea = (n: number, line: string): Ingredient => ({ id: `i${n}`, pillar: "Stains", line, kind: "tip", quote: "", url: "", place: "", score: null, origin: "scan", status: "new", pinned: false, used_at: null, created_at: `2026-12-2${n}T00:00:00Z` });
const store = (items: ItemRow[], shelf: Ingredient[], pillars: unknown[] = [{ name: "Stains", promise: "Clean clothes" }]) => ({
  items: async (_: string, f: { statuses?: string[] }) => items.filter((i) => !f.statuses || f.statuses.includes(i.status)),
  documents: async () => ({ post_plan: { pillars } }),
  ingredients: async () => shelf,
  latestReview: async () => null,
  agentFlags: async () => ({ paused: [], ownPosts: [] }),
}) as unknown as Parameters<typeof ideasFor>[0];

const bare = (id: string, day: string, slot = 1) => row(id, day, { slot, targets: ["x"], planned_from: "day_fill" });
const planned = row("p", "2026-12-30", { slot: 0, targets: ["x"], plan: { pillar: "Stains", line: "Red wine needs cold water first", format: "steps" } });

async function main() {
  const shelf = [idea(1, "Red wine needs cold water first"), idea(2, "Engine grease lifts with dish soap"), idea(3, "Freeze candle wax before scraping")];
  const items = [planned, bare("today", TODAY), bare("a", "2026-12-30"), bare("b", "2026-12-31"), bare("c", "2027-01-01")];
  const out = await ideasFor(store(items, shelf), "u", TODAY);
  assert.deepEqual(out.ideas.map((i) => i.id), ["today", "a"], "today and the days ahead, in order");
  assert.deepEqual(new Set(out.ideas.map((i) => i.idea)), new Set(["Engine grease lifts with dish soap", "Freeze candle wax before scraping"]), "never the idea a planned post has");
  assert.equal(out.missing, 2, "and it says how many the Library cannot fill");
  assert.deepEqual(await ideasFor(store([planned], shelf), "u", TODAY), { ideas: [], missing: 0 }, "nothing added, nothing to do");
  assert.deepEqual(await ideasFor(store(items, shelf, []), "u", TODAY), { ideas: [], missing: 0 }, "no topics yet: the draft finds its own");
  assert.equal(missingNote(0), null);
  assert.equal(missingNote(1), "1 post has no idea yet. Add some in your Library, or wait for Sunday's new ones.");
  assert.match(missingNote(3)!, /^3 posts have /);
  console.log("slot-ideas.check: ok");
}
void main();
