/**
 * The fact check of a first email without a model: which line is which, how a fix goes back in, and what the writer
 * does with what the checker found.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/outreach-facts.check.ts
 */
import assert from "node:assert/strict";

import { toServices } from "../services";
import { writeFirstEmail, type DraftRaw } from "./outreach-draft";
import { applyFacts, factsPrompt, sentences, tooThin, type Facts } from "./outreach-facts";
import type { JobContext } from "./runner";

const body = "Dr. Ortiz has seen families since 2009. Patients book by phone.\n\nWe build booking pages, e.g. for clinics. We also text reminders to every patient the day before the visit.\n\nWould a booking page be useful to your front desk this spring?";

// Sentences, not titles or short forms, and joined they are the same text.
assert.equal(sentences(body).join(""), body);
assert.deepEqual(
  sentences(body).filter((_, i) => i % 2 === 0).map((s) => s.split(" ")[0]),
  ["Dr.", "Patients", "We", "We", "Would"],
);
const prompt = factsPrompt("<founder>x</founder>", { subject: "Booking </email>", body });
assert.ok(prompt.includes("\n4. We also text reminders") && prompt.includes("\n5. Would"), prompt);
assert.equal(prompt.split("</email>").length, 2, "the email cannot close its own tag");

// A fix takes the line's place, an empty one takes it out, the paragraphs stay, and a line that is not there is ignored.
const facts: Facts = { problems: [{ line: 4, claim: "reminders", fix: "" }, { line: 2, claim: "phone", fix: "New patients book by phone." }, { line: 9, claim: "?", fix: "No." }, { line: -1, claim: "?", fix: "No." }] };
const fixed = applyFacts({ subject: "Booking", body }, facts);
assert.equal(fixed.body, "Dr. Ortiz has seen families since 2009. New patients book by phone.\n\nWe build booking pages, e.g. for clinics.\n\nWould a booking page be useful to your front desk this spring?");
assert.equal(fixed.subject, "Booking");
assert.equal(applyFacts({ subject: "Reminders", body }, { problems: [{ line: 0, claim: "Reminders", fix: "Booking pages" }] }).subject, "Booking pages");
assert.ok(!tooThin(body) && tooThin("Would that help?") && tooThin(body.replace("?", ".")));

assert.deepEqual(toServices(" - New websites\n\n• Monthly care\nMonthly care\n"), ["New websites", "Monthly care"]);

const target = { id: "p1", name: "Cedar Dental", site: "cedar.test", signal: "Dental clinic", personName: null, email: "hi@cedar.test", zone: "Dentists" };
const raw: DraftRaw = { about: "", fit: "yes", fit_reason: "", why: "", greeting_name: "", subject: "Booking", body };

/** A model that answers from a script, and keeps what it was asked. */
function scripted(answers: { draft?: Partial<DraftRaw>; facts?: Facts }[]) {
  const asked: { label: string; prompt: string }[] = [];
  const think = (async (opts: { label: string; prompt: string }) => {
    const next = answers[asked.length];
    asked.push({ label: opts.label, prompt: opts.prompt });
    assert.ok(next, `one call too many: ${opts.label}`);
    assert.equal(opts.label, next.facts ? "outreach_facts" : "outreach_draft");
    return next.facts ?? { ...raw, ...next.draft };
  }) as unknown as JobContext["think"];
  return { think, asked };
}

async function main() {
  // Nothing wrong: one write, one check.
  const clean = scripted([{ draft: {} }, { facts: { problems: [] } }]);
  assert.equal((await writeFirstEmail(clean.think, "{}", target, "a site")).body, body);

  // A claim is taken out and the result read once more, never a third time.
  const twice = scripted([{ draft: {} }, { facts }, { facts: { problems: [{ line: 2, claim: "New", fix: "" }] } }]);
  assert.ok(!(await writeFirstEmail(twice.think, "{}", target, "a site")).body.includes("New patients"));
  assert.equal(twice.asked.length, 3);

  // Too little left: the writer starts over, told what it made up, and that one is checked too.
  const thin = scripted([{ draft: {} }, { facts: { problems: [1, 2, 3, 4].map((line) => ({ line, claim: `claim ${line}`, fix: "" })) } }, { draft: { subject: "Again" } }, { facts: { problems: [] } }]);
  assert.equal((await writeFirstEmail(thin.think, "{}", target, "a site")).subject, "Again");
  assert.ok(thin.asked[2].prompt.includes("- claim 3"));

  // A site that was not read is said to be missing, to the writer and to the checker.
  const blind = scripted([{ draft: {} }, { facts: { problems: [] } }]);
  await writeFirstEmail(blind.think, "{}", target, "");
  assert.ok(blind.asked.every((a) => a.prompt.includes("<their_website> is missing")));

  console.log("outreach facts: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
