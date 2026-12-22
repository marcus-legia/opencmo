/**
 * The five first lines written after the post: they take the place of its first line, and everything that is refused.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/choose-hook.check.ts
 */
import assert from "node:assert/strict";

import { profileOf, SHORT_PROFILE } from "../platforms";
import { HOOK_ILLUSTRATIONS, hookNamed, type NamedHook } from "../writer/hooks";
import type { CheckRules } from "./check-post";
import { goodHooks, HOOK_SYSTEM, HOOKS_PER_POST, hooksPrompt, versionsOf, withHook } from "./choose-hook";

const x = profileOf("x")!;
const rules: CheckRules = { avoid: ["revolutionary"], known: new Set(["12", "120"]), names: ["Paylane"] };
const post = "Cold email is mostly a list problem.\n\nWrite to people who said the thing out loud, and the reply rate looks different.";
const offered = ["BELIEF CORRECTION", "OWN MEASURED RESULT", "REPORTED OBJECTION", "PERMISSION", "SIGNS IT IS YOU", "WASTE WARNING"].map((n) => hookNamed(n)!) as NamedHook[];
/** One line with the number of the formula it says it used, 1 the first. */
const c = (line: string, formula = 1) => ({ line, formula });
const lines = (candidates: { line: string; formula: number }[], text = post, r = rules) => goodHooks(text, candidates, offered, x, r).map((h) => h.line);

// The hook takes the first line's place and the rest of the post keeps every word it had (owner, 2026-12-22).
assert.equal(withHook(post, "About 12 emails get one reply."), "About 12 emails get one reply.\n\nWrite to people who said the thing out loud, and the reply rate looks different.");
assert.equal(withHook("\n\nFirst.\nSecond.", " New. "), "New.\nSecond.");
assert.equal(withHook("Only line.", "New."), "New.");

// Five lines, five formulas; the most concrete first, and a formula or an opening is used once.
assert.equal(HOOKS_PER_POST, 5);
assert.deepEqual(
  goodHooks(post, [c("This week I rewrote our outreach."), c("About 12 emails get one reply.", 2), c("Stripe writes to people who asked.", 2), c("It is fine to send fewer.", 4)], offered, x, rules),
  [
    { line: "About 12 emails get one reply.", formula: "OWN MEASURED RESULT" },
    { line: "This week I rewrote our outreach.", formula: "BELIEF CORRECTION" },
    { line: "It is fine to send fewer.", formula: "PERMISSION" },
  ],
);
assert.equal(lines([c("Your list went stale.", 1), c("Your list went stale.", 4)]).length, 1, "the same line twice is one line");
assert.equal(goodHooks(post, [c("Your list went stale.", 99)], offered, x, rules)[0]?.formula, "", "a number that names no formula keeps the line");

// Everything that is refused.
assert.deepEqual(lines([c("If you write cold email, bookmark this.")]), [], "asking for the save");
assert.deepEqual(lines([c(HOOK_ILLUSTRATIONS[0]!)]), [], "one real person's line");
assert.deepEqual(lines([c("We send 4,000 emails a month.")]), [], "a number nobody gave");
assert.deepEqual(lines([c("Paylane sends 12 of them for you.")], post, { ...rules, noProduct: true }), [], "the post's own rules hold for the new line");
assert.deepEqual(lines([c("x".repeat(400)), c(`${"word ".repeat(39)}12`), c("  "), c("")]), [], "a paragraph or nothing");
assert.deepEqual(lines([c("Write to people who said the thing out loud.")]), [], "what the next line already says");
assert.deepEqual(lines([c("Most people get the list wrong.", 2)]), [], "a number formula with no number");
assert.deepEqual(lines([c("A founder told me it was the list.", 3)]), [], "a quote formula with nothing quoted");
assert.deepEqual(lines([c("Two lines.\nNot one.")]), ["Two lines. Not one."], "a line stays one line");
// The first line of the draft may come back sharper: it is the line being replaced, so it is not a repeat.
assert.deepEqual(lines([c("What does one reply cost in emails? About 12.", 2)]), ["What does one reply cost in emails? About 12."], "a question may open a post");
const full = `Short start.\n\n${"a".repeat(262)}`;
assert.deepEqual(goodHooks(full, [c("This one makes the post too long."), c("Fits today.", 4)], offered, SHORT_PROFILE, rules).map((h) => h.line), ["Fits today."], "the platform's limit counts the whole post");

// The card's versions: the post as written is the one picked at first, then up to four new first lines (owner, 2026-12-22).
assert.deepEqual(versionsOf("A.\n\nB.", [{ line: "One.", formula: "PERMISSION" }]), { texts: ["A.\n\nB.", "One.\n\nB."], hooks: ["", "PERMISSION"] });
assert.deepEqual(versionsOf("A.\n\nB.", []), { texts: ["A.\n\nB."], hooks: [""] }, "no line survived: the post as written");
assert.equal(versionsOf("A.\n\nB.", ["1", "2", "3", "4", "5"].map((n) => ({ line: `L${n}.`, formula: n }))).texts.join("|"), "A.\n\nB.|L1.\n\nB.|L2.\n\nB.|L3.\n\nB.|L4.\n\nB.");

// What Opus reads: the finished post and the formulas it may use, numbered. Never a score, never an edit.
const prompt = hooksPrompt(SHORT_PROFILE, "Hello <b>.", offered, ["An old line"], "");
assert.match(prompt, /<post>\nHello &lt;b&gt;\.\n<\/post>|<post>\nHello [^<]+\n<\/post>/);
assert.match(prompt, /1\. BELIEF CORRECTION/);
assert.match(prompt, /An old line/);
// The writer is told what fits: the limit less every line that stays.
assert.match(hooksPrompt(SHORT_PROFILE, `First.\n\n${"b".repeat(200)}`, offered, [], ""), /about 70 characters/);
assert.match(hooksPrompt(profileOf("linkedin")!, "First.\n\nRest.", offered, [], ""), /about 70 characters/);
assert.match(hooksPrompt(SHORT_PROFILE, `First.\n\n${"b".repeat(218)}`, offered, [], ""), /at most 60 characters/, "a full post leaves less");
assert.equal(lines([c(`${"word ".repeat(16)}end.`)]).length, 0, "85 characters is too long for a first line");
assert.equal(lines([c(`${"words ".repeat(12)}end.`)]).length, 1, "76 is not");
assert.match(HOOK_SYSTEM, /tired stranger/);
assert.ok(!/\bscore\b|\brewrite the post\b/i.test(HOOK_SYSTEM));

console.log("choose-hook.check: ok");
