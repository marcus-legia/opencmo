/**
 * The setup card's lines and its end.
 *
 *     cd apps/web && npx tsx lib/cmo/onboard-status.check.ts
 */
import assert from "node:assert/strict";

import { HAND_OVER_MS, SETUP_MAX_MS, handingOver, setupSteps, setupWorking, type OnboardingStatus } from "./onboard-status";

const at = Date.parse("2026-12-26T08:00:00Z");
const base: OnboardingStatus = {
  run: { id: "r", status: "running", error: null, steps: [], createdAt: new Date(at).toISOString() },
  email: null, scan: null, plan: null, draft: null, reddit: null,
};
const show = (status: OnboardingStatus) => setupSteps(status).map((step) => `${step.id}:${step.state}`);

// Five documents are one line, and it is done only when all five are.
assert.deepEqual(show({ ...base, run: { ...base.run!, steps: [{ id: "site", status: "done" }, { id: "product", status: "done" }, { id: "strategy", status: "running" }] } }), [
  "site:done", "documents:running", "pillars:waiting", "email:waiting", "plan:waiting", "draft:waiting",
]);
const done: OnboardingStatus = { ...base, run: { ...base.run!, status: "done" } };
assert.deepEqual(show({ ...done, email: "queued", scan: "running", plan: "done", draft: "failed", reddit: "queued" }), [
  "site:done", "documents:done", "pillars:done", "email:running", "scan:running", "plan:done", "draft:failed", "reddit:running",
]);

// Working while the run or anything it started is; over when they end, whatever their end, or after a while.
assert.equal(setupWorking(base, at + 60_000), true);
assert.equal(setupWorking({ ...base, run: { ...base.run!, status: "failed" } }, at), false);
assert.equal(setupWorking({ ...base, run: null }, at), false);
assert.equal(setupWorking({ ...done, plan: "running" }, at), true);
assert.equal(setupWorking({ ...done, plan: "done", draft: "failed", email: "done" }, at), false);
assert.equal(setupWorking({ ...done, plan: "running" }, at + SETUP_MAX_MS + 1), false, "a stuck job does not keep the card up");

// Between two jobs nothing runs for a moment: that is not the end, unless every line has ended or it lasts.
const between = setupSteps({ ...done, email: "done" });
assert.equal(handingOver(between, at, at + 3_000), true);
assert.equal(handingOver(between, at, at + HAND_OVER_MS), false);
assert.equal(handingOver(between, null, at), false, "a page that saw no work waits for none");
assert.equal(handingOver(setupSteps({ ...done, email: "done", plan: "done", draft: "failed" }), at, at + 1_000), false);

console.log("onboard-status.check: every check passed");
