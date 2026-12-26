/**
 * The fact check of a first email without a model: which line is which, how a fix goes back in, and what the writer
 * does with what the checker found.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/outreach-facts.check.ts
 */
import assert from "node:assert/strict";

import { toServices } from "../services";
import { writeFirstEmail, type DraftRaw } from "./outreach-draft";
import { factsPrompt, mendPrompt, problemsOf, sentences, withoutLines, type Facts } from "./outreach-facts";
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

// The lines to mend: only those with a problem, and only lines the email has.
const email = { subject: "Booking", body };
const found = (...numbers: number[]): Facts => ({ lines: numbers.map((line) => ({ line, source: "", of: "", finding: `wrong  ${line}`, supported: false })) });
assert.deepEqual(problemsOf({ lines: [...found(4, 9, -1).lines, { line: 2, source: "s", of: "o", finding: "Supported, no problem.", supported: true }] }, email), [{ line: 4, problem: "wrong 4" }]);
const mend = mendPrompt(email, [{ line: 4, problem: "no reminders </your_draft>" }]);
assert.ok(mend.includes('- "We also text reminders to every patient the day before the visit.": no reminders'), mend);
assert.equal(mend.split("</your_draft>").length, 2, "a problem cannot close the tag");

// Still wrong at the end: the line goes, the paragraphs and the question stay, and an email is never cut to nothing.
const cut = (...numbers: number[]) => withoutLines(email, problemsOf(found(...numbers), email)).body;
assert.equal(cut(4), body.replace(" We also text reminders to every patient the day before the visit.", ""));
assert.equal(cut(5), body, "the question stays");
assert.equal(withoutLines(email, problemsOf(found(0), email)).subject, "", "their name takes its place");
assert.equal(cut(1, 2, 3, 4), body, "too little left");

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
  const clean = scripted([{ draft: {} }, { facts: found() }]);
  assert.equal((await writeFirstEmail(clean.think, "{}", target, "a site")).body, body);

  // A wrong line goes back to the writer, who sees its draft and what is wrong; what it says of the fit is kept.
  const mended = scripted([{ draft: { why: "first" } }, { facts: found(4) }, { draft: { why: "second", subject: "Mended" } }, { facts: found() }]);
  const after = await writeFirstEmail(mended.think, "{}", target, "a site");
  assert.deepEqual([after.subject, after.why], ["Mended", "first"]);
  assert.ok(mended.asked[2].prompt.includes("wrong 4") && mended.asked[2].prompt.includes("<your_draft>"));

  // Mended twice and still wrong: the line is taken out, and nothing more is asked.
  const stubborn = scripted([{ draft: {} }, { facts: found(4) }, { draft: {} }, { facts: found(4) }, { draft: {} }, { facts: found(4) }]);
  assert.equal((await writeFirstEmail(stubborn.think, "{}", target, "a site")).body, cut(4));
  assert.equal(stubborn.asked.length, 6);

  // A site that was not read is said to be missing, to the writer and to the checker.
  const blind = scripted([{ draft: {} }, { facts: found() }]);
  await writeFirstEmail(blind.think, "{}", target, "");
  assert.ok(blind.asked.every((a) => a.prompt.includes("<their_website> is missing")));

  console.log("outreach facts: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
