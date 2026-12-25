/**
 * One founder's week against the real services, on an in-memory store: nothing is read from or written to a database.
 * Finds ideas (Lurk, Sonnet, Opus), plans the week (code, Opus words the angles) and writes today's posts.
 * COSTS API MONEY: about 25 Lurk lookups, and a few model calls per post.
 *
 *     cd apps/web && ANTHROPIC_API_KEY=… LURK_API_KEY=… NODE_OPTIONS=--conditions=react-server npx tsx scripts/try-week.mts
 */
import { memoryStore } from "../lib/cmo/jobs/memory-store";
import { drainCmoQueue } from "../lib/cmo/jobs/runner";
import type { Documents, QueuedRun } from "../lib/cmo/jobs/types";
import { storedPlan } from "../lib/cmo/week-schedule";

const docs = {
  product: { name: "BrightNest", one_liner: "Weekly house cleaning for busy families in Leeds", category: "House cleaning", audience: "Busy families", features: ["The same cleaner every visit", "We bring our own products"] },
  strategy: { icp: "Families with two working parents" },
  post_plan: {
    topics: [], rhythm: "", channels: ["x", "threads", "linkedin"],
    pillars: [["The order you clean in", "Finish faster without cleaning twice"], ["What not to mix", "Keep surfaces and people safe"], ["Between visits", "Keep a home tidy in minutes a day"]].map(([name, promise]) => ({ name, promise, standing: "", proof: "reasoned", evidence: [], formats: [] })),
  },
} as unknown as Documents;

const m = memoryStore(docs, []);
m.posting.plan = { text: { x: 1, threads: 1, linkedin: 1, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 }, days: [1, 2, 3, 4, 5] };
const say = (run: QueuedRun, since: number) => {
  console.log(`\n=== ${run.kind}: ${run.status}${run.error ? ` (${run.error})` : ""}, ${Math.round((Date.now() - since) / 1000)} s, ${JSON.stringify(run.output ?? null)?.slice(0, 200)}`);
  for (const step of run.steps ?? []) console.log(`  · ${step.label}`);
};
const go = async (kind: string, input: Record<string, unknown> = {}) => {
  const since = Date.now();
  const run = m.enqueue(kind as never, input as never);
  await drainCmoQueue(m.store);
  say(run as never, since);
};

await go("refresh_ingredients");
for (const i of m.ingredients) console.log(`  [${i.pillar}] ${i.kind} ${i.score ?? "-"}\n    ${i.line}\n    “${i.quote.slice(0, 160)}” ${i.place}`);
await go("plan_week", { source: "schedule" });
const planned = m.items.filter((i) => i.department === "post");
for (const i of planned) console.log(`  ${i.day} ${JSON.stringify(i.body.targets)} ${i.status} ${storedPlan(i.body)?.pillar ?? "-"} / ${storedPlan(i.body)?.format ?? "-"}\n    ${i.idea}`);
for (const i of m.items.filter((p) => p.status === "in_review")) console.log(`\n--- ${JSON.stringify(i.body.targets)} ${i.idea}\n${String(i.body.text)}\n${((i.body.versions as { text: string }[] | undefined) ?? []).slice(1).map((v) => `\n  or: ${v.text.split("\n")[0]}`).join("")}`);
