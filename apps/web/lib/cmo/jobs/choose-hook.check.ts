/**
 * Choosing the first line after the post is written: what wins, and everything that is refused.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/choose-hook.check.ts
 */
import assert from "node:assert/strict";

import { profileOf } from "../platforms";
import { HOOK_FORMULAS, HOOK_FORMULAS_BLOCK, HOOK_ILLUSTRATIONS, MEASURED_SHAPES, NEEDS } from "../writer/hooks";
import { bestHook, fakeHooks, HOOK_SYSTEM, HOOKS_PER_VERSION, withHook, type HookCandidate } from "./choose-hook";
import type { CheckRules } from "./check-post";

const x = profileOf("x")!;
const rules: CheckRules = { avoid: ["revolutionary"], known: new Set(["12", "120"]), names: ["Paylane"] };
const post = "Cold email is mostly a list problem.\n\nWrite to people who said the thing out loud, and the reply rate looks different.";
/** A candidate as the writer reports it: the line, and the formula it says it used. */
const c = (line: string, formula = "BELIEF CORRECTION"): HookCandidate => ({ formula, line });
const line = (got: HookCandidate | null) => got?.line ?? null;

// The hook goes in front and the post keeps every word it had (owner, 2026-12-13).
assert.equal(withHook(post, "About 12 emails get one reply."), `About 12 emails get one reply.\n\n${post}`);
assert.equal(withHook("\n\nFirst.\nSecond.", "New."), "\n\nNew.\n\nFirst.\nSecond.", "leading blank lines stay where they are");
assert.equal(withHook("", "New."), "", "nothing to open");

// The most specific candidate wins: a number beats a name, a name beats a moment.
assert.equal(
  line(bestHook(post, [c("This week I rewrote our outreach."), c("Stripe does it on their pricing page, and so can you."), c("About 12 emails get one reply.")], x, rules)),
  "About 12 emails get one reply.",
);
assert.equal(line(bestHook(post, [c("This week I rewrote our outreach."), c("A reply came from the pricing page at Stripe.")], x, rules)), "A reply came from the pricing page at Stripe.");
// Of two equally specific lines, the shorter one gets read.
assert.equal(line(bestHook(post, [c("About 12 emails get one reply."), c("On average it takes about 12 emails before one person replies to us.")], x, rules)), "About 12 emails get one reply.");

// Everything that is refused.
// A question may open a post (owner, 2026-12-17): the form itself is no longer refused.
assert.equal(
  line(bestHook(post, [c("What does one reply cost in emails? About 12.", "OWN MEASURED RESULT")], x, rules)),
  "What does one reply cost in emails? About 12.",
);
// What refuses a question is what refuses any line, not the question mark: this one repeats the line under it.
assert.equal(bestHook(post, [c("What if cold email were a list problem?")], x, rules), null, "a line that repeats the post's own opening is refused");
assert.equal(bestHook(post, [c("If you write cold email, bookmark this.")], x, rules), null, "asking for the save is banned");
assert.equal(bestHook(post, [c(HOOK_ILLUSTRATIONS[0]!)], x, rules), null, "one real person's line reworded is refused");
assert.equal(bestHook(post, [c("We send 4,000 emails a month.")], x, rules), null, "a number the documents do not have is refused");
assert.equal(bestHook(post, [c("Paylane sends 12 of them for you.")], x, { ...rules, noProduct: true }), null, "the post's own rules still apply once the line is swapped in");
// One four-hundred-character word is inside the twenty-word cap, so the character cap is what refuses it. Until
// 2026-12-13 this passed for the wrong reason: the line scored zero, and a zero could not beat the draft's own line.
assert.equal(bestHook(post, [c("x".repeat(400))], x, rules), null, "a line longer than a first line has any business being");
assert.equal(bestHook(post, [c(`${"word ".repeat(39)}12`)], x, rules), null, "and the word cap still refuses a paragraph");
assert.equal(bestHook(post, [c("   "), c("")], x, rules), null, "empty candidates are not candidates");

// Three drafts of 2026-12-12 opened with a line the next line then repeated, and ran to a paragraph. Both refused.
assert.equal(bestHook(post, [c("Cold email is mostly a list problem, really.")], x, rules), null, "a line the post's own next line already says");
assert.equal(
  bestHook(post, [c("About 12 emails get one reply, which is the number I use when I size a list before I write a single word of it today.")], x, rules),
  null,
  "past twenty words it is a paragraph, not a first line",
);

// The two rules that made this step a no-op are gone (owner, 2026-12-13): on production they left 4 of 18 versions
// with a chosen hook, and the other 14 kept a line the writer picked before it knew what the post would say.
// Nothing is removed any more, so a post whose own opening leans on the line above it still gets its hook.
const leaning = "Founders rewrite the copy again.\n\nThey write to people who never said they had the problem.";
assert.equal(line(bestHook(leaning, [c("About 12 emails get one reply.")], x, rules)), "About 12 emails get one reply.",
  "the draft's opening stays under the hook, so its pronouns still point at it");

// And a draft that already opens sharply still gets one: the hook is added, not traded for what was there.
const sharp = "About 12 emails get one reply.\n\nSo I size the list first.";
assert.equal(line(bestHook(sharp, [c("Cold email is a list problem.")], x, rules)), "Cold email is a list problem.",
  "no line has to beat the draft's own opening now");
assert.equal(withHook(sharp, "Cold email is a list problem."), `Cold email is a list problem.\n\n${sharp}`, "and the sharp line is still in the post");

// Two versions of one card must not open the same way.
const taken = new Set(["about 12 emails get one reply."]);
assert.equal(bestHook(post, [c("About 12 emails get one reply.")], x, rules, taken), null, "a line another version took is not offered again");

// A formula is a request for material: claiming one and not showing it is the formula used as decoration.
assert.equal(bestHook(post, [c("Most people get the list wrong.", "OWN MEASURED RESULT")], x, rules), null, "a number formula with no number");
assert.equal(bestHook(post, [c("A founder told me it was the list.", "REPORTED OBJECTION")], x, rules), null, "a quote formula with nothing quoted");
assert.equal(line(bestHook(post, [c('A founder told me "it is the list, not the copy".', "REPORTED OBJECTION")], x, rules)), 'A founder told me "it is the list, not the copy".');
// Two versions of one card never take the same shape.
assert.equal(bestHook(post, [c("About 12 emails get one reply.", "OWN MEASURED RESULT")], x, rules, new Set(), new Set(["OWN MEASURED RESULT"])), null);
// The shape comes back by its own name, however the writer wrote it.
assert.equal(bestHook(post, [c("About 12 emails get one reply.", "6. own measured result")], x, rules)?.formula, "OWN MEASURED RESULT");

// The measured shapes are formulas too (2026-12-12): one source for the library, the illustrations and the picker.
assert.equal(MEASURED_SHAPES.length, 14);
assert.ok(MEASURED_SHAPES.every((shape) => shape.name && shape.pattern && shape.like && NEEDS[shape.needs]));
assert.equal(new Set(MEASURED_SHAPES.map((s) => s.name)).size, 14, "no two shapes share a name");
assert.deepEqual(HOOK_ILLUSTRATIONS, MEASURED_SHAPES.map((s) => s.like), "the illustrations are the shapes' own lines");

// The library the model reads, and the CI stand-in.
assert.equal(HOOK_FORMULAS.length, 50);
assert.match(HOOK_FORMULAS_BLOCK, /could open a post in any other industry/, "the test that decides a hook is in the prompt");
assert.match(HOOK_FORMULAS_BLOCK, /Name who it is for/);
assert.match(HOOK_SYSTEM, /<hook_formulas>/);
assert.ok(!/no question as the first line/i.test(HOOK_SYSTEM), "the picker allows the question openings the library lists (owner, 2026-12-17)");
assert.match(HOOK_SYSTEM, /<hook_library>/, "the measured shapes come with the formulas");
assert.ok(HOOK_FORMULAS.every((f) => f.pattern.length > 20 && f.needs), "every formula says what it needs");
assert.ok(!/\bRoth\b|\badvisor\b|\bretirement\b/i.test(HOOK_FORMULAS_BLOCK), "written for this product's readers, not copied from the article's niche");
const fake = fakeHooks([post]);
assert.equal(fake.hooks[0]!.index, 0);
assert.ok(fake.hooks[0]!.lines.length >= 1 && HOOKS_PER_VERSION >= fake.hooks[0]!.lines.length);
// The stand-in offers the draft's own line and nothing better, so a fake run's text is what it was before this step.
assert.equal(fake.hooks[0]!.lines[0]!.line, "Cold email is mostly a list problem.");
assert.equal(bestHook(post, fake.hooks[0]!.lines, x, rules), null, "a fake run never swaps a line");

console.log("choose-hook.check: ok");
