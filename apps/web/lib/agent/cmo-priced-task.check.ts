/**
 * Charge before running (cmo-review-2 S3.5): competitor research asked for in the CMO chat stops at a card with its
 * price, and nothing is queued or held until the founder approves it. (The Sales scan was the other priced task; it
 * was deleted on 2026-12-18.)
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/agent/cmo-priced-task.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@/lib/api/handler";
import { JOB_PRICES } from "@/lib/cmo/jobs/progress";

import { pricedTaskCard } from "./cmo-tools";
import { cmoScope } from "./scope";

const RUN = "33333333-3333-4333-8333-333333333333";

/** Records every RPC; `enqueue_cmo_run` answers a finished run so no background drain starts. */
function fake() {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const query = { select: () => query, maybeSingle: async () => ({ data: null, error: null }) };
  const client = {
    from: () => query,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      return { data: { id: RUN, kind: args.p_kind, status: "done", created_at: "2026-11-08T10:00:00Z" }, error: null };
    },
  } as unknown as SupabaseClient;
  return { client, rpcs };
}

async function main() {
  process.env.SCRAPECREATORS_API_KEY = "sc-test";
  const call = (input: Record<string, unknown>) => ({ id: "toolu_1", name: "create_task", input });

  // The card: its price is the job's, and it names the handles it will study.
  const research = pricedTaskCard({ agent: "research", brief: "What hooks work for them", handles: ["@rival"] });
  assert.equal(research?.card.credits, JOB_PRICES.competitor_research);
  assert.equal(research?.card.credits, 2);
  assert.ok(research?.card.changes.some((line) => line.includes("@rival")));

  // No card: a draft or a plan (1 credit, the CMO's everyday work), a dated task (a calendar item), input it refuses.
  for (const input of [
    { agent: "x_writer", brief: "A post about pricing", when: "now" },
    { agent: "planner", brief: "A balanced week", when: "now" },
    { agent: "research", brief: "What hooks work for them", when: "2026-11-10" },
    { agent: "research", brief: "x" },
    // create_task refuses `thread` on research: refused at once, not after the founder approved a card.
    { agent: "research", brief: "What hooks work for them", when: "now", thread: true },
    // A video the founder already has is a free reminder, not a script.
    { agent: "video", brief: "Post the demo I recorded", have_video: true },
  ]) assert.equal(pricedTaskCard(input), null, JSON.stringify(input));
  // Wave 4b: the chat no longer orders a video script.
  assert.equal(pricedTaskCard({ agent: "video", brief: "A 30 second demo", when: "2026-11-20" }), null, "no video agent");

  // In the chat: the research asked for stops at a card, and nothing is queued or held.
  const { client, rpcs } = fake();
  const scope = cmoScope(client);
  const asked = call({ agent: "research", brief: "What hooks work for them", when: "now", handles: ["@rival"] });
  const plan = await scope.plan!(asked);
  assert.equal(plan.kind, "approval", "research asked in chat stops at a card");
  assert.equal(plan.kind === "approval" ? plan.card?.credits : undefined, 2);
  assert.equal(rpcs.length, 0, "nothing runs before the card is approved");
  assert.equal((await scope.plan!(call({ agent: "x_writer", brief: "A post about pricing", when: "now" }))).kind, "run", "a draft still runs at once");

  // Declined: nothing runs. Approved: the task as priced is queued, once.
  const input = plan.kind === "approval" ? plan.input : null;
  const declined = await scope.decide!(asked, input, false);
  assert.equal(declined.wrote, false);
  assert.equal(rpcs.length, 0, "a declined card spends nothing");
  const approved = await scope.decide!({ ...asked, input: { agent: "research", brief: "something else entirely", when: "now" } }, input, true);
  assert.equal(approved.outcome.ok, true, approved.outcome.content);
  const queued = rpcs.filter((rpc) => rpc.name === "enqueue_cmo_run");
  assert.equal(queued.length, 1);
  assert.equal(queued[0]?.args.p_kind, "competitor_research");
  assert.equal((queued[0]?.args.p_input as { brief?: string }).brief, "What hooks work for them", "the task on the card runs, not a changed one");

  const { runCmoTool } = await import("./cmo-tools");

  // The Reddit agent from the chat (2026-12-17): it needs its community, it runs now, and it takes nothing else.
  const reddit = fake();
  const noCommunity = await runCmoTool(reddit.client, "create_task", { agent: "reddit_writer", brief: "Why we stopped queueing posts", when: "now" });
  assert.ok(!noCommunity.ok && /which community/.test(noCommunity.content), noCommunity.content);
  const datedReddit = await runCmoTool(reddit.client, "create_task", { agent: "reddit_writer", brief: "Why we stopped queueing posts", when: "2026-12-20", community: "SaaS" });
  assert.ok(!datedReddit.ok && /written now; when must be/.test(datedReddit.content), datedReddit.content);
  const withThread = await runCmoTool(reddit.client, "create_task", { agent: "reddit_writer", brief: "Why we stopped queueing posts", when: "now", community: "SaaS", thread: true });
  assert.ok(!withThread.ok && /thread is for x_writer only/.test(withThread.content), withThread.content);
  const communityElsewhere = await runCmoTool(reddit.client, "create_task", { agent: "x_writer", brief: "Why we stopped queueing posts", when: "now", community: "SaaS" });
  assert.ok(!communityElsewhere.ok && /community is for the Reddit agents only/.test(communityElsewhere.content), communityElsewhere.content);
  const started = await runCmoTool(reddit.client, "create_task", { agent: "reddit_writer", brief: "Why we stopped queueing posts", when: "now", community: "r/SaaS" });
  assert.ok(started.ok, started.content);
  assert.match(started.summary, /Writing a post for r\/SaaS/, "the founder is told which community");
  assert.equal(reddit.rpcs.filter((r) => r.name === "enqueue_cmo_run").length, 1, "one run queued");

  // The Reddit scan from the chat (2026-12-18): same community rule, and `window` belongs to it alone.
  const scan = fake();
  const windowElsewhere = await runCmoTool(scan.client, "create_task", { agent: "reddit_writer", brief: "Read it", when: "now", community: "SaaS", window: "day" });
  assert.ok(!windowElsewhere.ok && /window is for reddit_scanner only/.test(windowElsewhere.content), windowElsewhere.content);
  const read = await runCmoTool(scan.client, "create_task", { agent: "reddit_scanner", brief: "What r/SaaS reads", when: "now", community: "r/SaaS", window: "day" });
  assert.ok(read.ok, read.content);
  assert.match(read.summary, /Reading r\/SaaS/, "the founder is told which community");
  const queuedScan = scan.rpcs.filter((r) => r.name === "enqueue_cmo_run");
  assert.equal(queuedScan.length, 1);
  assert.equal(queuedScan[0]?.args.p_kind, "reddit_scan");
  // As the founder wrote it; `reddit_scan` is the one place that keys a community name (`subName`).
  assert.deepEqual((queuedScan[0]?.args.p_input as { subs?: string[] }).subs, ["r/SaaS"]);

  delete process.env.SCRAPECREATORS_API_KEY;
  console.log("cmo priced tasks: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
