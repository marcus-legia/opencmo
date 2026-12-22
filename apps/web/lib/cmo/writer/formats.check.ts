/**
 * The post formats: which ones a post's material can carry, and which were just used.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/writer/formats.check.ts
 */
import assert from "node:assert/strict";

import { checkPost } from "../jobs/check-post";
import { FORMAT_IDS, POST_FORMATS, copiedExample, formatBlock, formatOf, formatsFor, hooksFor, SHORT_BODY_CHARS, shortAdvice } from "./formats";
import { HOOK_FORMULAS, MEASURED_SHAPES, READER_FORMULAS, hookNamed } from "./hooks";

const none = { number: false, founder: false, people: false, pastList: false };
const all = { number: true, founder: true, people: true, pastList: true };

// Twenty-eight of the owner's thirty-five: news, X threads and "a Reddit post" are gone, and four need a post that
// already did well, which nothing measures yet.
assert.equal(POST_FORMATS.length, 28);
assert.equal(new Set(FORMAT_IDS).size, 28);
for (const f of POST_FORMATS) assert.ok(f.name && f.frame.length > 20 && f.when && f.example, f.id);

// A founder with only a website: the formats that need no number, no customer and no story of theirs.
const website = formatsFor({ long: false, material: none, recent: [] }).map((f) => f.id);
assert.deepEqual(website, ["save_list", "ranking", "two_options", "scene_question", "letter", "two_columns", "teardown", "steps", "comparison", "habit_fix", "hot_take", "quick_tip"]);
assert.equal(formatsFor({ long: false, material: all, recent: [] }).length, 28);
for (const id of ["tiny_story", "milestone", "recap", "tested", "before_after"]) assert.ok(!website.includes(id), `${id} needs something that happened`);

// None of the last five formats comes back, newest first.
const recent = ["steps", "ranking", "letter", "habit_fix", "hot_take", "quick_tip"];
const next = formatsFor({ long: false, material: none, recent }).map((f) => f.id);
for (const id of recent.slice(0, 5)) assert.ok(!next.includes(id), id);
assert.ok(next.includes("quick_tip"), "the sixth is free again");

// A longer platform takes only the formats that hold up at length; with every one of them just used, the oldest returns
// rather than no post at all.
const long = formatsFor({ long: true, material: none, recent: [] }).map((f) => f.id);
assert.deepEqual(long, ["teardown", "steps", "comparison", "habit_fix"]);
assert.deepEqual(formatsFor({ long: true, material: none, recent: ["habit_fix", "steps", "comparison", "teardown"] }).map((f) => f.id), ["teardown"], "used longest ago");

// Every example obeys the short rules it teaches, and is marked as made up so its facts are never borrowed.
for (const f of POST_FORMATS) {
  assert.ok([...f.example].length <= 280, `${f.id}: ${[...f.example].length} characters`);
  const numbers = new Set((f.example.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[.,]$/, "").replace(/,/g, "")));
  assert.deepEqual(checkPost(f.example, { avoid: [], known: numbers }, { limit: 280, platform: "X" }), [], f.id);
  assert.deepEqual(shortAdvice(f.example), [], f.id);
}
assert.match(formatBlock(formatOf("steps")!), /made up/);
assert.equal(formatOf("nope"), null);
assert.match(copiedExample("My price page is long.\n\nThen why are there three?", formatOf("tiny_story")!) ?? "", /example/);
assert.equal(copiedExample("Our signup asks for a card.", formatOf("tiny_story")!), null);

// Short sentences, short paragraphs: advice for the rewrite.
assert.deepEqual(shortAdvice("Short.\n\nAlso short. And this."), []);
assert.match(shortAdvice(`${"word ".repeat(19)}end.`)[0]!, /20 words/);
assert.match(shortAdvice("One. Two. Three.")[0]!, /3 sentences/);
// The body leaves room for another first line. The first real drafts ran to 279 of 280, and every new line was refused
// (10 trial posts, 2026-12-22).
const bodyOf = (n: number) => `Open.\n\n${"abcd efgh. ".repeat(40).slice(0, n - 2).trimEnd().padEnd(n - 2, "x").replace(/(.{44})./g, "$1\n")}`;
assert.deepEqual(shortAdvice(bodyOf(SHORT_BODY_CHARS - 10)).filter((a) => /first line/.test(a)), []);
assert.match(shortAdvice(bodyOf(SHORT_BODY_CHARS + 5)).join(" "), /everything after the first line/i);

// First lines: five to eight formulas the finished post can carry, the format's own first.
assert.equal(READER_FORMULAS.length, 25);
assert.equal(MEASURED_SHAPES.length + HOOK_FORMULAS.length + READER_FORMULAS.length, 89);
for (const f of POST_FORMATS) for (const name of f.hooks) assert.ok(hookNamed(name), `${f.id}: ${name}`);
const plain = hooksFor(formatOf("letter")!, "To the founder adding a tier.\n\nClose the laptop.", { material: none, seed: "a", recent: [] });
assert.equal(plain.length, 8);
assert.deepEqual(plain.slice(0, 2).map((h) => h.name), formatOf("letter")!.hooks.slice(0, 2));
assert.ok(plain.every((h) => !["number", "quote", "story"].includes(h.needs)), "no number, quote or story in this post");
assert.ok(hooksFor(formatOf("tested")!, 'We sent 200 emails. One said "no".', { material: all, seed: "a", recent: [] }).some((h) => h.needs === "number"));
assert.ok(!hooksFor(formatOf("letter")!, "x", { material: none, seed: "a", recent: [formatOf("letter")!.hooks[0]!] }).some((h) => h.name === formatOf("letter")!.hooks[0]), "a formula just used rests");
assert.notDeepEqual(hooksFor(null, "x", { material: none, seed: "a", recent: [] }), hooksFor(null, "x", { material: none, seed: "b", recent: [] }), "another post sees other formulas");

console.log("formats.check: ok");
