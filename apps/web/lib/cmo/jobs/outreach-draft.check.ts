/**
 * The first-email job without a model or network (cold outreach spec 04): ten a run and the next run queued, one
 * person on "write it again", nothing for an account without a plan, an edited draft never written over, and the
 * cleaning (greeting, links, the words that say how someone was found).
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/outreach-draft.check.ts
 */
import assert from "node:assert/strict";

process.env.OPENCMO_AGENT_FAKE = "1";

import { memoryStore } from "./memory-store";
import { DRAFTS_PER_RUN, cleanDraft, cleanLook, givesAway } from "./outreach-draft";
import { drainCmoQueue } from "./runner";
import type { Documents, OutreachDraftTarget } from "./types";

const docs: Documents = {
  product: { name: "Tentwise", one_liner: "Tents and tables for events.", features: ["Tracks tents and tables"] },
};
const target = (
  i: number,
  over: Partial<OutreachDraftTarget> = {},
): OutreachDraftTarget => ({
  id: `p${i}`,
  name: `Venue ${i}`,
  site: `venue${i}.test`,
  signal: "Wedding venue",
  personName: null,
  email: `hi@venue${i}.test`,
  zone: "Wedding venues",
  ...over,
});

// Cleaning: the greeting is built here, a name only when the data shows it; links go; the subject is one line.
const raw = {
  about: "A wedding barn in Austin",
  fit: "yes" as const,
  fit_reason: "",
  why: "They host 40 weddings a year",
  greeting_name: "Tom",
  subject: "  tents for\nyour weekends ",
  body: "Your barn hosts 40 weddings a year. See https://tentwise.test for more.\n\n\n\nWould that help?",
};
assert.equal(
  cleanDraft(raw, target(1), "Tom Reyes, owner").body.split("\n")[0],
  "Hi Tom,",
);
assert.equal(
  cleanDraft(raw, target(1), "no names here").body.split("\n")[0],
  "Hi there,",
  "a name the site does not show is not used",
);
assert.equal(
  cleanDraft(raw, target(1, { personName: "Dana Reyes" }), "").body.split(
    "\n",
  )[0],
  "Hi Dana,",
  "the radar's name wins",
);
assert.equal(cleanDraft(raw, target(1), "").subject, "tents for your weekends");
assert.ok(!cleanDraft(raw, target(1), "").body.includes("http"), "no links");
assert.ok(!cleanDraft(raw, target(1), "").body.includes("\n\n\n"));
// Bare domains go too, in the subject as well (security review 2026-12-22); "e.g." and "Node.js" stay.
const bare = cleanDraft({ ...raw, greeting_name: "", subject: "see tentwise.io now", body: "Visit tentwise.io/pricing, e.g. today. Built on Node.js." }, target(1), "");
assert.ok(!bare.subject.includes("tentwise.io") && !bare.body.includes("tentwise.io"), JSON.stringify(bare));
assert.ok(bare.body.includes("e.g.") && bare.body.includes("Node.js"));
// Their own domain becomes their name; what another link leaves hanging goes with it.
const tally = target(1, { name: "Tally", site: "tally.so" });
const own = cleanDraft({ ...raw, subject: "Analytics for tally.so", body: "I read https://www.tally.so/pricing and tally.so's blog. See acme.io too." }, tally, "");
assert.equal(own.subject, "Analytics for Tally");
assert.ok(own.body.includes("I read Tally and Tally's blog.") && !own.body.includes("acme.io"), own.body);
assert.equal(cleanDraft({ ...raw, subject: "Analytics for acme.io" }, tally, "").subject, "Analytics");
assert.equal(cleanDraft({ ...raw, subject: "for acme.io" }, tally, "").subject, "Tally", "never empty");
// The secret: these say how someone was found.
for (const leak of [
  "I found you on Google Maps",
  "Saw your Show HN",
  "I noticed you're hiring",
  "came across your listing",
]) {
  assert.ok(givesAway(leak), leak);
}
assert.ok(!givesAway("Your barn hosts forty weddings a year."));

// The card's lines: from their website only, one line each, never how they were found; a fit needs a website that was read.
assert.deepEqual(cleanLook(raw, target(1), true), { about: raw.about, why: raw.why, fit: "yes", fitReason: null });
assert.deepEqual(cleanLook({ ...raw, fit: "no" }, target(1), false), { about: null, why: null, fit: null, fitReason: null });
assert.equal(cleanLook({ ...raw, fit: "unsure" }, target(1), true).fit, null, "not sure is never a no");
assert.equal(cleanLook({ ...raw, fit: "no", fit_reason: "They rent\ntents too" }, target(1), true).fitReason, "They rent tents too");
assert.equal(cleanLook({ ...raw, why: "They are hiring a manager" }, target(1), true).why, null, "the secret stays one");
assert.ok(cleanLook({ ...raw, about: "word ".repeat(80) }, target(1), true).about!.length <= 160);

async function main() {
  // Twelve people wait: ten drafted, the next run queued.
  const mem = memoryStore(docs);
  mem.outreach.waiting = Array.from({ length: 12 }, (_, i) => target(i));
  const run = mem.enqueue("outreach_draft");
  await drainCmoQueue(mem.store);
  assert.equal(run.status, "done", `the job failed: ${String(run.error)}`);
  assert.equal(mem.outreach.drafts.size, DRAFTS_PER_RUN);
  assert.deepEqual(run.output, { drafted: DRAFTS_PER_RUN, next: true });
  assert.deepEqual(mem.outreach.queued, [run.id]);
  const first = mem.outreach.drafts.get("p0")!;
  assert.ok(first.body.startsWith("Hi there,\n\n"), first.body);
  assert.ok(first.subject.length > 0);

  // "Write it again" for one person: only that one, nothing queued after.
  const one = memoryStore(docs);
  one.outreach.waiting = [target(1), target(2)];
  const redo = one.enqueue("outreach_draft", { person: "p2" });
  await drainCmoQueue(one.store);
  assert.equal(redo.status, "done");
  assert.deepEqual([...one.outreach.drafts.keys()], ["p2"]);
  assert.deepEqual(redo.output, { drafted: 1, next: false });

  // An edited draft is never written over.
  const edited = memoryStore(docs);
  edited.outreach.waiting = [target(1)];
  edited.outreach.edited_drafts.add("p1");
  const keep = edited.enqueue("outreach_draft");
  await drainCmoQueue(edited.store);
  assert.equal((keep.output as { drafted: number }).drafted, 0);

  // No plan: no model call, nothing written.
  const free = memoryStore(docs);
  free.account.paid = false;
  free.outreach.waiting = [target(1)];
  const none = free.enqueue("outreach_draft");
  await drainCmoQueue(free.store);
  assert.deepEqual(none.output, { drafted: 0, why: "no_plan" });
  assert.equal(free.outreach.drafts.size, 0);

  // Nothing known about what they sell: no email is made up, and the free look still gets its emails.
  const unknown: Documents = { product: { name: "Tentwise", one_liner: "Tents and tables for events.", features: [] } };
  const bare = memoryStore(unknown);
  bare.outreach.waiting = [target(1)];
  const asks = bare.enqueue("outreach_draft");
  await drainCmoQueue(bare.store);
  assert.deepEqual(asks.output, { drafted: 0, why: "no_services" });
  assert.equal(bare.outreach.drafts.size, 0);
  const demo = memoryStore(unknown);
  demo.account.paid = false;
  demo.outreach.preview = "task-1";
  demo.outreach.waiting = [target(1)];
  demo.enqueue("outreach_draft");
  await drainCmoQueue(demo.store);
  assert.equal(demo.outreach.drafts.size, 1);

  // The free look before the paywall: its people are written to without a plan, and only one run of them.
  const look = memoryStore(docs);
  look.account.paid = false;
  look.outreach.preview = "task-1";
  look.outreach.waiting = [target(1), target(2)];
  const seen = look.enqueue("outreach_draft", { person: "p2" });
  await drainCmoQueue(look.store);
  assert.equal((seen.output as { drafted: number }).drafted, 2);

  console.log("outreach draft: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
