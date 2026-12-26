import assert from "node:assert/strict";

import type { RadarView } from "./view";
import { emailSteps, isWorking, landedKey, readStep, workLines, writeStep, writingNow, type RadarWork } from "./work";

const waiting = [
  { name: "Harbor Dental", site: "harbor.test" },
  { name: "", site: "noname.test" },
];
const steps = (label: string, status = "running") => [{ tool: "read", label: "Find people waiting for a first email", status: "done" }, { tool: "x", label, status }];
const work = (over: Partial<RadarWork> = {}): RadarWork => ({ searching: null, reading: false, writing: null, ...over });

// The run's last step says whose turn it is; a finished step, an unknown one or none names nobody.
assert.deepEqual(writingNow(steps(readStep("Harbor Dental")), waiting, 2), { step: "reading", target: waiting[0], left: 2 });
assert.equal(writingNow(steps(writeStep("Harbor Dental")), waiting, 2).step, "writing");
assert.equal(writingNow(steps(writeStep("noname.test")), waiting, 2).target?.name, "noname.test", "no name: the site, as the job says it");
for (const nobody of [steps(writeStep("Harbor Dental"), "done"), steps("Save the email to Harbor Dental"), [], null]) {
  assert.deepEqual(writingNow(nobody, waiting, 2), { step: "starting", target: null, left: 2 });
}

const writing = writingNow(steps(writeStep("Harbor Dental")), waiting, 4);
assert.deepEqual(workLines(work({ writing, searching: { queued: false, found: 3, need: 10 } })), { now: "Writing to Harbor Dental", far: "3 more to write after this one." });
assert.equal(workLines(work({ writing: { ...writing, left: 1 } })).far, "The last one for now.");
assert.equal(workLines(work({ searching: { queued: false, found: 1, need: 10 } })).far, "1 business found so far, of 10.");
assert.equal(workLines(work({ searching: { queued: true, found: 0, need: 10 } })).now, "Your search starts in a moment", "in line is not searching");

assert.equal(isWorking(work()), false);
assert.equal(isWorking(work({ reading: true })), true);
assert.notEqual(landedKey(work({ writing })), landedKey(work({ writing: { ...writing, left: 3 } })), "an email landed");
assert.equal(landedKey(work({ writing })), landedKey(work({ writing: { ...writing, step: "reading" } })), "another step alone reads nothing again");

// Setup's last two lines follow the radar's own state: a search that failed says so, one that is off is not promised.
const radar = (status: string, people: unknown[] = [], enabled = true) =>
  ({ settings: { enabled, status, detail: {} }, people, conversations: [], drafting: false }) as unknown as RadarView;
const written = { state: "waiting", draft: { subject: "s", body: "b", edited: false } };
const states = (view: RadarView | null, w: RadarWork | null = null, ready = true) => emailSteps(view, w, ready).map((s) => `${s.id}:${s.state}`);
assert.deepEqual(states(null, null, false), ["find:waiting", "write:waiting"]);
assert.deepEqual(states(radar("running")), ["find:running", "write:waiting"]);
assert.deepEqual(states(radar("enough", [{ state: "waiting", draft: null }]), work({ writing })), ["find:done", "write:running"]);
assert.deepEqual(states(radar("enough", [written])), ["find:done", "write:done"]);
assert.deepEqual(states(radar("running", [{ state: "waiting", draft: null }]), work({ writing })), ["find:done", "write:running"], "the lists are a moment behind the job");
assert.deepEqual(states(radar("enough"), work({ writing })), ["find:done", "write:running"], "a demo does not list who has no email yet");
assert.equal(emailSteps(radar("failed"), null, true)[0]!.note, "did not finish");
assert.equal(emailSteps(radar("short"), null, true)[0]!.note, "nobody yet");
assert.deepEqual(states(radar("off", [], false)), []);

console.log("outreach work: ok");
