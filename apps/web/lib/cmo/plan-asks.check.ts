/**
 * When Post > Plan still has to ask the founder its two questions.
 *
 *   npx tsx lib/cmo/plan-asks.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@supabase/supabase-js";

import { postPlanAsks } from "./plan-asks";

const client = (result: { data: unknown; error: unknown }) =>
  ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => result }) }) }) }) as unknown as SupabaseClient;
const plan = (over: Record<string, unknown> = {}) => client({ data: { body: { pillars: [{ name: "A" }], ...over } }, error: null });

async function main() {
  // A hint, never a failure: an unreadable document and a founder with no plan yet are both "do not ask".
  assert.equal(await postPlanAsks(client({ data: null, error: { message: "boom" } })), false);
  assert.equal(await postPlanAsks(client({ data: null, error: null })), false);
  assert.equal(await postPlanAsks(client({ data: { body: {} }, error: null })), false, "no pillars yet: setup is already walking them through it");
  assert.equal(await postPlanAsks(client({ data: { body: { pillars: [] } }, error: null })), false);

  // With pillars to look at, it asks until a person has saved the plan themselves.
  assert.equal(await postPlanAsks(plan()), true, "written from the website, nobody has checked it");
  assert.equal(await postPlanAsks(plan({ reviewed_at: "2026-12-13T08:00:00.000Z" })), false, "the founder checked it");
  assert.equal(await postPlanAsks(plan({ reviewed_at: "   " })), true, "whitespace is not a check");
  // `created_by` was the first signal and it was wrong: onboarding's last step writes this document as the founder.
  assert.equal(await postPlanAsks(client({ data: { body: { pillars: [{ name: "A" }] }, created_by: "user" }, error: null })), true,
    "a plan written by the website still asks, whatever created_by says");
}

main().then(
  () => console.log("plan-asks.check: ok"),
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
