import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

const dollars = z.number().int().min(1).max(2000);
const body = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(false) }),
  z.object({ enabled: z.literal(true), dollars, below: dollars.max(100), cap: dollars }),
]);

/** Turns automatic top-ups on with the founder's own three numbers, or off. The card stays with Creem. */
export const PUT = withApi({ body, rateLimit: { bucket: "project-write", limit: 60, windowSeconds: 3600 } }, async ({ supabase, body }) => {
  await rpcOrThrow<null>(supabase, "set_auto_topup", {
    p_enabled: body.enabled,
    p_dollars: body.enabled ? body.dollars : null,
    p_below: body.enabled ? body.below : null,
    p_monthly_cap: body.enabled ? body.cap : null,
  });
  return { ok: true };
});
