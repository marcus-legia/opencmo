/**
 * The hook library: everything about how a post opens and what shape its body takes, in one file (owner,
 * 2026-12-17: "gom nó lại thành 1 file hook"). Sixty-four openings — the fourteen measured shapes and the fifty
 * formulas — plus the seven body shapes and the code that refuses a bad first line. `formulas.ts` was merged into
 * this file; nothing imports it any more.
 *
 * Every entry here, opening or body shape, declares the MATERIAL it needs. That is the point: a formula is a
 * request for material, not a blank to fill. "I reviewed N of X, M had Y" with no counts is a lie, and a post that
 * lacks what a shape needs must take another shape.
 *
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
 * These fifty are NOT measured; the fourteen shapes below them are, on 1,369 saved posts. Where the two disagree,
 * prefer the measured ones — with one exception the owner made on 2026-12-17: **a question may open a post**.
 * Question-first was the worst-measured shape in our own sample, and it is allowed anyway, because the fifty are
 * proven across many write-ups and a question that names who it is for still earns its line. `hookIssues` no longer
 * refuses it. A question at the END of a post is allowed too since 2026-12-22 (`POST_FORMAT_PATTERNS`).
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
  // Questions, as questions (owner, 2026-12-17). A question still has to be specific and still has to be answered
  // by the post; "What if you never wrote a cold email again?" is a tease, not a question these cover.
  { pattern: "The question this group keeps asking, asked out loud and then answered.", needs: "promise" },
  { pattern: "Two options people weigh: which one, and what decides it?", needs: "belief" },
  { pattern: "Is the habit that looks productive quietly costing them?", needs: "belief" },
  { pattern: "You see this symptom: what do you ask yourself next?", needs: "promise" },
  { pattern: "What should you be able to answer before you call yourself ready?", needs: "promise" },
  { pattern: "What separates the people who get this right from the rest?", needs: "belief" },
  { pattern: "If you could fix one thing only, which one?", needs: "promise" },
  { pattern: "When is the right time to start, and why is it earlier than people think?", needs: "belief" },
  { pattern: "What is one common decision really costing?", needs: "number" },
  { pattern: "Where does this end up in a year if nothing changes?", needs: "belief" },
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

/** First lines a founder picks from on one post. SQL allows the same number (`cmo_draft_outcomes.chosen_version`). */
export const HOOKS_PER_POST = 5;

/**
 * Twenty-five more openings (owner, 2026-12-22), named so a post format can point at the ones that suit it. The kinds
 * come from an article on growing from zero on X; the words here are ours. NOT measured. `founder` ones need something
 * the founder lived or counted, which a website rarely gives.
 */
export type NamedHook = HookFormula & { name: string; founder?: true };

export const READER_FORMULAS: readonly NamedHook[] = [
  // About the reader.
  { name: "SCORE YOURSELF", pattern: "Ask how ready, clear or safe the reader's own thing is, as a stranger would judge it.", needs: "promise" },
  { name: "UNFAIR RANKING", pattern: "Call a set of familiar things the most overrated, or the most underrated, and rank them.", needs: "belief" },
  { name: "WHAT YOUR THING SAYS ABOUT YOU", pattern: "One ordinary thing the reader owns, and what it gives away about them.", needs: "belief" },
  { name: "WHICH ONE ARE YOU", pattern: "Two or three people meet the same situation; the reader is one of them.", needs: "belief" },
  { name: "SIGNS IT IS YOU", pattern: "You have done this too long if one small, exact thing has started to happen.", needs: "belief" },
  { name: "PROBABLY FINE, CHECK IT", pattern: "It is probably fine; here is how to check in a few minutes.", needs: "action" },
  { name: "TELL ME TWO SMALL THINGS", pattern: "Ask the reader for two small facts about their own week that take no thought to answer.", needs: "promise" },
  { name: "A BUDGET AND A WEEKEND", pattern: "Hand the reader a small budget and a short deadline, and ask what they would do.", needs: "promise" },
  // Opens a disagreement.
  { name: "WOULD YOU LET THEM", pattern: "Ask whether the reader would let someone do one slightly uncomfortable thing.", needs: "belief" },
  { name: "NORMAL THEN, REFUSED NOW", pattern: "What everyone put up with some years ago and nobody would today.", needs: "belief" },
  { name: "PERMISSION", pattern: "Tell the reader that skipping one thing they feel guilty about is fine.", needs: "belief" },
  { name: "LOOKS LIKE ONE THING, IS ANOTHER", pattern: "A job looks like one kind of work and is mostly another kind.", needs: "belief" },
  // Hands something over.
  { name: "SET WITH A LIMIT", pattern: "A set of things that all fit under one limit: a price, a time, a team size.", needs: "promise" },
  { name: "SPOT A BAD ONE FAST", pattern: "How to recognise a bad one of something in seconds.", needs: "promise" },
  { name: "SERIOUS THING, LIGHT TONE", pattern: "Advice about something serious, said as if it were a hobby.", needs: "promise" },
  { name: "STARTING AGAIN TOMORROW", pattern: "What I would do if I had to start this again tomorrow.", needs: "story", founder: true },
  { name: "THE ONE QUESTION I ASK", pattern: "The single question I ask every time one thing happens.", needs: "story", founder: true },
  { name: "THE ONE THING I WOULD KEEP", pattern: "The one I would keep if I had to give up all the others.", needs: "story", founder: true },
  // Something that happened.
  { name: "TWO NUMBERS THAT DISAGREE", pattern: "Two true numbers about the same thing that should not sit together.", needs: "number", founder: true },
  { name: "UNIMPRESSED WITNESS", pattern: "A real result, told through someone at home who did not care.", needs: "story", founder: true },
  { name: "THE MONTHLY BILL", pattern: "What I pay for each month, and what I would cut first.", needs: "number", founder: true },
  { name: "STOPPED FOR A WHILE", pattern: "I stopped doing one thing for a stretch of time; this is what changed.", needs: "story", founder: true },
  { name: "SMALL CHANGE BEAT THE BIG ONE", pattern: "The smallest change did more than the large one next to it.", needs: "story", founder: true },
  { name: "HOUSE RULE", pattern: "A rule we keep that surprises people from outside.", needs: "story", founder: true },
  { name: "EXPENSIVE LESSON, FREE", pattern: "The most expensive thing someone taught me for nothing.", needs: "story", founder: true },
] as const;

/** Every opening under one name; the fifty formulas have no short name, so theirs is the pattern itself. */
export const ALL_HOOKS: readonly NamedHook[] = [
  ...READER_FORMULAS,
  ...MEASURED_SHAPES.map(({ name, pattern, needs }) => ({ name, pattern, needs })),
  ...HOOK_FORMULAS.map(({ pattern, needs }) => ({ name: pattern, pattern, needs })),
];

export function hookNamed(name: string): NamedHook | undefined {
  return ALL_HOOKS.find((hook) => hook.name === name);
}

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
- Name who it is for. "Most businesses" is weak; "a two-person web agency that lives on referrals" is strong. Take the reader from the documents.
- The test: if your first line could open a post in any other industry, it is not specific enough. Rewrite it.

${HOOK_FORMULAS.map((f, i) => `${i + 1}. [${f.needs}] ${f.pattern}`).join("\n")}
</hook_formulas>`;


/**
 * The hook library: the shapes a post's first line takes, measured rather than guessed, plus the formulas
 * that are refused.
 *
 * Measured 2026-12-08 from 13,367 public X posts read through LurkAPI full-archive search, narrowed to the
 * **useful set**: author under 10,000 followers AND bookmarks greater than likes (1,369 posts, 982 authors,
 * 87 niche labels). Likes track entertainment and bookmarks track use; only 15% of small-account posts clear
 * the second test, and a hook learned from the other 85% is a hook learned from jokes. Full sample with every
 * post's metrics and link: `opencmo-internal/research/post_research/HOOKS.md`.
 *
 * **This is a menu, not a ranking, and the prompt says so.** Inside the useful set the shape barely predicts
 * anything: the five best-sampled shapes (n = 59 to 146) all land between 0.84x and 1.12x of the bookmark
 * baseline, every shape above 1.5x has n <= 31, and the four highest (3.07x to 4.11x) have n <= 8. Lift runs
 * inversely to sample size, which is what noise looks like. Two further tests killed the rules an earlier
 * version of this file carried: within a single author, the shorter-hook half of their posts beat the longer
 * half for only 27 of 53 authors (median 1.04x), and the median author in the set ends a hook on a colon in
 * 0% of their posts while 35 of 53 never do. Hook length and the colon promise are population artefacts, not
 * levers. The one rule with behavioural evidence is variety: successful authors reuse no shape, and their
 * hook lengths vary by about 21 characters.
 *
 * Fixed strings only, so the library stays inside the cached prompt prefix (`writer/prompts.ts`).
 *
 * Not a `skills/*.md` playbook on purpose: that pipeline requires `license: MIT` with a copyright line
 * because every skill there is derived from a third-party MIT source. This is our own measurement, so
 * claiming MIT would break the one guarantee that check exists to give.
 */

/** One hook per shape, quoted from the sample. Illustrations only: the copy guard below refuses reuse. */
/** One real line per measured shape. `borrowedHook` refuses a draft that rewords any of them. */
export const HOOK_ILLUSTRATIONS: readonly string[] = MEASURED_SHAPES.map((shape) => shape.like);

/**
 * The library as the writer reads it. Each shape names the material it needs, because the material is what
 * decides the shape: a project with no number cannot write shape 5, and pretending otherwise is how a draft
 * ends up inventing one.
 */
export const HOOK_LIBRARY = `<hook_library>
The first line is the only line most readers see. Its one job is to make the second line worth reading.

These fourteen shapes are what first lines look like in 1,369 posts that people saved more often than they
liked, written by 982 accounts under 10,000 followers across 87 niches. They are a MENU, not a ranking. Inside
that sample the shape barely predicts performance, so pick the shape the material already is. If the material
is none of them, write the plainest true sentence and move on; that is not a failure.

Each illustration is one real person's line. 98% of the four-word sequences in this sample belong to exactly
one author, so a line reworded from an illustration is that author's line with the words moved. Take the
shape, never the wording.

${measuredShapesText()}
VARIETY. This is the one rule here with evidence behind it rather than a correlation. Read <recent_hooks>:
those are this founder's last first lines. Do not reuse the shape of any of them, and vary the length too.
Authors who are saved repeatedly share no signature shape; the median one in the sample ends a hook on a
colon in 0% of their posts, and their hook lengths vary by about 21 characters. A feed of one shape reads as
machine-written however good each line is.

LENGTH. Short is how these posts tend to read, not something that earns anything on its own: the within-author
test found no effect. Keep it under 70 characters when the truth fits, and let it run when the truth needs the
room.

A QUESTION MAY OPEN A POST (owner, 2026-12-17). It was the worst-measured shape in this sample, so it has to be
specific and the post has to answer it; a question that only teases ("What if you never wrote a cold email
again?") is the version that failed. Nothing in code refuses it.

NEVER, each refused in code:
- Asking for the save: "bookmark this", "thank me later", "you owe me one", "save this so you don't miss out".
  It asks for the save instead of earning it, and readers forget who posted.
- Capitals for shock, and "insane", "goldmine", "wild", "HOLY" as the engine. 73 authors in the sample do this
  and it does raise bookmarks; the bookmarks come from an attached image while the line carries no
  information, and it makes every project sound the same.
- The celebrity template: a famous name plus "was asked" or "just warned". About eight accounts in the sample
  post near-identical versions of it. It is a content farm, not a voice.
- A down arrow, a thread emoji, or "thread" pointing at your own post.
</hook_library>`;

/**
 * Body shapes, for what comes under the hook. Unlike the measured openings these are NOT measured: they come from
 * reading practitioner write-ups, so they are a menu and nothing in the prompt ranks them. The sample in
 * `post_research/` carries each post's full text, so measuring them is a later job.
 *
 * Each one declares the material it needs, the way an opening does (owner, 2026-12-17). Without that a post with
 * nothing in it still picked TEARDOWN and then invented the "3 to 5 decisions" the shape asks for.
 */
export type BodyShape = {
  name: string;
  /** What the body does, in a line the writer can follow. */
  pattern: string;
  /** The one thing the post must already have to take this shape. */
  needs: FormulaNeed;
  /** What it looks like when it is used on material that cannot carry it. */
  fails?: string;
};

export const BODY_SHAPES: readonly BodyShape[] = [
  {
    name: "TEARDOWN",
    pattern: "One concrete thing taken apart: 3 to 5 decisions behind it, each sensible on its own, then what they add up to.",
    needs: "name",
    fails: "Fails without a real thing to name: the decisions then have to be invented.",
  },
  {
    name: "NUMBERS, BEFORE AND AFTER",
    pattern: "Two figures and the single variable that changed between them.",
    needs: "number",
    fails: "Fails unless both figures are the same subject over the same period.",
  },
  { name: "STEPS", pattern: "4 to 7 numbered steps, each usable alone, that a reader can run today.", needs: "action" },
  { name: "COMPARISON", pattern: "A against B on one criterion that matters, and which you picked.", needs: "name" },
  { name: "CORRECTION", pattern: "The common practice, why it fails, what you do instead.", needs: "belief" },
  { name: "WHAT WE TESTED", pattern: "The test, the method in one line, and a result that was not obvious.", needs: "number" },
] as const;

export const POST_SHAPES = `<post_shapes note="not measured; a menu only">
Shapes the body can take. Pick the one the material already is. None of these is ranked, and none is required.
Each says what the post must already have; if it does not have that, take another shape and never invent it.
${BODY_SHAPES.map((shape) => `- ${shape.name}. ${shape.pattern}\n  Needs: ${NEEDS[shape.needs]}.${shape.fails ? ` ${shape.fails}` : ""}`).join("\n")}
</post_shapes>`;

const WORDS = (text: string): string[] => text.toLowerCase().match(/[a-z0-9']+/g) ?? [];

/**
 * How much of an illustration's wording a hook has to repeat before it counts as that line reworded rather
 * than that line's shape reused.
 *
 * A consecutive-n-gram test does not work here, in either direction. At four words it refuses original hooks,
 * because the illustrations are ordinary English and sequences like "to get your first" or "we just
 * open-sourced our" belong to nobody. At six it misses the thing it is for, because "Places to get your first
 * 1000 readers:" repeats everything that matters about "Places to get your first 100 users:" while sharing no
 * six-word run. (The 2% natural-collision figure measured across the sample's 13,569 four-word sequences does
 * not transfer to a fourteen-line corpus, which is the mistake this replaces.)
 *
 * So the test is overlap of the illustration's own vocabulary: a hook that carries most of one illustration's
 * words is that illustration with the words moved, whatever the order. Taking the SHAPE always means new
 * words, so a shape reused honestly scores low.
 */
const COPY_RATIO = 0.7;
const COPY_MIN_WORDS = 5;

const ILLUSTRATION_WORDS: readonly { line: string; words: ReadonlySet<string> }[] = HOOK_ILLUSTRATIONS.map((line) => ({
  line,
  words: new Set(WORDS(line)),
}));

/**
 * The illustration a hook reuses the wording of, or null. A hit means the hook repeats at least
 * `COPY_RATIO` of that illustration's distinct words, and at least `COPY_MIN_WORDS` of them, so short hooks
 * and hooks that only share function words pass.
 */
export function borrowedHook(hook: string): string | null {
  const words = WORDS(hook);
  if (!words.length) return null;
  const mine = new Set(words);
  const exact = words.join(" ");
  for (const { line, words: theirs } of ILLUSTRATION_WORDS) {
    // An illustration shorter than COPY_MIN_WORDS cannot be caught by overlap without refusing original
    // hooks, so a word-for-word copy of one is caught on its own.
    if (WORDS(line).join(" ") === exact) return line;
    let shared = 0;
    for (const word of theirs) if (mine.has(word)) shared += 1;
    if (shared >= COPY_MIN_WORDS && shared / theirs.size >= COPY_RATIO) return line;
  }
  return null;
}

/** The formulas the library bans, as `[test, what to do instead]`. */
const HOOK_BANS: readonly [RegExp, string][] = [
  [
    /\b(?:bookmark this|save this so|thank me later|you owe me one)\b/i,
    "The first line asks for the save. Earn it: say what the post hands over.",
  ],
  [
    /\b(?:f\*{0,3}u?c?k(?:ing)?\s+(?:insane|gold|wild|nuts)|goldmine|holy\s+(?:sh|f)\w*)\b/i,
    "The first line is a shock vouch carrying no information. Say what the thing is.",
  ],
  [
    /\b(?:elon musk|karpathy|andreessen|yuval|sam altman)\b[^\n]{0,70}\b(?:was asked|cautions|just warned|just told|just dropped)\b/i,
    "This is the celebrity-quote content-farm template. Write the founder's own point.",
  ],
  [/(?:^|\s)(?:a\s+)?\u{1F9F5}|[↓\u{1F447}]|\bthread\s*(?:below)?\s*$/iu, "Cut the arrow or thread pointer at your own post."],
];

/** One line per banned formula the first line shows, each with the fix; empty when it passes. */
/**
 * A first line with nothing a reader can picture (owner, 2026-12-12: "đọc chỉ muốn lướt qua").
 *
 * Every one of the fourteen measured hooks carries at least one specific: a number, a name, a quote, something to go
 * and do, a moment, or a short denial of the obvious answer. Four drafts written from website-shaped evidence carried
 * none of those — "B2B buyers pay founders they trust", "A launch post reaches people who are skimming" — and every
 * ban in `hookIssues` passed them, because the bans only refuse bad shapes and nothing asked for a good one.
 *
 * Advice, never a gate: a general line can still be the right one, and the fix round is the place to argue about it.
 * Measured on this file's own illustrations (all fourteen pass) and on those four drafts (five of eight flagged).
 */
export function vagueHook(line: string): string | null {
  const text = line.trim();
  if (!text) return null;
  if (hookSpecificity(text) > 0) return null;
  return "The first line has nothing to picture: no number, no name, no quote, nothing to go and do, no moment. Open on the most specific thing this post has.";
}

/**
 * How much a first line gives a reader to hold on to, strongest first: 3 a number or a quote, 2 a name or a file,
 * 1 a moment, something to go and do, or a short denial, 0 nothing. Used to choose between candidate hooks.
 */
export function hookSpecificity(line: string): 0 | 1 | 2 | 3 {
  const text = line.trim();
  if (!text) return 0;
  // A number, but not the digit inside a word like "B2B" or "G2".
  if (/(?<![A-Za-z])\d/.test(text)) return 3;
  // Something quoted: a phrase the reader can hear.
  if (/["“”].+?["“”]/.test(text)) return 3;
  // A file, path or domain: "llms.txt", "/pricing", "example.io".
  if (/\/[A-Za-z]|\b[a-z0-9-]+\.(?:txt|json|com|io|ai|dev|app|js|ts|py|md|sh)\b/.test(text)) return 2;
  if (namedIn(text)) return 2;
  // A moment: something that happened at a time, or happens on a rhythm.
  if (/\b(?:just|today|yesterday|tomorrow|tonight|this morning|(?:every|once a|this|last|next) (?:day|week|month|year|morning|night))\b/i.test(text)) return 1;
  if (actionIn(text)) return 1;
  // "The biggest mistake in sales isn't your pitch": a denial works while it stays short enough to leave a gap.
  const words = text.split(/\s+/).filter(Boolean).length;
  // "isn't", "is not" and "never": a denial of the obvious answer. A bare "not" does not count, or every line that
  // ends "…, not your product" would read as a hook.
  if (words <= 9 && /\b(?:is|are|was|were|does|do|did|has|have|will|would|can)\s*n[o’']?t\b|\bnever\b|\bnobody\b|\bno one\b/i.test(text)) return 1;
  return 0;
}

const sentencesOf = (text: string) => text.split(/(?<=[.!?:])\s+/).filter(Boolean);
const tokensOf = (sentence: string) =>
  sentence.split(/\s+/).map((t) => t.replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);

/** A name: a capitalised or all-caps word that is not the word a sentence happens to start with. */
function namedIn(text: string): boolean {
  for (const sentence of sentencesOf(text)) {
    for (const token of tokensOf(sentence).slice(1)) {
      if (token === "I") continue;
      if (/^[A-Z][a-z]{2,}$/.test(token) || /^[A-Z]{2,}$/.test(token)) return true;
    }
  }
  return false;
}

/** Something to go and do, at the start of any sentence in the line. */
function actionIn(text: string): boolean {
  for (const sentence of sentencesOf(text)) {
    const first = tokensOf(sentence)[0];
    if (first && ACTIONS.has(first.toLowerCase())) return true;
  }
  return false;
}

/** Verbs that open a line by handing the reader something to do. */
const ACTIONS = new Set([
  "go", "add", "stop", "open", "write", "send", "read", "try", "use", "copy", "delete", "check", "ask", "put", "take",
  "keep", "pick", "start", "build", "make", "look", "search", "reply", "drop", "cut", "run", "post", "call", "find",
]);

export function hookIssues(text: string): string[] {
  const hook = (text.split("\n").find((line) => line.trim()) ?? "").trim();
  if (!hook) return [];
  const issues = HOOK_BANS.filter(([test]) => test.test(hook)).map(([, fix]) => fix);
  // All-capitals shock, long enough that it is not an acronym or a product name.
  if (/^[^a-z]{15,}$/.test(hook)) issues.push("The first line is in capitals for shock. Write it in sentences.");
  const borrowed = borrowedHook(hook);
  if (borrowed) issues.push(`The first line reuses four words from a library illustration ("${borrowed}"), which is one real person's line. Take the shape, write your own words.`);
  return issues;
}
