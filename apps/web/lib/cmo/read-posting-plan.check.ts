/**
 * The plan a change starts from: the founder's, or the default over every channel they have.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/read-posting-plan.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@/lib/api/handler";
import { readPostingPlan } from "./read-posting-plan";

const client = (tables: Record<string, { data: unknown; error?: unknown }>) =>
  ({
    from: (table: string) => {
      const answer = { error: null, ...tables[table] };
      const query = { select: () => query, eq: () => query, maybeSingle: async () => answer, then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) };
      return query;
    },
  }) as unknown as SupabaseClient;

async function main() {
  const accounts = { data: [{ platform: "threads" }, { platform: "linkedin" }] };
  const fresh = await readPostingPlan(client({ profiles: { data: { posting_plan: null } }, social_accounts: accounts, marketing_documents_latest: { data: { body: { channels: ["x"] } } } }));
  assert.equal(fresh.saved, false);
  assert.deepEqual(fresh.plan.text, { x: 1, threads: 1, linkedin: 1, facebook: 0 }, "never saved: every channel they have or chose");
  const theirs = { text: { x: 2, threads: 0, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } };
  const kept = await readPostingPlan(client({ profiles: { data: { posting_plan: theirs } }, social_accounts: accounts, marketing_documents_latest: { data: null } }));
  assert.deepEqual([kept.saved, kept.plan.text], [true, theirs.text], "a saved plan is theirs as it is");
  await assert.rejects(readPostingPlan(client({ profiles: { data: null }, social_accounts: { data: null, error: { message: "x" } }, marketing_documents_latest: { data: null } })), /Could not read/, "a failed read changes nothing");
  console.log("read-posting-plan.check: ok");
}
void main();
