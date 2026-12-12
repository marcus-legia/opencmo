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
export const HOOK_ILLUSTRATIONS: readonly string[] = [
  "Places to get your first 100 users:",
  "7 skills that kill AI slop:",
  "The biggest mistake in sales isn't your pitch.",
  "go to your competitor's website. add /llms.txt to the end of the URL",
  "Granola, a $1.5B company, increased monthly new users from AI search by 4,600% in JUST 7 months.",
  "You can save ~250ms on every Claude Code bash call by putting your Python hooks in one C binary.",
  "We just open-sourced our entire marketing playbook.",
  "I read this landing page once a week.",
  "your AI agent can now read & search X for $0.",
  "yeah we can handle AEO ourselves",
  "i'm begging you: stop applying on job boards. cold email founders instead.",
  "I rebuilt our website with AI and almost lost our million-dollar business.",
  "After interviewing for Research Scientist roles at DeepMind, Isomorphic, Meta and Cohere, I wrote this up.",
  "Google Antigravity System Prompt",
];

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

1. NAMED DELIVERABLE. Name the thing the post hands over, then stop.
   Needs: a deliverable the post contains in full. Fails when the post delivers an opinion instead.
   Like: "Places to get your first 100 users:"
2. COUNTED SET WITH A PAYOFF. A count, the items, and what they do for the reader.
   Needs: a real count of real items and one concrete outcome. Note: this shape sits BELOW the baseline in the
   sample. The famous examples are outliers. Use it when the material is a set, never to dress up a flat post.
   Like: "7 skills that kill AI slop:"
3. BELIEF CORRECTION. The practice people follow, then that it is the wrong one.
   Needs: the practice stated accurately and the replacement in the post. Fails when it judges the people
   instead of the practice; that is an aphorism and the code refuses it.
   Like: "The biggest mistake in sales isn't your pitch."
4. ONE INSTRUCTION. Something the reader can carry out in under a minute, imperative, no preamble.
   Needs: an action that is genuinely one step and genuinely useful.
   Like: "go to your competitor's website. add /llms.txt to the end of the URL"
5. SOMEONE ELSE'S NUMBER. A specific figure belonging to a described third party.
   Needs: the figure, its owner, and a source. Must attribute: "one team", "a founder". Never "we".
   Like: "Granola, a $1.5B company, increased new users from AI search by 4,600% in 7 months."
6. OWN MEASURED RESULT. A number this project measured itself.
   Needs: the number in the documents and the method in the post. Opening with "I did X" buys nothing on its
   own; the number has to be the surprise.
   Like: "You can save ~250ms on every Claude Code bash call by putting your Python hooks in one C binary."
7. RELEASED IT. The project opened something up or shipped something.
   Needs: the thing to exist and be reachable. Fails when there is nothing behind it.
   Like: "We just open-sourced our entire marketing playbook."
8. POINTER TO A FOUND ARTIFACT. Vouch for something outside the post, with judgment that is specific.
   Needs: the artifact reachable and the post saying what to look at in it. Fails when the judgment is a hype
   word. "This is gold" is refused; "I read it once a week" is not.
   Like: "I read this landing page once a week."
9. TOOL CAPABILITY NEWS. A tool the reader uses can now do something it could not.
   Needs: the capability real and new, and the post showing it work. Fails as a launch note dressed as news.
   Like: "your AI agent can now read & search X for $0."
10. REPORTED OBJECTION. Open on the sentence a customer or a stranger actually said, in quotes, and answer it.
   Needs: the real sentence. Shortest shape in the sample, a median of 37 characters.
   Like: "yeah we can handle AEO ourselves"
11. WASTE WARNING. Name what the reader is spending on something that does not need it.
   Needs: the cost real and the cheaper path in the post.
   Like: "i'm begging you: stop applying on job boards. cold email founders instead."
12. ADMITTED FAILURE. What this project got wrong, and what it cost.
   Needs: a real failure the founder will say out loud.
   Like: "I rebuilt our website with AI and almost lost our million-dollar business."
13. CREDENTIALED EXPERIENCE. What the writer went through that earns the rest of the post.
   Needs: the experience verifiable and specific. Longest shape in the sample, a median of 142 characters.
   Like: "After interviewing for Research Scientist roles at DeepMind, Isomorphic, Meta and Cohere, I wrote this up."
14. INSIDER ACCESS. Something normally not shown, now shown.
   Needs: it to actually not be public, and to be the founder's to share.
   Like: "Google Antigravity System Prompt"

VARIETY. This is the one rule here with evidence behind it rather than a correlation. Read <recent_hooks>:
those are this founder's last first lines. Do not reuse the shape of any of them, and vary the length too.
Authors who are saved repeatedly share no signature shape; the median one in the sample ends a hook on a
colon in 0% of their posts, and their hook lengths vary by about 21 characters. A feed of one shape reads as
machine-written however good each line is.

LENGTH. Short is how these posts tend to read, not something that earns anything on its own: the within-author
test found no effect. Keep it under 70 characters when the truth fits, and let it run when the truth needs the
room.

NEVER, each refused in code:
- A question as the first line. Worst-measured shape in the sample.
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
 * Post shapes, for the body under the hook. Unlike the hook library these are NOT measured: they come from
 * reading practitioner write-ups, so they are offered as a menu and nothing in the prompt ranks them. The
 * sample in `post_research/` carries each post's full text, so measuring these is a later job.
 */
export const POST_SHAPES = `<post_shapes note="not measured; a menu only">
Shapes the body can take. Pick the one the material is. None of these is ranked, and none is required.
- TEARDOWN. One concrete thing taken apart: 3 to 5 decisions behind it, each one sensible on its own, then
  what they add up to. Needs a system whose decisions you can actually name.
- NUMBERS, BEFORE AND AFTER. Two figures and the single variable that changed between them. Needs both
  figures from the same subject over the same period, or the comparison means nothing.
- STEPS. 4 to 7 numbered steps, each usable alone, that a reader can run today.
- COMPARISON. A against B on one criterion that matters, and which you picked.
- CORRECTION. The common practice, why it fails, what you do instead.
- WHAT WE TESTED. The test, the method in one line, and a result that was not obvious.
- NEWS TAKE. Anchor the exact story, say what it means for the reader's own situation, say what to watch.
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
  [/\?\s*$/, "The first line is a question. Measured worst of every shape: state the thing instead."],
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
