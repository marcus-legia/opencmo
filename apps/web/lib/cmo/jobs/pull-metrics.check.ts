/**
 * Reading the numbers: one row per post and channel, X read publicly on Saturday when Zernio has no number for it.
 *
 *   cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/pull-metrics.check.ts
 */

import assert from "node:assert/strict";

import type { PublishAnalytics, ZernioPostMetric } from "@/lib/departments/publish/analytics";
import { dueLoops } from "../loops";
import { memoryStore } from "./memory-store";
import { xReadsDue, zernioRows } from "./pull-metrics";
import { drainCmoQueue } from "./runner";
import type { ItemRow, ZernioPostRow } from "./types";

process.env.OPENCMO_AGENT_FAKE = "1";

const slot = (o: Partial<ZernioPostRow>): ZernioPostRow => ({ item_id: "p1", external_id: "z1", external_url: null, platform: "threads", social_account_id: "a", zernio_account_id: "za", published_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), ...o });
const read = (o: Partial<ZernioPostMetric>): ZernioPostMetric => ({ ids: ["z1"], platform: "threads", zernioAccountId: "za", url: null, views: 10, impressions: null, likes: 1, replies: 0, reposts: 0, engagements: 1, ...o });

async function main() {
  // A shared post keeps both channels' numbers.
  const two = zernioRows(
    [slot({ external_id: "z1", platform: "threads" }), slot({ external_id: "z2", platform: "x", zernio_account_id: "zx" })],
    [read({ ids: ["z1"], views: 10 }), read({ ids: ["z2"], platform: "x", zernioAccountId: "zx", views: 0, impressions: 700 })],
  );
  assert.deepEqual(two.map((r) => [r.item_id, r.platform, r.views, r.impressions]), [["p1", "threads", 10, null], ["p1", "x", 0, 700]]);
  // One Zernio post sent to two accounts: each slot takes its own account's numbers.
  const one = zernioRows(
    [slot({ platform: "threads" }), slot({ platform: "x", zernio_account_id: "zx" })],
    [read({ views: 10 }), read({ platform: "x", zernioAccountId: "zx", impressions: 700 })],
  );
  assert.deepEqual(one.map((r) => [r.platform, r.impressions]), [["threads", null], ["x", 700]]);
  // X with its numbers switched off at Zernio: zeros and blanks are "not read", so the public reading takes over.
  assert.deepEqual(zernioRows([slot({ platform: "x" })], [read({ platform: "x", views: 0, impressions: 0, likes: 0 })]), []);
  assert.equal(zernioRows([slot({})], [read({ views: 0, impressions: 0 })]).length, 1, "a Threads post nobody saw is a real zero");

  // X is read once a week, the day before the review; one asked for is read whatever the day.
  assert.equal(xReadsDue({ source: "schedule" }, "2026-12-19"), true, "Saturday");
  assert.equal(xReadsDue({ source: "schedule" }, "2026-12-20"), false, "Sunday");
  assert.equal(xReadsDue({}, "2026-12-16"), true, "asked for");
  const base = { weekday: 6, duePost: null, competitorHandles: 0, publishedRecently: 2, socialReader: true };
  assert.deepEqual(dueLoops(base).map((r) => r.kind), ["pull_metrics"], "Saturday reads the week's numbers");
  assert.deepEqual(dueLoops({ ...base, weekday: 3 }), [], "no connected account: nothing to read midweek");
  assert.deepEqual(dueLoops({ ...base, weekday: 3, connectedAccounts: 1 }).map((r) => r.kind), ["pull_metrics"], "a connected account is read daily");

  // The whole job: a shared post through Zernio, X switched off there. Threads comes from Zernio, X from the public reading.
  const mem = memoryStore({ product: { name: "Paylane" } } as Parameters<typeof memoryStore>[0]);
  const item = { id: "p1", run_id: null, department: "post", platform: "X", day: "2026-12-16", idea: "x", reason: "", status: "published", priority: "medium", body: { text: "The invoice isn't late." }, final_text: null, external_url: null, decided_at: null, published_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), created_at: new Date().toISOString() } as unknown as ItemRow;
  mem.items.push(item);
  mem.zernio.profileId = "prof";
  mem.zernio.accounts.push({ id: "a", platform: "threads", handle: "@me", zernio_account_id: "za" }, { id: "b", platform: "x", handle: "@me", zernio_account_id: "zx" });
  mem.zernio.posts.push(slot({ external_id: "z1" }), slot({ external_id: "z2", platform: "x", zernio_account_id: "zx", external_url: "https://x.com/me/status/42" }));
  const analytics: PublishAnalytics = { name: "fake", posts: async () => [read({ ids: ["z1"], views: 10 }), read({ ids: ["z2"], platform: "x", zernioAccountId: "zx", views: null, impressions: null, likes: null, replies: null, reposts: null, engagements: null })], accountDays: async () => [] };
  const run = mem.enqueue("pull_metrics");
  await drainCmoQueue(mem.store, { analytics });
  assert.equal(run.status, "done", String(run.error));
  assert.deepEqual(mem.metrics.map((m) => [m.platform, m.source, m.views]).sort(), [["threads", "zernio", 10], ["x", "public", 1840]]);
  console.log("pull-metrics.check: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
