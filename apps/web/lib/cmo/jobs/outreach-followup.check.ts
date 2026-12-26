/**
 * The follow-ups without a model or network: one new thing each, the short sentence when there is none or when the
 * check still finds something wrong, once for each person, and nothing for an account without credits.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/outreach-followup.check.ts
 */
import assert from "node:assert/strict";

process.env.OPENCMO_AGENT_FAKE = "1";

import { memoryStore } from "./memory-store";
import type { Facts } from "./outreach-facts";
import { followUpEmail, isNewThing, writeFollowUp, type FollowUpRaw } from "./outreach-followup";
import { drainCmoQueue, type JobContext } from "./runner";
import type { OutreachFollowUpTarget } from "./types";

const target: OutreachFollowUpTarget = {
  id: "p1", name: "Cedar Dental", site: "cedar.test", personName: null, zone: "Dentists", step: 1, subject: "Booking",
  sent: [{ body: "Hi Lena,\n\nYour site says to call between 9 and 4 to book.\n\nWould a booking page help?" }],
};
const good: FollowUpRaw = {
  new_thing: "New patients: print the form",
  body: "New patients print a form and bring it with them. We could put that form on your website, next to the booking page.\n\nWould that save your front desk some typing?",
};

assert.equal(isNewThing(good, target), true);
assert.equal(isNewThing({ ...good, new_thing: "" }, target), false, "nothing new");
assert.equal(isNewThing({ ...good, new_thing: "Call between 9 and 4" }, target), false, "said before");
assert.equal(isNewThing({ ...good, body: "Interested?" }, target), false, "too short");
assert.equal(isNewThing({ ...good, body: `${good.body} I found you on Google Maps.` }, target), false, "the secret stays one");

assert.equal(followUpEmail("One.\n\nTwo?", target), "Hi Lena,\n\nOne.\n\nTwo?", "greeted as before");
assert.equal(followUpEmail("One?", { ...target, sent: [{ body: "Hi there,\n\nHello" }], personName: "Bo Li" }).split("\n")[0], "Hi there,");
assert.equal(followUpEmail("One?", { ...target, sent: [{ body: "Dear all" }], personName: "Bo Li" }).split("\n")[0], "Hi Bo,");
assert.ok(followUpEmail("One?", { ...target, step: 2 }).includes("my last note"));
assert.ok(!followUpEmail("See acme.io/x now", target).includes("acme.io"));

const facts = (...wrong: number[]): Facts => ({
  lines: [0, 1, 2, 3].map((line) => ({ line, source: "", of: "", finding: `wrong ${line}`, supported: !wrong.includes(line) })),
});
/** A model that answers from a script, and keeps what it was asked. */
function scripted(answers: (FollowUpRaw | Facts)[]) {
  const asked: string[] = [];
  const think = (async (opts: { prompt: string; label: string }) => {
    const next = answers[asked.length];
    asked.push(opts.prompt);
    assert.ok(next, "one call too many");
    assert.equal(opts.label, "lines" in next ? "outreach_facts" : "outreach_followup");
    return next;
  }) as unknown as JobContext["think"];
  return { think, asked };
}

async function main() {
  const clean = scripted([good, facts(0)]);
  assert.equal(await writeFollowUp(clean.think, "{}", target, "a site"), `Hi Lena,\n\n${good.body}`, "the thread's subject is not judged");
  assert.ok(clean.asked[0].includes("<emails_sent>") && clean.asked[0].includes("between 9 and 4"));

  const mended = scripted([good, facts(2), { ...good, body: good.body.replace("next to the booking page", "to fill in at home") }, facts()]);
  assert.ok((await writeFollowUp(mended.think, "{}", target, "a site"))?.includes("at home"));
  assert.ok(mended.asked[2].includes("wrong 2"));

  // Nothing new, nothing true left, or still wrong at the end: the short sentence.
  assert.equal(await writeFollowUp(scripted([{ new_thing: "", body: "" }]).think, "{}", target, "a site"), null);
  assert.equal(await writeFollowUp(scripted([good, facts(1), { new_thing: "", body: "" }]).think, "{}", target, "a site"), null);
  assert.equal(await writeFollowUp(scripted([good, facts(1), good, facts(1), good, facts(1)]).think, "{}", target, "a site"), null);
  // No website, no model call.
  assert.equal(await writeFollowUp(scripted([]).think, "{}", target, ""), null);

  // The job: a site that cannot be read is written down once, as nothing new.
  const docs = { product: { name: "Oakline", features: ["Booking pages"] } };
  const mem = memoryStore(docs);
  mem.outreach.silent = [{ ...target, site: "localhost" }];
  mem.outreach.waiting = [{ id: "p9", name: "Nine", site: "nine.test", signal: "", personName: null, email: "hi@nine.test", zone: null }];
  const run = mem.enqueue("outreach_draft", { follow_ups: true });
  await drainCmoQueue(mem.store);
  assert.deepEqual(run.output, { drafted: 0, short: 1, failed: 0 });
  assert.deepEqual([...mem.outreach.followUps], [["p1", ""]]);
  assert.equal(mem.outreach.drafts.size, 0, "first emails are another run");
  const again = mem.enqueue("outreach_draft", { follow_ups: true });
  await drainCmoQueue(mem.store);
  assert.deepEqual(again.output, { drafted: 0 });

  const free = memoryStore(docs);
  free.account.paid = false;
  free.outreach.silent = [target];
  const none = free.enqueue("outreach_draft", { follow_ups: true });
  await drainCmoQueue(free.store);
  assert.deepEqual(none.output, { drafted: 0, why: "no_plan" });

  console.log("outreach follow-ups: ok");
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
