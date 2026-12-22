/**
 * X threads without a network. Ferreto writes none since 2026-12-22 (owner), but a thread approved before still goes out:
 * the publish contract, Zernio's `threadItems` body and the fired slot carrying the approved thread.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/departments/publish/thread.check.ts
 */
import assert from "node:assert/strict";

import { adapterInput, type FiredSlot } from "@/lib/cmo/jobs/publish-post";

import { PublishDeliverableSchema, type PublishDeliverable, type PublishSlot } from "./types";
import { postBody } from "./zernio";

const good = ["The first post.", "The second.", "The third.", "The fourth.", "The fifth."];

async function main() {
  // The publish contract: 5–8 posts of at most 280, a post whose text is the first one.
  const deliverable: PublishDeliverable = { id: "00000000-0000-4000-8000-0000000000a1", kind: "post", text: good[0]!, title: null, media: [], thread: good };
  assert.ok(PublishDeliverableSchema.safeParse(deliverable).success);
  assert.ok(!PublishDeliverableSchema.safeParse({ ...deliverable, thread: good.slice(0, 4) }).success, "too short");
  assert.ok(!PublishDeliverableSchema.safeParse({ ...deliverable, text: "Something else" }).success, "text must be the first post");
  assert.ok(!PublishDeliverableSchema.safeParse({ ...deliverable, thread: [...good.slice(0, 5), "x".repeat(281)] }).success, "280 per post");

  // Zernio: one post with threadItems, item 0 the root; media only on the root.
  const slot: PublishSlot = { id: "00000000-0000-4000-8000-0000000000b1", platform: "x", zernioAccountId: "acc-x", idempotencyKey: "slot:1", publishAt: "2026-11-02T09:00:00Z", fields: { platform: "x" } } as PublishSlot;
  const bodyOut = postBody({ ...deliverable, media: [{ url: "https://media.zernio.com/a.png", contentType: "image/png" }] }, slot) as {
    platforms: { platformSpecificData: { threadItems: { content: string; mediaItems?: unknown[] }[] } }[];
    mediaItems?: unknown;
  };
  const items = bodyOut.platforms[0]!.platformSpecificData.threadItems;
  assert.deepEqual(items.map((i) => i.content), good);
  assert.ok(items[0]!.mediaItems && !items[1]!.mediaItems, "media on the root post only");
  assert.equal(bodyOut.mediaItems, undefined, "not twice at the top level");

  // A fired X slot carries the approved thread; another platform never does.
  const fired = {
    id: slot.id, status: "due", platform: "x", mode: "publish", accountId: "sa", zernioAccountId: "acc-x", accountStatus: "connected",
    publishAt: slot.publishAt, windowEndsAt: slot.publishAt, options: {}, idempotencyKey: "k", approvalStatus: "approved",
    snapshot: { deliverable_id: deliverable.id, kind: "post" },
    current: { content_hash: "h", text: good[0]!, title: null, clip_id: null, thread: good },
  } as unknown as FiredSlot;
  assert.deepEqual(adapterInput(fired, null).deliverable.thread, good);
  assert.equal(adapterInput({ ...fired, platform: "threads" } as FiredSlot, null).deliverable.thread, undefined);

  console.log("thread: the publish contract, Zernio threadItems");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
