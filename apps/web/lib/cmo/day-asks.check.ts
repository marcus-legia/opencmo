/**
 * The weekday lines of the founder's content plan.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/day-asks.check.ts
 */
import assert from "node:assert/strict";

import { askedDays, dayAsks, dayLine, everyText } from "./day-asks";
import { firstContentPlan } from "./generate";

const one = (text: string) => {
  const ask = dayAsks(text)[0];
  if (!ask) return null;
  const { line, ...rest } = ask;
  assert.equal(line, text, "the line comes back as it was written");
  return rest;
};
assert.deepEqual(one("- On Fridays, share a before and after"), { days: [5], idea: "Share a before and after", on: null });
assert.deepEqual(one("Every Monday and Thursday: answer a question about pricing"), { days: [1, 4], idea: "Answer a question about pricing", on: null });
assert.deepEqual(one("Tell a story from a job on LinkedIn every Tuesday."), { days: [2], idea: "Tell a story from a job on LinkedIn", on: "linkedin" });
assert.deepEqual(one("Friday: write about window tracks"), { days: [5], idea: "Write about window tracks", on: null });
for (const line of ["Never post on Sundays", "No posts on Saturday", "Post twice on Friday", "On Mondays, post at 9 am", "Friday: news about AI and SaaS", "Our shop is closed the Friday after Easter Monday, so plan ahead", "Fridays", "Write about window tracks", "Sundays are quiet for most cafes", "Friday afternoons are slow for cleaners"])
  assert.equal(one(line), null, line);
assert.deepEqual(dayAsks("Never:\n- On Fridays, share a customer story\n\nWeekly mix:\n- On Mondays, share one cleaning tip").map((a) => a.days), [[1]], "what is under Never is not written");
assert.deepEqual(dayAsks(firstContentPlan({ pillars: [{ name: "Stains", promise: "Clean clothes" }], topics: [] } as never)), [], "our own template asks for no day");

// What the page writes is what the week plan reads.
assert.equal(everyText([0, 4, 1]), "Every Monday, Thursday and Sunday");
assert.equal(dayLine([5], " One lesson from\na customer call: "), "Every Friday: One lesson from a customer call");
for (const days of [[5], [1, 4], [0, 1, 2, 3, 4, 5, 6]]) assert.deepEqual(one(dayLine(days, "answer a question about pricing")!), { days, idea: "Answer a question about pricing", on: null });
assert.equal(dayLine([5], "Lessons"), null, "one word is no subject");
assert.equal(dayLine([5], "never mention our prices"), null, "a ban is no subject");
assert.equal(dayLine([], "answer a question about pricing"), null);

// Monday 2026-12-28.
const today = new Date("2026-12-28T00:00:00Z");
const slots = [0, 1, 4].flatMap((day_offset) => [{ day_offset, slot: 0, targets: ["x", "threads"] }, { day_offset, slot: 1, targets: ["linkedin"] }]);
const took = askedDays("On Fridays, share a before and after\nEvery Friday: tell a story on LinkedIn\nOn Fridays, answer one more question\nOn Sundays, share a slow morning", slots, today);
assert.deepEqual(took.map((t) => [t.slot.day_offset, t.slot.slot, t.idea]), [[4, 0, "Share a before and after"], [4, 1, "Tell a story on LinkedIn"]], "a slot each, on the channel named; none left, none added");
console.log("day-asks.check: ok");
