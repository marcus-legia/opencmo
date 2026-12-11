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
const body = (over: Record<string, unknown>) => client({ data: { body: { pillars: [{ name: "A" }], ...over } }, error: null });

async function main() {
  // A hint, never a failure: an unreadable document and a founder with no plan yet are both "do not ask".
  assert.equal(await postPlanAsks(client({ data: null, error: { message: "boom" } })), false);
  assert.equal(await postPlanAsks(client({ data: null, error: null })), false);
  assert.equal(await postPlanAsks(client({ data: { body: {} }, error: null })), false, "no pillars yet: setup is already walking them through it");
  assert.equal(await postPlanAsks(client({ data: { body: { pillars: [] } }, error: null })), false);

  // With pillars to improve, it asks until the first question has a real answer.
  assert.equal(await postPlanAsks(body({})), true);
  assert.equal(await postPlanAsks(body({ founder_knows: "" })), true);
  assert.equal(await postPlanAsks(body({ founder_knows: "   " })), true, "whitespace is not an answer");
  assert.equal(await postPlanAsks(body({ founder_knows: "They buy a list of 5,000 and send one email to all of them." })), false);
  // The number is the second question: answering it alone does not stop the reminder for the first.
  assert.equal(await postPlanAsks(body({ founder_number: "1 in 12 replies" })), true);
}

main().then(
  () => console.log("plan-asks.check: ok"),
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
