/**
 * The answer to someone who wrote back, without a model or network: queued work drafts one answer, a closed or older
 * conversation gets none, and nothing the founder never said (a price, a time, a number, a link) survives in it.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/outreach-reply.check.ts
 */
import assert from "node:assert/strict";

process.env.OPENCMO_AGENT_FAKE = "1";

import { answerBlanks } from "@/lib/outreach/replies";

import { memoryStore } from "./memory-store";
import { ANSWER_MAX_WORDS, ANSWER_SYSTEM, cleanAnswer, founderFacts, keepKnownFacts, oneDayBlank, slip } from "./outreach-reply";
import { drainCmoQueue } from "./runner";
import type { Documents, OutreachReplyTarget } from "./types";

const docs: Documents = { product: { name: "Brightside", one_liner: "Websites for clinics.", pricing: "From $1,200 per site" } };
const founder = JSON.stringify(docs);
const target = (over: Partial<OutreachReplyTarget> = {}): OutreachReplyTarget => ({
  name: "One Dental",
  site: "one.test",
  personName: "Ana Lee",
  about: "Two dental clinics in Austin",
  turns: [
    { who: "founder", text: "Hi Ana,\n\nYour second clinic has no page. I build them in 2 weeks." },
    { who: "them", text: "What does it cost? We have 3 clinics and $500. Can you do Tuesday 3pm?" },
  ],
  ...over,
});
const clean = (text: string, over: Partial<OutreachReplyTarget> = {}) => cleanAnswer(text, target(over), founder);

// Amounts: only the founder's own, however they are written. What the customer offered is not agreed to.
assert.equal(keepKnownFacts("It is $1,200.", founder, ""), "It is $1,200.");
assert.equal(keepKnownFacts("It is 1200 dollars.", founder, ""), "It is 1200 dollars.");
assert.equal(keepKnownFacts("It is $900 a month.", founder, ""), "It is [add your price] a month.");
assert.equal(clean("Yes, $500 works."), "Yes, [add your price] works.");
assert.equal(clean("Yes, £1.5k or 90 pounds."), "Yes, [add your price] or [add your price].");
// Times and other numbers.
assert.equal(clean("Tuesday 3pm works."), "Tuesday [add a time] works.");
assert.equal(clean("Tuesday at 15:30."), "Tuesday at [add a time].");
assert.equal(clean("All 3 clinics in 2 weeks, 40% faster."), "All 3 clinics in 2 weeks, [add the number] faster.");
assert.equal(clean("We do B2B sites."), "We do B2B sites.", "a digit inside a word is not a number");
// Links.
assert.equal(clean("Book at https://cal.com/me/30."), "Book at [add the link].");
assert.equal(
  keepKnownFacts("See https://cal.com/me/30.", "Book: https://cal.com/me/30", ""),
  "See https://cal.com/me/30.",
  "a link of theirs stays whole, digits too",
);
// One form of blank, which the page and the database both know.
for (const blank of ["[your price]", "{{your price}}", "[Add your price]", "[insert your price]", "{your price}"]) {
  assert.equal(clean(`It is ${blank}.`), "It is [add your price].", blank);
}
assert.deepEqual(answerBlanks(clean("It is [price] from [add a time]")).map((b) => b.what), ["price", "a time"]);
// A name nobody gave is not used.
assert.ok(clean("Hi Ana,\n\nSure.").startsWith("Hi Ana,"));
assert.ok(clean("Hi Bob,\n\nSure.").startsWith("Hi there,"));
assert.ok(clean("Hi Sam,\n\nSure.", { personName: null, turns: [{ who: "them", text: "Tell me more. Sam" }] }).startsWith("Hi Sam,"));
assert.ok(clean("word ".repeat(600)).split(/\s+/).length <= ANSWER_MAX_WORDS + 1);
assert.match(ANSWER_SYSTEM, /Never state or accept a price/);

// Found on the real model (2026-12-26): asked only for a meeting, it "corrected" the founder's $69 to an old $49.
const meeting = target({
  turns: [
    { who: "founder", text: "Hi Ana,\n\nIt is $69 a month." },
    { who: "them", text: "Sounds good. Could we talk Tuesday or Wednesday?" },
  ],
});
const old: Documents = { product: { name: "Ferreto", one_liner: "From $49 a month", pricing: "$49 a month, free trial" } };
const facts = founderFacts(old, "It is $69 a month.");
assert.ok(!facts.includes("49"), "an old price is not shown beside the one the founder quoted");
assert.ok(founderFacts(old, "Hello").includes("$49"), "it is the only one when they quoted none");
const bad = "Hi Ana,\n\nOne correction first: the price is $49 a month, not $69 as I wrote. Sorry for the mix-up.\n\nI can do [add a time] on [add Tuesday or Wednesday].";
assert.match(slip(bad, meeting)!, /corrected/);
assert.equal(cleanAnswer(bad, meeting, facts), "Hi Ana,\n\nI can do [add the day and time].");
assert.match(slip("There is a free trial and a full refund.", meeting)!, /did not ask/);
assert.match(slip("It is [add your price].", meeting)!, /did not ask/);
assert.equal(slip("[add the day and time] works for me.", meeting), null);
for (const ask of ["What's the best email for the invite?", "Which email should I send the invite to?", "Share your email and I will send it."])
  assert.match(slip(`[add the day and time] works for me. ${ask}`, meeting)!, /writing from it/, ask);
for (const fine of ["I will send the invite to this email.", "Who is the right person, and what is the best email for them?", "I can share your email with my designer.", "I read your email twice."])
  assert.equal(slip(fine, meeting), null, fine);
assert.equal(slip(`${bad} What is the best email for you?`, meeting)!.split("\n").length, 3, "every mistake is told at once");
// A booking link nobody asked for, beside the day and time, is one more blank that locks Send.
const both = "Hi Ana,\n\n[add the day and time] works for me. Here is [add your booking link or call details] if you'd rather send the invite that way.\n\nTalk soon.";
assert.match(slip(both, meeting)!, /booking link/);
assert.equal(cleanAnswer(both, meeting, facts), "Hi Ana,\n\n[add the day and time] works for me.\n\nTalk soon.");
const wantsLink = target({ turns: [{ who: "them", text: "Tuesday works. Can you send a booking link?" }] });
assert.equal(slip(both, wantsLink), null);
assert.equal(cleanAnswer(both, wantsLink, facts), both);
assert.equal(slip("Pick a slot here: [add your booking link].", meeting), null, "on its own it is the one next step");
const oneSentence = "[add the day and time] works, or use [add your booking link].";
assert.equal(cleanAnswer(oneSentence, meeting, facts), oneSentence, "the day and time is never lost with it");
assert.equal(slip("It is $1,200.", target()), null, "they asked what it costs");
assert.equal(cleanAnswer("It is $69 a month.", meeting, facts), "It is $69 a month.");
assert.equal(cleanAnswer("It is $49 a month.", meeting, facts), "It is [add your price] a month.");
assert.equal(oneDayBlank("[add Tuesday or Wednesday] at [add a time] suits me."), "[add the day and time] suits me.");
assert.equal(oneDayBlank("Is [add Tuesday or Wednesday] good?"), "Is [add the day] good?");
assert.equal(oneDayBlank("It is [add your price]. I can do [add a time]."), "It is [add your price]. I can do [add a time].");

async function main() {
  const mem = memoryStore(docs);
  mem.outreach.replies.set("r1", target());
  const run = mem.enqueue("outreach_reply", { reply: "r1" });
  await drainCmoQueue(mem.store);
  assert.equal(run.status, "done", `the job failed: ${String(run.error)}`);
  assert.deepEqual(run.output, { drafted: true });
  const text = mem.outreach.answers.get("r1")!;
  assert.ok(text.startsWith("Hi Ana,\n\n"), text);
  assert.equal(answerBlanks(text).length, 1, "a price nobody gave is a blank");

  const gone = memoryStore(docs);
  const none = gone.enqueue("outreach_reply", { reply: "r9" });
  await drainCmoQueue(gone.store);
  assert.deepEqual(none.output, { drafted: false, why: "moved_on" });

  const free = memoryStore(docs);
  free.account.paid = false;
  free.outreach.replies.set("r1", target());
  const unpaid = free.enqueue("outreach_reply", { reply: "r1" });
  await drainCmoQueue(free.store);
  assert.deepEqual(unpaid.output, { drafted: false, why: "no_plan" });
  assert.equal(free.outreach.answers.size, 0);

  console.log("outreach reply: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
