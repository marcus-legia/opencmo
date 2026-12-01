/**
 * Runs the real post job (draft → code check → checker → fix) against a real model, on an in-memory store: nothing is
 * read from or written to a database. Prints each version that reached Approvals and what the gate says about it.
 * COSTS API MONEY (a few Sonnet and Haiku calls per post).
 *
 *     cd apps/web && ANTHROPIC_API_KEY=… npx tsx scripts/try-post.mts <input.json>
 *
 * input.json: { docs: Documents, news?: { name, summary, hook } }.
 */
import { readFileSync } from "node:fs";

import { memoryStore } from "../lib/cmo/jobs/memory-store";
import { drainCmoQueue } from "../lib/cmo/jobs/runner";
import { slopPatterns } from "../lib/cmo/slop";

// TRY_FAKE=1 checks the script itself with the scripted stand-ins, for free.
process.env.OPENCMO_AGENT_FAKE = process.env.TRY_FAKE === "1" ? "1" : "";
const input = JSON.parse(readFileSync(process.argv[2]!, "utf8"));

const posts = [
  { label: "X News", news: true, idea: "A post on today's X News story about AI and SaaS" },
  { label: "SaaS opinion", news: false, idea: "Our opinion on why B2B SaaS founders get views on X but no signups" },
];

for (const post of posts) {
  const m = memoryStore(input.docs, []);
  if (post.news && input.news) {
    m.news.push({ rowId: "try", storyId: "1994000000000009999", topicKey: "try", postIds: [], takenAt: new Date().toISOString(), storyUpdatedAt: null, relevant: true, ...input.news });
  }
  const run = m.enqueue("post_draft", { idea: post.idea, brief: post.idea, ...(post.news ? { news: true } : {}), platform: "X" });
  await drainCmoQueue(m.store);
  console.log(`\n=== ${post.label}: ${run.status}${run.error ? ` (${run.error})` : ""}`);
  for (const step of run.steps ?? []) console.log(`  · ${step.tool}: ${step.label}`);
  const item = m.items.find((i) => i.status === "in_review");
  const versions = (item?.body.versions as { text: string }[] | undefined) ?? (item?.body.text ? [{ text: String(item.body.text) }] : []);
  versions.forEach((v, i) => console.log(`\n--- version ${i + 1} (gate: ${slopPatterns(v.text).join(", ") || "clean"})\n${v.text}`));
}
