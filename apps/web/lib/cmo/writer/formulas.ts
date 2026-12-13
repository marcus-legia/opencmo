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

export type FormulaNeed = "number" | "story" | "belief" | "promise" | "name" | "action" | "quote";

/**
 * The fourteen shapes measured on 1,369 saved posts, as formulas: what each one is, what the post must already have
 * to use it, and the one real line that shows it. These are the source of truth for `HOOK_LIBRARY` and for
 * `HOOK_ILLUSTRATIONS`, so a shape is described in exactly one place (owner, 2026-12-12: the measured shapes should
 * be formulas too).
 *
 * `like` is one real person's line. 98% of the four-word sequences in the sample belong to exactly one author, so
 * `borrowedHook` refuses a line reworded from any of them: they are here to show the shape, never the wording.
 */
export type MeasuredShape = {
  /** Short name, used in the library and in what the writer reports back. */
  name: string;
  /** What the opening does. */
  pattern: string;
  /** The one thing the post must already have. */
  needs: FormulaNeed;
  /** What this shape looks like when it is used on material that cannot carry it. */
  fails?: string;
  /** What the sample says about this shape beyond the shape itself. */
  note?: string;
  /** One real line. */
  like: string;
};

export const MEASURED_SHAPES: readonly MeasuredShape[] = [
  {
    name: "NAMED DELIVERABLE",
    pattern: "Name the thing the post hands over, then stop.",
    needs: "promise",
    fails: "Fails when the post delivers an opinion instead.",
    like: "Places to get your first 100 users:",
  },
  {
    name: "COUNTED SET WITH A PAYOFF",
    pattern: "A count, the items, and what they do for the reader.",
    needs: "number",
    note: "This shape sits BELOW the baseline in the sample. The famous examples are outliers. Use it when the material is a set, never to dress up a flat post.",
    like: "7 skills that kill AI slop:",
  },
  {
    name: "BELIEF CORRECTION",
    pattern: "The practice people follow, then that it is the wrong one.",
    needs: "belief",
    fails: "Fails when it judges the people instead of the practice; that is an aphorism and the code refuses it.",
    like: "The biggest mistake in sales isn't your pitch.",
  },
  {
    name: "ONE INSTRUCTION",
    pattern: "Something the reader can carry out in under a minute, imperative, no preamble.",
    needs: "action",
    fails: "Fails when the action is not genuinely one step, or not genuinely useful.",
    like: "go to your competitor's website. add /llms.txt to the end of the URL",
  },
  {
    name: "SOMEONE ELSE'S NUMBER",
    pattern: "A specific figure belonging to a described third party.",
    needs: "number",
    note: "Must attribute: \"one team\", \"a founder\". Never \"we\".",
    like: "Granola, a $1.5B company, increased new users from AI search by 4,600% in 7 months.",
  },
  {
    name: "OWN MEASURED RESULT",
    pattern: "A number this project measured itself.",
    needs: "number",
    note: "Opening with \"I did X\" buys nothing on its own; the number has to be the surprise.",
    like: "You can save ~250ms on every Claude Code bash call by putting your Python hooks in one C binary.",
  },
  {
    name: "RELEASED IT",
    pattern: "The project opened something up or shipped something.",
    needs: "story",
    fails: "Fails when there is nothing behind it.",
    like: "We just open-sourced our entire marketing playbook.",
  },
  {
    name: "POINTER TO A FOUND ARTIFACT",
    pattern: "Vouch for something outside the post, with judgment that is specific.",
    needs: "name",
    fails: "Fails when the judgment is a hype word. \"This is gold\" is refused; \"I read it once a week\" is not.",
    like: "I read this landing page once a week.",
  },
  {
    name: "TOOL CAPABILITY NEWS",
    pattern: "A tool the reader uses can now do something it could not.",
    needs: "name",
    fails: "Fails as a launch note dressed as news.",
    like: "your AI agent can now read & search X for $0.",
  },
  {
    name: "REPORTED OBJECTION",
    pattern: "Open on the sentence a customer or a stranger actually said, in quotes, and answer it.",
    needs: "quote",
    note: "Shortest shape in the sample, a median of 37 characters.",
    like: "yeah we can handle AEO ourselves",
  },
  {
    name: "WASTE WARNING",
    pattern: "Name what the reader is spending on something that does not need it.",
    needs: "belief",
    fails: "Fails when the cost is not real, or the cheaper path is not in the post.",
    like: "i'm begging you: stop applying on job boards. cold email founders instead.",
  },
  {
    name: "ADMITTED FAILURE",
    pattern: "What this project got wrong, and what it cost.",
    needs: "story",
    fails: "Fails when it is not a failure the founder will say out loud.",
    like: "I rebuilt our website with AI and almost lost our million-dollar business.",
  },
  {
    name: "CREDENTIALED EXPERIENCE",
    pattern: "What the writer went through that earns the rest of the post.",
    needs: "story",
    note: "Longest shape in the sample, a median of 142 characters.",
    like: "After interviewing for Research Scientist roles at DeepMind, Isomorphic, Meta and Cohere, I wrote this up.",
  },
  {
    name: "INSIDER ACCESS",
    pattern: "Something normally not shown, now shown.",
    needs: "name",
    fails: "Fails when it is in fact public, or not the founder's to share.",
    like: "Google Antigravity System Prompt",
  },
] as const;

/** The measured shapes as the library lists them: number, name, what it needs, what it looks like. */
export function measuredShapesText(): string {
  return MEASURED_SHAPES.map((shape, i) => {
    const lines = [`${i + 1}. ${shape.name}. ${shape.pattern}`, `   Needs: ${NEEDS[shape.needs]}.${shape.fails ? ` ${shape.fails}` : ""}`];
    if (shape.note) lines.push(`   Note: ${shape.note}`);
    lines.push(`   Like: "${shape.like}"`);
    return lines.join("\n");
  }).join("\n");
}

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
export const NEEDS: Record<FormulaNeed, string> = {
  number: "a real count, rate, price or span of time that the post's material already gives",
  story: "something that happened, with a person, a time or an outcome in it",
  belief: "a belief these readers really hold, named plainly before it is argued with",
  promise: "a thing the reader can do or have after reading, stated exactly",
  name: "a named thing: a product, a company, a file, a method with a name",
  action: "one step the reader can carry out in under a minute, and that is worth carrying out",
  quote: "a sentence someone really said or wrote, used word for word",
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
