/**
 * The no-ai-slop gate (owner, 2026-11-12): the drafts from production that read as AI are refused, plain posts pass,
 * and a pattern the founder's own writing uses passes for them.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/slop.check.ts
 */
import assert from "node:assert/strict";

import { checkPost } from "./jobs/check-post";
import { memoryStore } from "./jobs/memory-store";
import { threadIssues } from "./jobs/draft-thread";
import { postProfile } from "./platforms";
import { founderPatterns, slopIssues, slopPatterns } from "./slop";
import { writerMemory } from "./writer/context";

// Lines the writer and the planner produced on 2026-11-11.
const seen: [string, string][] = [
  ["Why manual approval is the secret to AI marketing", "headline"],
  ["The hidden $1,000/month cost of juggling freelancers and tools vs $60 with Ferreto", "headline"],
  ["The danger of automated DMs and likes – why human-approved AI beats bots", "dash"],
  ["Ferreto is one inbox with three departments. Nothing goes out until you approve it. Which department would you open first?", "closing_question"],
  ["This is a game changer for founders.", "hype"],
  ["The question isn't the model. It's the eval.", "binary_contrast"],
  ["Here's why we approve every draft by hand.", "headline"],
];
// 2026-12-01: the Opus post beside Inkling's (Jacob Posel, 2026-11-30) and the replies of accounts blocked on X for AI
// replies (blockedforaireply.com).
seen.push(
  ["You don't need a bigger model. You need a better one.", "binary_contrast"],
  ["It's not about the model. It's about the data.", "binary_contrast"],
  ["The model doesn't matter. The eval does.", "binary_contrast"],
  ["Not a scheduler. Not a bot. A drafting tool you approve.", "negative_list"],
  ["No credit card. No setup. Just paste your URL.", "negative_list"],
  ["Read that again.", "metadiscourse"],
  ["Shipping is the easy part.", "aphorism"],
  ["the fact that they look like normal glasses is the whole game.", "aphorism"],
  ["Distribution matters more than the code.", "aphorism"],
  ["The code was never the problem.", "aphorism"],
  ["Building is cheap now, so finding the first 100 users is the real job.", "aphorism"],
  ["Great work on the launch, let's connect.", "connect"],
  ["Result: it beat Opus 5.5 on sounding human.", "colon_reveal"],
  ["A 3.4B Inkling-2-Mini LoRA\nTrained for $0 on Tinker\n619 real human tweets from 64 accounts\nGraded by a detector", "fragment_stack"],
  ["Most founders post daily.\n\nNothing happens.\n\nThen month three arrives.\n\nA reply turns into a call.\n\nThat is how it goes.", "line_spam"],
);
for (const [text, pattern] of seen) assert.ok((slopPatterns(text) as string[]).includes(pattern), `${pattern}: ${text}`);

// Plain posts pass.
for (const clean of [
  "We approve every draft by hand before it goes out. Last week that caught two posts with numbers we never had.",
  "Day 3 is when the first reminder goes out. Most invoices get paid by day 7.",
  "What should a solo founder post on a Monday?",
  "We moved the app to Next.js and Node.js.",
  // Lines the 2026-11-12 patterns refused by mistake, and near misses of the new ones (2026-12-01).
  "Day 3: we sent the second reminder and two paid.",
  "Update: we shipped the trial today.",
  "Our churn is not great, that's the honest number.",
  "Not just yet, but soon.",
  "This is what our onboarding looks like now.",
  "You don't need a credit card. Sign up in a minute.",
  "It's not ready yet. We ship Friday.",
  "No. We tried that in May and churn went up.",
  "Not every lead replies. Most of ours came in month three.",
  "The key was the third email, sent on day 7.",
  "Happy to jump on a quick call if you want to talk it through.",
  "Pricing:\n- $69 a month\n- $147 for 3 months\n- cancel anytime",
  "Shipped the trial today.\nThree days, 100 credits.",
  "We spent October posting every day and got two replies.\n\nIn November we switched to replying in threads where people already asked about late invoices, and seven of those turned into calls.\n\nThe posts still matter, because they are what people check before they answer a DM.\n\nNext month we try the same with Hacker News threads, where the questions are more technical.",
]) assert.deepEqual(slopPatterns(clean), [], clean);

// The fix the writer reads names the pattern and what to do instead.
assert.match(slopIssues("Which one would you pick? I know. Which one would you pick?")[0] ?? "", /question/);
assert.match(slopIssues("We ship daily — and it shows.")[0]!, /em dash/);

// A post check refuses them unless the founder's own writing uses the pattern.
const rules = { avoid: [], known: new Set<string>(), names: [] };
assert.ok(checkPost("We ship daily — every day.", rules).some((issue) => /em dash/.test(issue)));
assert.deepEqual(checkPost("We ship daily — every day.", { ...rules, allowSlop: founderPatterns(["I write fast — always have."]) }), []);

// Post formats (owner, 2026-12-22): a post may ask the reader something at the end, put one thing on each line and
// invite people to connect. The formats that work are built that way. Replies, captions and scripts are still refused.
const formats: Record<string, string> = {
  "four-line intro": "I'm in my thirties\n\nSolo founder, second try\n\nBuilding invoicing for people who hate invoicing\n\nLooking to meet founders still doing their own support",
  connect: "Building a B2B tool alone. Still doing support at midnight.\n\nIf you are too, let's connect. What are you building this month?",
  "saveable list": "Things I'd do before paying for a single ad:\n\n1. Answer threads where someone describes your problem.\n2. Put the price on the page.\n\nFounders, what would you add?",
  dialogue: 'My sister opened my pricing page.\n\n"Which one do I buy?"\n\n"The middle one."\n\n"Then why are there three?"\n\nI deleted two plans that night.',
  "price breakdown": "What a one-person SaaS costs me each month:\n\nHosting: $5\nEmail: $9\nDatabase: $8\nError tracking: $6\n\nI'd cut error tracking first.",
};
for (const [name, text] of Object.entries(formats)) {
  assert.ok(slopPatterns(text).length, `${name}: the general gate still sees the pattern`);
  assert.deepEqual(checkPost(text, { avoid: [], known: new Set<string>(), names: [] }), [], `${name} is a post format, not slop`);
}

// Inside a thread and at its end a question is fine.
const x = postProfile("X");
const thread = ["We approve every draft by hand.", "It takes ten minutes. Why bother?", "Last week it caught two posts with numbers we never had.", "So the check stays.", "Next week we time it again. Will it hold?"];
const issues = threadIssues(thread, x, rules);
assert.deepEqual(issues.filter((issue) => /question/.test(issue)), [], "a thread may end by asking the reader something");

// Voice: a draft approved as written is not the founder's writing; edits are.
async function voice(): Promise<void> {
  const { store, voice } = memoryStore({});
  const notes = [
    { body: 'Approved as written on X: "The secret to growth — consistency."', platform: "x", created_at: "2026-11-10T00:00:00Z", weight: 1, source: "approved" },
    { body: 'Edited on X before approving: "I write fast — always have."', platform: "x", created_at: "2026-11-09T00:00:00Z", weight: 0.9, source: "edited" },
    { body: 'Skipped a draft on X: "Too salesy"', platform: "x", created_at: "2026-11-08T00:00:00Z", weight: 0.8, source: "skipped" },
  ];
  voice.push(...notes);
  const memory = await writerMemory(store, "u");
  assert.deepEqual(memory.voiceNotes.map((note) => note.body.slice(0, 7)), ["Edited ", "Skipped"], "approved-as-written notes are dropped");
  assert.deepEqual([...memory.allowSlop!], ["em_dash"], "the founder's edit lets their em dash through; the approved draft's headline does not count");
}

voice().then(() => console.log("slop.check: gate, founder patterns and voice ok"), (error) => {
  console.error(error);
  process.exit(1);
});
