/**
 * Links in posts and captions (review follow-up Q8): `hasLink` and SQL `caption_check` agree on the shared cases in
 * `packages/contracts/link-cases.json`, and pgTAP 244 tests the same strings.
 *
 *     tsx lib/cmo/jobs/check-post.check.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { asksNoPitch, briefRules, checkPost, hasLink, lengthProblem } from "./check-post";

const cases = JSON.parse(readFileSync(new URL("../../../../../packages/contracts/link-cases.json", import.meta.url), "utf8")) as { refused: string[]; allowed: string[] };
const pgtap = readFileSync(new URL("../../../../../supabase/tests/244_review_followups.test.sql", import.meta.url), "utf8");

for (const text of cases.refused) assert.ok(hasLink(text), `a link: ${text}`);
for (const text of cases.allowed) assert.ok(!hasLink(text), `not a link: ${text}`);
for (const text of [...cases.refused, ...cases.allowed]) assert.ok(pgtap.includes(text.replace(/'/g, "''")), `pgTAP 244 tests "${text}" too`);

// The founder's own brief carries their facts; a planner's brief does not (2026-11-12: "$100/month" was dropped as
// invented and the writer pitched the product instead).
const docs = { avoid: [], known: new Set(["60", "1060"]), names: ["Ferreto"] };
const brief = "Founder-supplied facts, use them: a Vietnam startup builds a SaaS on $100/month. No product pitch, no invented stats.";
const post = "I am building a SaaS from Vietnam on $100/month. Every dollar has a job.";
assert.ok(checkPost(post, briefRules(docs, brief, false)).some((issue) => /says 100,/.test(issue)), "a planner's number must be in the documents");
assert.deepEqual(checkPost(post, briefRules(docs, brief, true)), [], "the founder's own number is known");
assert.ok(checkPost("Ferreto covers it for $60/month.", briefRules(docs, brief, true)).some((issue) => /no product pitch/.test(issue)), "no pitch: naming the product is refused");
assert.deepEqual(checkPost("Ferreto covers it for $60/month.", briefRules(docs, "Post about our pricing", true)), [], "without the ask, naming it is fine");
for (const ask of ["No product pitch.", "no pitch", "Don't mention Ferreto", "never pitch the product", "No promo"]) assert.ok(asksNoPitch(ask), ask);
for (const fine of ["Pitch deck lessons", "How we price it", "No invented stats"]) assert.ok(!asksNoPitch(fine), fine);

// X weighs an arrow as 2: 150 of them are 300 on X, though 150 characters by code point.
const arrows = `Steps ${"→".repeat(150)}`;
assert.ok(checkPost(arrows, briefRules(docs, brief, true), { limit: 280, platform: "X" }).some((issue) => /306 characters; X allows 280/.test(issue)),
  "X's own count decides an X post's length");
assert.ok(!checkPost(arrows, briefRules(docs, brief, true), { limit: 500, platform: "Threads" }).some((issue) => /characters/.test(issue)),
  "Threads counts characters");

// Owner, 2026-11-24: LinkedIn posts aim for 100 to 200 words; X and Threads keep their character limits only.
const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
assert.equal(lengthProblem(words(80), { id: "linkedin" }), "It is too short: 80 words; aim for 100 to 200.");
assert.equal(lengthProblem(words(150), { id: "linkedin" }), null);
assert.match(lengthProblem(words(230), { id: "linkedin" }) ?? "", /too long: 230 words/);
assert.equal(lengthProblem(words(40), { id: "x" }), null, "X has no word range");
assert.equal(lengthProblem(words(40), { id: "threads" }), null, "Threads keeps its 500 characters");

console.log("check-post.check ok");

// A number that is openly hypothetical is not a claim (owner, 2026-12-22: formats that need a number may be written
// as an example). A percentage, or a sentence about "us", still has to be in the documents.
const nothing = { avoid: [], known: new Set<string>() };
for (const fine of [
  "Say 100 people reach your signup page. Then you ask for a card.",
  "Imagine 40 people open it.",
  "You have $200 and one weekend. What do you do?",
  "If 50 strangers read your price page tonight, what do they do?",
  "100 free users who never write back, or 12 paying ones who email every day?",
]) assert.deepEqual(checkPost(fine, nothing), [], fine);
for (const claim of [
  "41 people reached that page last week.",
  "Say hello to our 400 customers.",
  "If our 400 customers agree on one thing, it is this.",
  "Did you know 73% of founders quit or pivot?",
  "Say 100 people visit.\n\nWe had 412 last week.",
]) assert.ok(checkPost(claim, nothing).some((issue) => /not in your documents/.test(issue)), claim);
