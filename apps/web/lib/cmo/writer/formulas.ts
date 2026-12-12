/**
 * Hook formulas: fifty openings grouped by the kind of material they need (owner, 2026-12-12, from an article he
 * found — "50 Hook Formulas That Stop the Scroll", Sam Farrington).
 *
 * Written here in our own words, with our own examples for a B2B SaaS founder, not copied: the article's examples are
 * written for financial advisers and a writer handed them copies them, which is the slop we refuse everywhere else.
 * Two of its ideas are the useful part and both are in the prompt below — name WHO the post is for, and the test
 * "if the line could open a post in any other industry, it is not specific enough".
 *
 * `needs` is the point. A formula is a request for material, not a blank to fill: "I reviewed N of X, M had Y" with
 * no counts is a lie, and `factIssues` refuses a number the documents do not hold. A post that lacks what a formula
 * needs must take another formula.
 *
 * These are NOT measured. `hooks.ts` holds the fourteen shapes measured on 1,369 saved posts; where the two disagree
 * the measured ones win. That is why no formula here opens on a bare question: question-first was the worst-measured
 * shape in that sample, and `hookIssues` refuses it. The question formulas are kept as the statement they imply.
 */

export type FormulaNeed = "number" | "story" | "belief" | "promise" | "name";

export type HookFormula = {
  /** What the opening does, in a line the writer can follow. */
  pattern: string;
  /** The one thing a post must already have to use it honestly. */
  needs: FormulaNeed;
};

export const HOOK_FORMULAS: readonly HookFormula[] = [
  // Data: a count, a rate, a cost. Every number must be one the documents or the story already give.
  { pattern: "I looked at N of a thing, and M of them had the same problem.", needs: "number" },
  { pattern: "A surprising share of a group does, or does not, do one thing.", needs: "number" },
  { pattern: "I tracked one number for a stretch of time, and here is what it said.", needs: "number" },
  { pattern: "Most people assume one number; the real one is different.", needs: "number" },
  { pattern: "Over the last N months, one measurable thing changed.", needs: "number" },
  { pattern: "I made N mistakes doing this; these cost the most.", needs: "number" },
  { pattern: "I tested N ways of doing it, and only one worked.", needs: "number" },
  { pattern: "A percentage of a specific group does not know one thing that costs them.", needs: "number" },
  { pattern: "One ordinary decision costs a specific group a specific amount.", needs: "number" },
  { pattern: "After N of something, the same pattern keeps showing up.", needs: "number" },
  // Story: a moment with a time, a person, or an outcome.
  { pattern: "At a named moment, one specific thing happened.", needs: "story" },
  { pattern: "A while ago I was in one state; now I am in another; here is the change.", needs: "story" },
  { pattern: "I did not expect this to happen, and it did.", needs: "story" },
  { pattern: "Someone came to me with a problem, and here is what happened next.", needs: "story" },
  { pattern: "I failed at this, and here is what it taught me.", needs: "story" },
  { pattern: "This week I found out something I had been getting wrong.", needs: "story" },
  { pattern: "Someone said one line to me and it stuck.", needs: "story" },
  { pattern: "When I moved from one way of working to another, one lesson landed.", needs: "story" },
  { pattern: "I tried it as an experiment and it worked better than it should have.", needs: "story" },
  { pattern: "One event made me see something I had been ignoring.", needs: "story" },
  // Opinion: a stated belief, then the disagreement. The belief has to be one people really hold.
  { pattern: "Most people in this job believe one thing; I think the opposite.", needs: "belief" },
  { pattern: "The thing everyone does has a cost nobody names.", needs: "belief" },
  { pattern: "Stop one common practice. Start a better one.", needs: "belief" },
  { pattern: "Everyone repeats one piece of advice; here is where it breaks.", needs: "belief" },
  { pattern: "One shift is going to change how this work is done.", needs: "belief" },
  { pattern: "Here is the part of this nobody says out loud.", needs: "belief" },
  { pattern: "This whole industry has one thing backwards.", needs: "belief" },
  { pattern: "There is a better way to do the thing everyone does the hard way.", needs: "belief" },
  { pattern: "If you are still doing it the old way, here is what it is costing you.", needs: "belief" },
  { pattern: "A practice everyone takes for granted may not be worth doing at all.", needs: "belief" },
  // The question category, written as the statement it implies: our own measurement refuses a bare question.
  { pattern: "The question this group keeps asking, answered in the first line.", needs: "promise" },
  { pattern: "Two options people weigh, and the one thing that decides between them.", needs: "belief" },
  { pattern: "A habit that looks productive and quietly costs them.", needs: "belief" },
  { pattern: "A symptom, and the question to ask yourself when you see it.", needs: "promise" },
  { pattern: "What to be able to answer before you call yourself ready.", needs: "promise" },
  { pattern: "The real difference between the people who get this right and the rest.", needs: "belief" },
  { pattern: "If you only fix one thing, fix this one.", needs: "promise" },
  { pattern: "The right time to start is earlier than people think.", needs: "belief" },
  { pattern: "What one common decision is really costing.", needs: "number" },
  { pattern: "Where this ends up in a year if nothing changes.", needs: "belief" },
  // Promise: say exactly what the reader walks away with. No mystery, no tease.
  { pattern: "How to get one outcome, in a stated amount of time.", needs: "promise" },
  { pattern: "The N steps to one outcome.", needs: "promise" },
  { pattern: "The fastest way to the outcome, without the usual obstacle.", needs: "promise" },
  { pattern: "The N mistakes people make with this, and what to do instead.", needs: "promise" },
  { pattern: "A named method for doing one thing, and how it works.", needs: "name" },
  { pattern: "Copy this thing, use it, get the result.", needs: "promise" },
  { pattern: "From one state to another in a stated time, and the change that did it.", needs: "story" },
  { pattern: "Everything that matters about one topic, in one short post.", needs: "promise" },
  { pattern: "N things that get you one specific result.", needs: "promise" },
  { pattern: "Want the outcome? Here is the one thing to do.", needs: "promise" },
] as const;

/** What each kind of material means, said once so the formulas can stay short. */
const NEEDS: Record<FormulaNeed, string> = {
  number: "a real count, rate, price or span of time that the post's material already gives",
  story: "something that happened, with a person, a time or an outcome in it",
  belief: "a belief these readers really hold, named plainly before it is argued with",
  promise: "a thing the reader can do or have after reading, stated exactly",
  name: "a named thing: a product, a company, a file, a method with a name",
};

export const HOOK_FORMULAS_BLOCK = `<hook_formulas>
Fifty openings that hold a reader, grouped by what each one needs. They are NOT measured, unlike <hook_library>; where
the two disagree, the measured shapes win.

A formula is a request for material, not a blank to fill. Each one says what the post must already have:
${(Object.keys(NEEDS) as FormulaNeed[]).map((need) => `- ${need}: ${NEEDS[need]}`).join("\n")}

If the post does not have what a formula needs, take another formula. Never invent the thing it asks for.

Two rules that matter more than the list:
- Name who it is for. "Most founders" is weak; "a solo founder who has shipped and has no users yet" is strong.
- The test: if your first line could open a post in any other industry, it is not specific enough. Rewrite it.

${HOOK_FORMULAS.map((f, i) => `${i + 1}. [${f.needs}] ${f.pattern}`).join("\n")}
</hook_formulas>`;
