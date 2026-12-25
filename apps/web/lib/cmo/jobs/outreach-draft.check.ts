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
import { DRAFTS_PER_RUN, cleanDraft, givesAway } from "./outreach-draft";
import { drainCmoQueue } from "./runner";
import type { Documents, OutreachDraftTarget } from "./types";

const docs: Documents = {
  product: { name: "Tentwise", one_liner: "Tents and tables for events." },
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
const bare = cleanDraft({ greeting_name: "", subject: "see tentwise.io now", body: "Visit tentwise.io/pricing, e.g. today. Built on Node.js." }, target(1), "");
assert.ok(!bare.subject.includes("tentwise.io") && !bare.body.includes("tentwise.io"), JSON.stringify(bare));
assert.ok(bare.body.includes("e.g.") && bare.body.includes("Node.js"));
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

  console.log("outreach draft: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
