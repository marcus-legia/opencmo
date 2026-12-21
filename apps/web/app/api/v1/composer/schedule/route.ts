import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

/**
 * Schedule what the founder wrote in the Composer (owner, 2026-12-20: "composer vẫn dùng zernio nhưng có quyền chọn
 * ngày giờ đăng riêng hoặc nút schedule automation"). With `at`, it goes out then; without, at the next free time of the
 * plan. A Threads chain comes as `chain`, one entry per box. `replaces`: the draft opened with "Open in Composer", which
 * this post takes the place of (owner, 2026-12-21). `composer_schedule` holds every rule.
 */
const Body = z
  .object({
    platform: z.enum(["x", "threads", "linkedin", "facebook"]),
    text: z.string().max(10000),
    chain: z.array(z.string().max(500)).min(2).max(25).optional(),
    at: z.iso.datetime({ offset: true }).optional(),
    replaces: z.uuid().optional(),
  })
  .strict();

export type ComposerScheduled = { item_id: string; slot_id: string; platform: string; publish_at: string; status: string; note: string | null };

export const POST = withApi(
  { body: Body, rateLimit: { bucket: "schedule", limit: 120, windowSeconds: 3600 } },
  async ({ supabase, body }) =>
    rpcOrThrow<ComposerScheduled>(supabase, "composer_schedule", {
      p_platform: body.platform,
      p_text: body.chain ? body.chain.join("\n\n") : body.text,
      p_chain: body.chain ?? null,
      p_at: body.at ?? null,
      p_replaces: body.replaces ?? null,
    }),
);
