/**
 * The onboarding run's guards: planning that never takes the pillars away, lookups on the founder's ledger, and a scan
 * that asks for a plan before it reads anything.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/onboard.check.ts
 */
import assert from "node:assert/strict";

import { ApiError } from "@/lib/api/errors";
import type { SupabaseClient } from "@/lib/api/handler";
import { recordSpend } from "@/lib/spend/record";

import { onLedger, requireOnboardRun, within } from "./onboard";

type Run = { status: string; created_at: string };
function db(runs: Run[], paid: boolean, calls: string[] = []): SupabaseClient {
  const query: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order"]) query[m] = () => query;
  query.limit = async () => ({ data: runs, error: null });
  return {
    from: () => query,
    rpc: async (name: string) => (calls.push(name), name === "cmo_require_paid" && !paid ? { data: null, error: { code: "P0402", message: "Pick a plan to keep going." } } : { data: null, error: null }),
  } as unknown as SupabaseClient;
}

async function main() {
  // Slow planning gives way to what the founder has; a quick one is used.
  assert.deepEqual(await within(new Promise<number[]>(() => {}), 10, []), []);
  assert.deepEqual(await within(Promise.resolve([1]), 1000, []), [1]);
  assert.deepEqual(await within(new Promise<number[]>((done) => setTimeout(() => done([1]), 50)), -5, []), [], "no time left");

  // A lookup made while planning is recorded for this founder and run.
  const calls: string[] = [];
  await onLedger(db([], true, calls), "u1", "r1", () => recordSpend("scrapecreators", "lurk:/v1/reddit/search", { call: 1 }));
  assert.deepEqual(calls, ["provider_usage_record"]);

  // The same rules as `start_cmo_run`, before the website is read.
  const at = (hoursAgo: number, status = "done"): Run => ({ status, created_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString() });
  const status = (runs: Run[], paid: boolean) => requireOnboardRun(db(runs, paid), "u1").then(() => 200, (e: unknown) => (e as ApiError).status);
  assert.equal(await status([], false), 200, "the first run is free");
  assert.equal(await status([at(50)], false), 402, "one scan, no second");
  assert.equal(await status([at(50, "failed")], false), 200, "a run that failed on our side does not count");
  assert.equal(await status([at(50), at(60)], true), 200);
  assert.equal(await status([at(50, "failed"), at(60, "failed")], false), 200, "nor two");
  assert.equal(await status([1, 2, 3, 4, 5].map((h) => at(h)), true), 409, "five a day");
  assert.equal(await status([at(0.01, "running")], true), 409, "one at a time");
  assert.equal(await status([at(1, "running")], true), 200, "a run that died long ago does not block");
  console.log("onboard.check: ok");
}
void main();
