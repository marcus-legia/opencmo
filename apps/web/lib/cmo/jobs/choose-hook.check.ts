/**
 * Choosing the first line after the post is written: what wins, and everything that is refused.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/choose-hook.check.ts
 */
import assert from "node:assert/strict";

import { profileOf } from "../platforms";
import { HOOK_FORMULAS, HOOK_FORMULAS_BLOCK } from "../writer/formulas";
import { HOOK_ILLUSTRATIONS } from "../writer/hooks";
import { bestHook, fakeHooks, HOOK_SYSTEM, HOOKS_PER_VERSION, withHook } from "./choose-hook";
import type { CheckRules } from "./check-post";

const x = profileOf("x")!;
const rules: CheckRules = { avoid: ["revolutionary"], known: new Set(["12", "120"]), names: ["Paylane"] };
const post = "Cold email is mostly a list problem.\n\nWrite to people who said the thing out loud, and the reply rate looks different.";

// The swap touches the first line and nothing else.
assert.equal(withHook(post, "About 12 emails get one reply."), "About 12 emails get one reply.\n\nWrite to people who said the thing out loud, and the reply rate looks different.");
assert.equal(withHook("\n\nFirst.\nSecond.", "New."), "\n\nNew.\nSecond.", "leading blank lines stay where they are");
assert.equal(withHook("", "New."), "", "nothing to replace");

// The most specific candidate wins: a number beats a name, a name beats a moment.
assert.equal(
  bestHook(post, ["This week I rewrote our outreach.", "Stripe does it on their pricing page, and so can you.", "About 12 emails get one reply."], x, rules),
  "About 12 emails get one reply.",
);
assert.equal(bestHook(post, ["This week I rewrote our outreach.", "A reply came from the pricing page at Stripe."], x, rules), "A reply came from the pricing page at Stripe.");
// Of two equally specific lines, the shorter one gets read.
assert.equal(bestHook(post, ["About 12 emails get one reply.", "On average it takes about 12 emails before one person replies to us."], x, rules), "About 12 emails get one reply.");

// Everything that is refused.
assert.equal(bestHook(post, ["What if cold email were a list problem?"], x, rules), null, "a question first line is banned");
assert.equal(bestHook(post, ["If you write cold email, bookmark this."], x, rules), null, "asking for the save is banned");
assert.equal(bestHook(post, [HOOK_ILLUSTRATIONS[0]!], x, rules), null, "one real person's line reworded is refused");
assert.equal(bestHook(post, ["We send 4,000 emails a month."], x, rules), null, "a number the documents do not have is refused");
assert.equal(bestHook(post, ["Paylane sends 12 of them for you."], x, { ...rules, noProduct: true }), null, "the post's own rules still apply once the line is swapped in");
assert.equal(bestHook(post, ["x".repeat(400)], x, rules), null, "over the platform's limit once swapped in");
assert.equal(bestHook(post, ["   ", ""], x, rules), null, "empty candidates are not candidates");

// Three drafts of 2026-12-12 opened with a line the next line then repeated, and ran to a paragraph. Both refused.
assert.equal(bestHook(post, ["Cold email is mostly a list problem, really."], x, rules), null, "a line the post's own next line already says");
assert.equal(
  bestHook(post, ["About 12 emails get one reply, which is the number I use when I size a list before I write a single word of it today."], x, rules),
  null,
  "past twenty words it is a paragraph, not a first line",
);

// A second line that leans on the first for its subject: leave the first line alone.
const leaning = "Founders rewrite the copy again.\n\nThey write to people who never said they had the problem.";
assert.equal(bestHook(leaning, ["About 12 emails get one reply."], x, rules), null, "\"They\" would point at nobody");

// Nothing better than what the draft already had: keep it.
const sharp = "About 12 emails get one reply.\n\nSo I size the list first.";
assert.equal(bestHook(sharp, ["Cold email is a list problem."], x, rules), null, "a vaguer line never replaces a sharper one");

// Two versions of one card must not open the same way.
const taken = new Set(["about 12 emails get one reply."]);
assert.equal(bestHook(post, ["About 12 emails get one reply."], x, rules, taken), null, "a line another version took is not offered again");

// The library the model reads, and the CI stand-in.
assert.equal(HOOK_FORMULAS.length, 50);
assert.match(HOOK_FORMULAS_BLOCK, /could open a post in any other industry/, "the test that decides a hook is in the prompt");
assert.match(HOOK_FORMULAS_BLOCK, /Name who it is for/);
assert.match(HOOK_SYSTEM, /<hook_formulas>/);
assert.match(HOOK_SYSTEM, /<hook_library>/, "the measured shapes come with the formulas");
assert.ok(HOOK_FORMULAS.every((f) => f.pattern.length > 20 && f.needs), "every formula says what it needs");
assert.ok(!/\bRoth\b|\badvisor\b|\bretirement\b/i.test(HOOK_FORMULAS_BLOCK), "written for this product's readers, not copied from the article's niche");
const fake = fakeHooks([post]);
assert.equal(fake.hooks[0]!.index, 0);
assert.ok(fake.hooks[0]!.lines.length >= 1 && HOOKS_PER_VERSION >= fake.hooks[0]!.lines.length);

console.log("choose-hook.check: ok");
