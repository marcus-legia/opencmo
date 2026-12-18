/**
 * The hook library's guards: the banned formulas, and the four-gram copy check that keeps a draft from
 * rewording one real person's line.
 *
 *   npx tsx lib/cmo/writer/hooks.check.ts
 */
import assert from "node:assert/strict";

import { BODY_SHAPES, borrowedHook, HOOK_FORMULAS, HOOK_ILLUSTRATIONS, HOOK_LIBRARY, hookIssues, MEASURED_SHAPES, POST_SHAPES, vagueHook } from "./hooks";

// The library reaches the model as one fixed block, so it has to be self-describing.
assert.match(HOOK_LIBRARY, /^<hook_library>/);
assert.match(HOOK_LIBRARY, /<\/hook_library>$/);
assert.match(HOOK_LIBRARY, /MENU, not a ranking/, "the prompt must say the shapes are not ranked");
assert.match(HOOK_LIBRARY, /<recent_hooks>/, "the variety rule must name the block it reads");
assert.match(POST_SHAPES, /not measured/, "post shapes must be marked as unmeasured");
assert.equal(HOOK_ILLUSTRATIONS.length, 14, "one illustration per shape");
for (const line of HOOK_ILLUSTRATIONS) assert.ok(HOOK_LIBRARY.includes(line.slice(0, 30)), `illustration missing from the library text: ${line}`);

// A question may open a post (owner, 2026-12-17). It measured worst of every shape in this sample and is allowed
// anyway, so nothing in code refuses it; the library text carries the warning instead.
assert.deepEqual(hookIssues("What if you never wrote a cold email again?").length, 0);
assert.deepEqual(hookIssues("What is one common decision really costing?").length, 0);
assert.equal(hookIssues("We stopped sending drafts to a scheduler.").length, 0);
assert.match(HOOK_LIBRARY, /A QUESTION MAY OPEN A POST/, "the library says a question is allowed");
// The rule for a question at the END of a post is a different one and still stands (NO_AI_SLOP: reply bait).
assert.ok(!/question as the first line/i.test(HOOK_LIBRARY), "the old refusal is gone from the prompt too");

// Every body shape asks for its material, the way an opening does (2026-12-17).
assert.equal(BODY_SHAPES.length, 7);
assert.ok(BODY_SHAPES.every((shape) => shape.pattern.length > 20 && shape.needs), "every body shape says what it needs");
for (const shape of BODY_SHAPES) assert.ok(POST_SHAPES.includes(shape.name), `body shape missing from the prompt: ${shape.name}`);
assert.match(POST_SHAPES, /never invent it/, "the prompt says a shape without its material is not filled in");

// One file holds the whole library now: the sixty-four openings and the seven body shapes (2026-12-17).
assert.equal(MEASURED_SHAPES.length, 14);
assert.equal(HOOK_FORMULAS.length, 50);
assert.equal(HOOK_ILLUSTRATIONS.length, MEASURED_SHAPES.length);

// Asking for the save instead of earning it.
assert.match(hookIssues("If you write cold email, bookmark this.")[0] ?? "", /asks for the save/);
assert.match(hookIssues("Here is the whole sequence. thank me later")[0] ?? "", /asks for the save/);

// Shock vouches that carry no information.
assert.match(hookIssues("this is f*cking insane")[0] ?? "", /shock vouch/);
assert.match(hookIssues("This Reddit thread is a goldmine")[0] ?? "", /shock vouch/);
assert.match(hookIssues("HOLY SH*T look at this")[0] ?? "", /shock vouch/);

// The celebrity-quote content farm: about eight accounts in the sample post near-identical versions.
assert.match(hookIssues("Elon Musk was asked how a 20-year-old avoids being left behind.")[0] ?? "", /content-farm/);
// A famous name without the farm's verb is a normal subject, not the template.
assert.equal(hookIssues("Elon Musk pays $0 for this.").length, 0);

// Pointers at your own post.
assert.match(hookIssues("The whole playbook, in a thread")[0] ?? "", /arrow or thread/);
assert.match(hookIssues("Everything we learned \u{1F447}")[0] ?? "", /arrow or thread/);
// "thread" about someone else's thread, mid-sentence, is the subject and stays allowed.
assert.equal(hookIssues("This thread in r/SaaS changed how we price.").length, 0);

// Capitals long enough not to be an acronym or a product name.
assert.match(hookIssues("STOP CLIPPING VIDEOS MANUALLY NOW")[0] ?? "", /capitals/);
assert.equal(hookIssues("AI ENGINEER").length, 0, "a short all-caps name is not shock");

// The copy guard: a hook that carries most of one illustration's vocabulary is that line reworded.
assert.ok(borrowedHook("Places to get your first 1000 readers:"), "an illustration with two words swapped is reuse");
assert.ok(borrowedHook("Where to get your first 100 users:"), "the same line with one word changed is reuse");
assert.ok(borrowedHook("your first 100 users, and the places to get them:"), "reordering the same words is still reuse");
assert.equal(borrowedHook("Where our first ten customers came from:"), null, "a different line of our own passes");

// Original hooks that only share ordinary English must pass. A four-gram guard refused all three of these,
// which is why the test is vocabulary overlap instead.
assert.equal(borrowedHook("Three things to get your first reply:"), null, "shares only \"to get your first\"");
assert.equal(borrowedHook("We just open-sourced our pricing model."), null, "shares only \"we just open-sourced our\"");
assert.equal(borrowedHook("What we learned at the end of the url wars"), null, "shares only \"the end of the url\"");
// Taking the shape means new words, so every shape stays usable.
assert.equal(borrowedHook("Alerts we delete by default:"), null, "shape 1 with our own words");
assert.equal(borrowedHook("Deload week, by our numbers:"), null, "shape 1 in another project's material");
// Every illustration flags itself, including the short ones, which are caught word for word.
for (const line of HOOK_ILLUSTRATIONS) assert.equal(borrowedHook(line), line, `an illustration must flag itself: ${line}`);
assert.equal(borrowedHook("Google Antigravity System Prompt"), "Google Antigravity System Prompt", "a four-word illustration is caught word for word");
assert.equal(borrowedHook("Google Antigravity's own system prompt, annotated"), null, "the same subject in our own words passes");
assert.match(hookIssues("Places to get your first 1000 readers:")[0] ?? "", /one real person's line/);

// A hook with fewer than four words cannot collide, and must not be refused for it.
assert.equal(borrowedHook("Deload week:"), null);
assert.equal(hookIssues("Deload week:").length, 0);

// The guard reads the first non-empty line, not the whole post.
assert.equal(hookIssues("A plain first line.\n\nbookmark this").length, 0, "only the first line is a hook");
assert.equal(hookIssues("\n\nthis is f*cking insane\n\nbody").length, 1, "leading blank lines are skipped");

// A first line with nothing to picture (owner, 2026-12-12). Every measured hook carries a specific, so none is
// flagged; the drafts that read as "scroll past" are. Advice, so a false flag only costs a fix round.
for (const line of HOOK_ILLUSTRATIONS) assert.equal(vagueHook(line), null, `a measured hook is never vague: ${line}`);
for (const dull of [
  "Buyers who would pay you are often talking about their problem, not your product.",
  "A launch post reaches people who are skimming for a reason to scroll on.",
  "Writing a week of posts by hand takes about an afternoon.",
  "B2B buyers pay founders they trust.",
]) {
  assert.match(vagueHook(dull) ?? "", /nothing to picture/, `a general truth is flagged: ${dull}`);
}
// What counts as a specific, one kind at a time.
assert.equal(vagueHook("We replied to 40 threads last month."), null, "a number");
assert.equal(vagueHook("Their pricing page does what Stripe does."), null, "a name");
// Known blind spot: a name the line happens to start with reads like any capitalised first word, so it is flagged.
// It costs one note in the fix round and nothing else, which is cheaper than guessing at a list of common openers.
assert.ok(vagueHook("Stripe does this on their pricing page."), "a name in first position is not seen");
assert.equal(vagueHook("Go and read your own onboarding email."), null, "something to go and do");
assert.equal(vagueHook("We shipped it just before the weekend."), null, "a moment");
assert.equal(vagueHook("The hard part is not the writing."), null, "a short denial leaves a gap");
assert.equal(vagueHook('They wrote "I keep losing leads" in the thread.'), null, "a quote");
assert.ok(vagueHook("The hard part of all of this is not the writing but the deciding."), "a denial that explains itself leaves no gap");
assert.equal(vagueHook(""), null, "an empty line is the draft's problem, not the hook check's");

console.log("hooks.check: ok");
