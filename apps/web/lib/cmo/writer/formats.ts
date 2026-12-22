/**
 * The post formats (owner, 2026-12-22): how a whole post is built, first line included. A post takes one format and
 * the writer follows it; nothing in the checks refuses a post for having the shape of its format.
 *
 * Twenty-eight of the owner's thirty-five (`opencmo-internal/docs/cmo/agent-post/cac-format-post.md`). Left out: news,
 * X threads and the Reddit post, which has its own writer, and four that build on a post that already did well.
 *
 * Each format says what MATERIAL it needs, and code offers only the ones today's material can carry: a founder with
 * only a website is never asked for a story that did not happen. The examples are ours and every fact in them is made
 * up, which the prompt says; `copiedExample` refuses a draft that repeats a line of one.
 */

import { escapeForTag } from "../untrusted";
import { ALL_HOOKS, hookNamed, type NamedHook } from "./hooks";

/** What a post has to work with today. */
export type Material = {
  /** A number the founder or the documents give. */
  number: boolean;
  /** Something the founder did, saw or decided, in their own words. */
  founder: boolean;
  /** Real conversations from the Library. */
  people: boolean;
  /** A list this founder already published. */
  pastList: boolean;
};

export type PostFormat = {
  id: string;
  name: string;
  /** What each part of the post does, in order. */
  frame: string;
  when: string;
  needs: readonly (keyof Material)[];
  /** Also holds up as a longer post (LinkedIn, Facebook). */
  long?: true;
  /** The openings that suit it, by name (`hookNamed`), best first. */
  hooks: readonly string[];
  /** Ours, at the short length. People, numbers and events are made up. */
  example: string;
};

export const POST_FORMATS: readonly PostFormat[] = [
  {
    id: "intro",
    name: "Four-line intro",
    frame: "One number about you. What you are. What you are building, with its odd detail kept in. Who you want to meet. One line each.",
    when: "The account is small, or there is a new milestone to introduce yourself with.",
    needs: ["founder"],
    hooks: ["CREDENTIALED EXPERIENCE", "STARTING AGAIN TOMORROW"],
    example: "I'm 31\n\nSolo founder, second try\n\nBuilding invoicing for people who hate invoicing\n\nLooking to meet founders still doing their own support",
  },
  {
    id: "connect",
    name: "Meet people like you",
    frame: "One or two lines about you. Invite exactly the kind of person you want to know. Ask what they are working on.",
    when: "The founder wants their first few peers.",
    needs: ["founder"],
    hooks: ["SIGNS IT IS YOU", "TELL ME TWO SMALL THINGS"],
    example: "Building a B2B tool alone. Still answering support at midnight.\n\nIf you're doing the same, let's connect. What are you building this month?",
  },
  {
    id: "save_list",
    name: "List worth saving",
    frame: "Name the list and its limit. One thing to do per item, 4 to 6 items, one of them arguable. Ask what is missing.",
    when: "There are at least four things the reader can do this week.",
    needs: [],
    hooks: ["SET WITH A LIMIT", "NORMAL THEN, REFUSED NOW", "NAMED DELIVERABLE", "STARTING AGAIN TOMORROW"],
    example: "Before you pay for a single ad:\n\n1. Answer ten threads about your problem.\n2. Email every trial that went quiet.\n3. Put the price on the page.\n4. Skip the launch video. Nobody asked for it.\n\nFounders, what would you add?",
  },
  {
    id: "ranking",
    name: "Ranking",
    frame: "Say most overrated or most underrated. The items in order, with something people like where they do not expect it. Ask which one is wrong.",
    when: "The field has several tools, channels or habits to rank.",
    needs: [],
    hooks: ["UNFAIR RANKING", "BELIEF CORRECTION"],
    example: "The most overrated launch channels, ranked.\n\n1. Product Hunt with no audience\n2. A waitlist you never email\n3. A newsletter nobody asked for\n4. Ads before the page converts\n\nWhich one did I get wrong?",
  },
  {
    id: "two_options",
    name: "Two options",
    frame: "One question, A or B, where either choice costs something. Nothing after it.",
    when: "The reader really does weigh these two.",
    needs: [],
    hooks: ["A BUDGET AND A WEEKEND", "WOULD YOU LET THEM", "WHICH ONE ARE YOU"],
    example: "100 free users who never write back, or 5 paying ones who email you every day?",
  },
  {
    id: "tiny_story",
    name: "Tiny story with dialogue",
    frame: "One person, one scene. Two to four short spoken lines. What you did afterwards. No moral.",
    when: "There is a real scene to tell.",
    needs: ["founder"],
    hooks: ["UNIMPRESSED WITNESS", "REPORTED OBJECTION", "EXPENSIVE LESSON, FREE"],
    example: "My sister opened my pricing page.\n\n\"Which one do I buy?\"\n\n\"The middle one.\"\n\n\"Then why are there three?\"\n\nI deleted two plans that night.",
  },
  {
    id: "scene_question",
    name: "Scene with numbers, then a question",
    frame: "Two numbers that pull against each other. Why. One more detail. Ask the reader for their own version. With no real number, write it as an example the reader can see is one (\"Say 100 people…\").",
    when: "Everyone reading has been through it.",
    needs: [],
    hooks: ["TWO NUMBERS THAT DISAGREE", "PROBABLY FINE, CHECK IT", "SCORE YOURSELF", "OWN MEASURED RESULT"],
    example: "Say 100 people reach your signup page.\n\nIt asks for a card. It never says what happens on day 15.\n\nMost of them close the tab to think about it.\n\nWhat was the last signup form you gave up on?",
  },
  {
    id: "price_breakdown",
    name: "Cost breakdown",
    frame: "What the whole thing is. One line per cost. The one you would cut first, and why.",
    when: "The post is about money or time, and the figures are real.",
    needs: ["founder", "number"],
    long: true,
    hooks: ["THE MONTHLY BILL", "THE ONE THING I WOULD KEEP", "WASTE WARNING"],
    example: "What a one-person SaaS costs me each month:\n\nHosting: $40\nEmail: $20\nDatabase: $25\nError tracking: $26\n\nI'd cut error tracking first.\n\nI open it twice a month.",
  },
  {
    id: "letter",
    name: "Letter to one person",
    frame: "\"To the founder who…\". One thing they have not seen. One thing to do tonight.",
    when: "You know exactly where this reader is stuck.",
    needs: [],
    hooks: ["SIGNS IT IS YOU", "PERMISSION", "ONE INSTRUCTION"],
    example: "To the founder adding a fourth pricing tier tonight:\n\nPeople left because they couldn't tell which one was theirs.\n\nA fourth one gives them more to read.\n\nClose the laptop. Email the last five people who saw that page.",
  },
  {
    id: "two_columns",
    name: "Two columns",
    frame: "What people say on the left, what it means on the right, 3 to 5 lines. End by including yourself.",
    when: "The field has its own phrases or a familiar misunderstanding.",
    needs: [],
    hooks: ["LOOKS LIKE ONE THING, IS ANOTHER", "WHAT YOUR THING SAYS ABOUT YOU"],
    example: "What founders say, and what I hear:\n\n\"We're pre-revenue\" = nobody has been asked to pay\n\"We're in stealth\" = nobody has been told\n\"We're iterating\" = the last version did not sell\n\nI have said all three.",
  },
  {
    id: "one_rule",
    name: "One rule from a list",
    frame: "Take the best item of a list you already posted. Tell what it changed for you.",
    when: "An earlier list exists.",
    needs: ["pastList", "founder"],
    hooks: ["THE ONE THING I WOULD KEEP", "SMALL CHANGE BEAT THE BIG ONE"],
    example: "If you only do one thing from last week's list, put the price on the page.\n\nWe hid ours for months.\n\nThe first week it was public, the calls got shorter.\n\nEveryone on them already knew what it cost.",
  },
  {
    id: "milestone",
    name: "Milestone, seen by someone else",
    frame: "The real result. The reaction of someone who is not impressed. Stop there.",
    when: "A first customer, a revenue mark, a signup mark.",
    needs: ["founder"],
    hooks: ["UNIMPRESSED WITNESS"],
    example: "First paying customer this morning.\n\nI told my dad.\n\nHe asked if that means I can fix his printer now.",
  },
  {
    id: "recap",
    name: "Recap with the bad numbers",
    frame: "What you did and for how long. The real numbers, bad ones included, one per line. What you keep and what you change.",
    when: "A month or a trial has just ended.",
    needs: ["founder", "number"],
    long: true,
    hooks: ["STOPPED FOR A WHILE", "SMALL CHANGE BEAT THE BIG ONE", "OWN MEASURED RESULT"],
    example: "30 days of posting, bad numbers included:\n\n30 posts\n22 under 500 views\n1 reached 14,000\n4 signups, all from that one\n\nNext month I keep its format and change the subject.",
  },
  {
    id: "teardown",
    name: "Teardown",
    frame: "One named thing. The 3 to 5 decisions behind it. What they add up to.",
    when: "There is a real page, email or product in the material to take apart.",
    needs: [],
    long: true,
    hooks: ["POINTER TO A FOUND ARTIFACT", "INSIDER ACCESS", "SPOT A BAD ONE FAST"],
    example: "Take the welcome email that gets replies.\n\nIt comes from a person.\nIt has one link.\nIt asks one question: \"What were you using before?\"\n\nEvery answer tells them who they are up against.\n\nIt costs them one email.",
  },
  {
    id: "before_after",
    name: "Numbers, before and after",
    frame: "Two figures for the same thing over the same length of time. The single thing that changed between them.",
    when: "Both figures are real.",
    needs: ["founder", "number"],
    long: true,
    hooks: ["TWO NUMBERS THAT DISAGREE", "OWN MEASURED RESULT", "SMALL CHANGE BEAT THE BIG ONE"],
    example: "Trial to paid in October: 4%.\nIn November: 9%.\n\nWe changed one email.\n\nDay 2 used to list features.\n\nNow it asks what you were trying to finish when you signed up.",
  },
  {
    id: "steps",
    name: "Steps",
    frame: "The result the reader wants. 4 to 7 steps, each useful on its own.",
    when: "It teaches something the reader can do today.",
    needs: [],
    long: true,
    hooks: ["NAMED DELIVERABLE", "SET WITH A LIMIT", "STARTING AGAIN TOMORROW"],
    example: "Find ten people who already want what you built:\n\n1. Write the problem in their words.\n2. Search Reddit for it, newest first.\n3. Skip posts older than two days.\n4. Answer in full, with no product name.\n5. Come back tomorrow.",
  },
  {
    id: "comparison",
    name: "Comparison",
    frame: "A against B on one criterion. Which one you pick, and why.",
    when: "The reader is torn between two things.",
    needs: [],
    long: true,
    hooks: ["WHICH ONE ARE YOU", "LOOKS LIKE ONE THING, IS ANOTHER"],
    example: "Annual or monthly for your first ten customers?\n\nA monthly customer tells you something is wrong in 30 days. They leave.\n\nAn annual one stays quiet until renewal.\n\nI would start everyone on monthly.",
  },
  {
    id: "habit_fix",
    name: "Fix a habit",
    frame: "What many people do. Why it fails. What to do instead.",
    when: "A common practice is wrong and you can say what replaces it.",
    needs: [],
    long: true,
    hooks: ["BELIEF CORRECTION", "WASTE WARNING", "SIGNS IT IS YOU", "SERIOUS THING, LIGHT TONE"],
    example: "Stop asking new users for feedback on day 1.\n\nThey have used it for six minutes. You get politeness.\n\nAsk when they do the main thing a second time.\n\nThey came back for a reason. Now they can tell you.",
  },
  {
    id: "tested",
    name: "Tested and measured",
    frame: "What you tested. How, in one line. A result few would expect.",
    when: "There was a real test with numbers.",
    needs: ["founder", "number"],
    long: true,
    hooks: ["OWN MEASURED RESULT", "TWO NUMBERS THAT DISAGREE", "SMALL CHANGE BEAT THE BIG ONE"],
    example: "Same cold email. Two subject lines.\n\n200 people got each.\n\nThe clever one: 31% opens, 1 reply.\nThe plain one: 24% opens, 9 replies.\n\nWe stopped looking at opens.",
  },
  {
    id: "conversation",
    name: "What people keep asking",
    frame: "A problem several people are asking about. How they get by today. What you think of that. No names and no quotes.",
    when: "There are real conversations in the material.",
    needs: ["people"],
    long: true,
    hooks: ["SIGNS IT IS YOU", "SPOT A BAD ONE FAST", "BELIEF CORRECTION"],
    example: "Founders keep asking how to follow up on a trial without sounding desperate.\n\nMost wait a week, then send \"just checking in\".\n\nBy then they forgot what they signed up for.\n\nWrite the next morning. Ask about the job they came to do.",
  },
  {
    id: "product",
    name: "Something we built",
    frame: "What is new. What made you build it. What the user can now do.",
    when: "Rarely, and only when the post is allowed to be about the product.",
    needs: ["founder"],
    hooks: ["RELEASED IT", "EXPENSIVE LESSON, FREE"],
    example: "You can now export every invoice in one file.\n\nAn accountant asked for it in March. I told her to download them one by one.\n\nShe sent me a photo of her screen. 60 tabs open.\n\nIt took me an afternoon to build.",
  },
  {
    id: "story",
    name: "Story",
    frame: "One exact moment. Where it turned. What you do differently now.",
    when: "Something happened that has a start and an end.",
    needs: ["founder"],
    long: true,
    hooks: ["EXPENSIVE LESSON, FREE", "ADMITTED FAILURE", "HOUSE RULE"],
    example: "A customer called on a Sunday. Her whole team was locked out.\n\nI found the bug in ten minutes.\n\nThen I spent an hour writing the perfect apology.\n\nShe replied, \"I only needed to know it was being looked at.\"\n\nNow I write first and fix second.",
  },
  {
    id: "lesson",
    name: "Lesson",
    frame: "Say what you learned. What taught you. Where the reader can use it.",
    when: "The lesson comes out of something real.",
    needs: ["founder"],
    long: true,
    hooks: ["ADMITTED FAILURE", "EXPENSIVE LESSON, FREE", "HOUSE RULE"],
    example: "Ask for the money before you build the feature.\n\nTwo companies said they would pay for a Slack integration.\n\nI built it in three weeks. One of them had already left Slack.\n\nNow I send the invoice first.\n\nHalf of the requests disappear.",
  },
  {
    id: "what_changed",
    name: "What we changed",
    frame: "How it was. How it is now. Why. Short, with no lesson drawn.",
    when: "A price, a process or a rule has just changed.",
    needs: ["founder"],
    hooks: ["STOPPED FOR A WHILE", "HOUSE RULE", "SMALL CHANGE BEAT THE BIG ONE"],
    example: "We stopped offering a free plan this week.\n\nIt brought most of our support tickets and almost no upgrades.\n\nNew people get a 14-day trial.\n\nEveryone already on free keeps it.",
  },
  {
    id: "hot_take",
    name: "Hot take",
    frame: "One claim people will argue with. One concrete reason. Leave room to disagree.",
    when: "It is a view worth defending in the replies.",
    needs: [],
    hooks: ["PERMISSION", "BELIEF CORRECTION", "UNFAIR RANKING", "WOULD YOU LET THEM"],
    example: "Your first ten customers should not get a discount.\n\nThey are the ones who tell you if the price is right.\n\nCut it in half and you learn that people like cheap things.\n\nTell me why I'm wrong.",
  },
  {
    id: "behind_scenes",
    name: "Behind the scenes",
    frame: "A corner of the daily work nobody outside sees. The detail that is not pretty. Stop there.",
    when: "The founder builds in public.",
    needs: ["founder"],
    hooks: ["HOUSE RULE", "INSIDER ACCESS", "THE ONE QUESTION I ASK"],
    example: "My launch checklist is a piece of paper next to the kettle.\n\nItem four says \"check the emails actually send\".\n\nI added it after the launch where they didn't.",
  },
  {
    id: "one_number",
    name: "One number worth saying",
    frame: "One surprising number and whose it is. What it means for the reader.",
    when: "The number is the founder's own or has a named source.",
    needs: ["number"],
    hooks: ["TWO NUMBERS THAT DISAGREE", "OWN MEASURED RESULT", "SOMEONE ELSE'S NUMBER"],
    example: "7 of our last 10 customers opened the pricing page first.\n\nI had just spent a month on the features page.\n\nOnly have time to fix one page this week?\n\nStart with the one that has the price on it.",
  },
  {
    id: "quick_tip",
    name: "One quick tip",
    frame: "One thing done in a few minutes. How. What they will see.",
    when: "There is one small tip that is really useful.",
    needs: [],
    hooks: ["ONE INSTRUCTION", "PROBABLY FINE, CHECK IT", "SCORE YOURSELF"],
    example: "Open your signup page on your phone.\n\nOne hand. While walking.\n\nWhatever made you stop is what your visitors hit too.\n\nCount the fields while you're there.",
  },
];

export const FORMAT_IDS: readonly string[] = POST_FORMATS.map((f) => f.id);

export function formatOf(id: unknown): PostFormat | null {
  return POST_FORMATS.find((f) => f.id === id) ?? null;
}

/** A format rests for this many posts after it is used. */
const REST = 5;

/**
 * The formats today's material can carry, without the last five used (`recent`, newest first). When every one of them
 * was just used, the one used longest ago comes back: a repeated format beats no post.
 */
export function formatsFor({ long, material, recent }: { long: boolean; material: Material; recent: readonly string[] }): PostFormat[] {
  const possible = POST_FORMATS.filter((f) => (!long || f.long) && f.needs.every((need) => material[need]));
  const resting = recent.slice(0, REST);
  const rested = possible.filter((f) => !resting.includes(f.id));
  if (rested.length) return rested;
  return [...possible].sort((a, b) => resting.indexOf(b.id) - resting.indexOf(a.id)).slice(0, 1);
}

/** The chosen format, for the writer. */
export function formatBlock(format: PostFormat): string {
  return [
    `<format id="${format.id}" name="${escapeForTag(format.name)}">`,
    `How it is built, in order: ${format.frame}`,
    "An example of the shape. Its people, numbers and events are made up: take the shape, never a fact or a sentence from it.",
    `<example>\n${escapeForTag(format.example)}\n</example>`,
    "</format>",
  ].join("\n");
}

const plain = (text: string) => (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).join(" ");
/** Sentences of one line, without its list marker. */
const sentences = (line: string) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, "").split(/(?<=[.!?]["”]?)\s+/).filter((s) => s.trim());
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** A sentence the draft took from its format's example, as a problem to fix; null when it wrote its own. */
export function copiedExample(text: string, format: PostFormat): string | null {
  const theirs = new Set(format.example.split("\n").flatMap(sentences).map(plain).filter((s) => words(s) >= 5));
  const copied = text.split("\n").flatMap(sentences).find((s) => theirs.has(plain(s)));
  return copied ? `It repeats a line of the format's example ("${copied.trim()}"). Write your own.` : null;
}

export const SHORT_SENTENCE_WORDS = 18;

/**
 * What a short post keeps for everything after its first line, so a line of about 90 characters still fits in 280.
 * Real drafts filled 250 to 279 and Opus writes lines of 60 to 110: 29 of its first 50 had no room (2026-12-22).
 */
export const SHORT_BODY_CHARS = 190;

/** Short posts read in short sentences and short paragraphs (owner, 2026-12-22). Advice for the rewrite. */
export function shortAdvice(text: string): string[] {
  const lines = text.split("\n").filter((l) => l.trim());
  const long = lines.flatMap(sentences).find((s) => words(s) > SHORT_SENTENCE_WORDS);
  const thick = lines.find((l) => sentences(l).length > 2);
  const post = text.trim();
  const body = post.length - post.split("\n")[0]!.length;
  return [
    ...(long ? [`One sentence runs ${words(long)} words ("${long.trim().slice(0, 60)}"). Keep sentences to ${SHORT_SENTENCE_WORDS} words or cut it in two.`] : []),
    ...(thick ? [`One paragraph has ${sentences(thick).length} sentences. Break the line after one or two.`] : []),
    ...(body > SHORT_BODY_CHARS ? [`Everything after the first line runs ${body} characters. Keep it to ${SHORT_BODY_CHARS}: cut the weakest line.`] : []),
  ];
}

/** How many openings the hook writer chooses from. */
const HOOKS_OFFERED = 8;

/** A steady order for one post and another for the next, so the fillers rotate without a random draw. */
function seeded(seed: string, name: string): number {
  let h = 2166136261;
  for (const c of `${seed}\n${name}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  // The last characters alone barely move FNV's high bits; one more mix spreads them.
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return (h ^ (h >>> 13)) >>> 0;
}

/**
 * The openings a finished post can carry: its format's own first, then others picked by `seed` (the item's id). A
 * number or a quote must be in the post, and a story needs the founder's own material. `recent` ones rest.
 */
export function hooksFor(format: PostFormat | null, post: string, { material, seed, recent }: { material: Material; seed: string; recent: readonly string[] }): NamedHook[] {
  const fits = (hook: NamedHook) =>
    !recent.includes(hook.name) &&
    (!hook.founder || material.founder) &&
    (hook.needs !== "story" || material.founder) &&
    (hook.needs !== "number" || /(?<![A-Za-z])\d/.test(post)) &&
    (hook.needs !== "quote" || /["“”].+?["“”]/.test(post));
  const own = (format?.hooks ?? []).map(hookNamed).filter((h): h is NamedHook => Boolean(h) && fits(h!));
  const others = ALL_HOOKS.filter((h) => fits(h) && !own.includes(h)).sort((a, b) => seeded(seed, a.name) - seeded(seed, b.name));
  return [...own, ...others].slice(0, HOOKS_OFFERED);
}
