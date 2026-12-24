/**
 * The content pillars: only what the notes say gets in (owner, 2026-12-22).
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/field-plan.check.ts
 */
import assert from "node:assert/strict";

import { PillarSchema } from "./documents";
import { pillarsFrom, type PlannedPillar } from "./field-plan";
import type { Note } from "./field-research";

const business = { name: "BrightNest", offer: "House cleaning", field: "House cleaning", customers: "Busy families", area: "Austin, TX" };
const note = (id: string, quote: string, url = `https://www.reddit.com/${id}`): Note => ({ id, kind: "tip", quote, url, where: "r/CleaningTips" });
const notes = [
  note("N1", "Do the shower before the mirror, the steam fogs it up again"),
  note("N2", "I dust last and then have to vacuum the floor twice"),
  note("N3", "how often should you wash the shower curtain? mine is 2 years old"),
  note("N4", "bleach and vinegar together makes a toxic gas"),
];
const order = { name: "The order you clean in", promise: "Stop doing a room twice", lines: [{ note: "N1", line: "Clean the shower before the mirror. Steam fogs it." }, { note: "N2", line: "Dust before you vacuum the floor, or you vacuum twice." }] };

const [{ ingredients, ...pillar }, ...rest] = pillarsFrom([order], notes, business) as [PlannedPillar];
assert.deepEqual(ingredients![0], { pillar: order.name, line: order.lines[0]!.line, kind: "tip", quote: notes[0]!.quote, url: "https://www.reddit.com/N1", place: "r/CleaningTips", score: null }, "the words and link behind each line, for the store");
assert.equal(rest.length, 0);
assert.deepEqual(pillar, {
  name: "The order you clean in",
  promise: "Stop doing a room twice",
  standing: "",
  // What strangers said: the founder may argue it, never present it as their own count.
  proof: "reasoned",
  evidence: ["Clean the shower before the mirror. Steam fogs it.", "Dust before you vacuum the floor, or you vacuum twice."],
  formats: [],
  product: "",
  quotes: ["“Do the shower before the mirror, the steam fogs it up again” (r/CleaningTips)", "“I dust last and then have to vacuum the floor twice” (r/CleaningTips)"],
  sources: ["https://www.reddit.com/N1", "https://www.reddit.com/N2"],
});
PillarSchema.parse(pillar);

const lines = (extra: { note: string; line: string }) => pillarsFrom([{ ...order, lines: [...order.lines, extra] }], notes, business)[0]!.evidence.length;
assert.equal(lines({ note: "N3", line: "A shower curtain should be washed, not kept 2 years." }), 3, "a third line that holds up is kept");
assert.equal(lines({ note: "N9", line: "Clean the shower before the mirror every time." }), 2, "a note that does not exist");
assert.equal(lines({ note: "N4", line: "Microfiber cloths trap more dust than cotton." }), 2, "something the model knows and the note does not say");
assert.equal(lines({ note: "N3", line: "Wash the shower curtain every 3 months." }), 2, "a number the note does not have");
assert.equal(lines({ note: "N3", line: "BrightNest will wash the shower curtain for you." }), 2, "a pitch is not evidence");
assert.equal(lines({ note: "N1", line: "Clean the shower before the mirror: steam fogs it." }), 2, "the same line twice");

assert.deepEqual(pillarsFrom([{ ...order, lines: [order.lines[0]!] }], notes, business), [], "one line is not a pillar");
assert.deepEqual(pillarsFrom([{ ...order, name: "7 rules for a clean home" }], notes, business), [], "a number in the name that no quote has");
assert.equal(pillarsFrom([{ ...order, promise: "Save 30 minutes a week" }], notes, business)[0]!.promise, "", "a promise with a made-up number is dropped, the pillar stays");
assert.equal(pillarsFrom([order, { ...order, name: "Again" }], notes, business).length, 1, "a second pillar made of the same lines");
assert.deepEqual(pillarsFrom([], notes, business), []);

console.log("field-plan.check: ok");
