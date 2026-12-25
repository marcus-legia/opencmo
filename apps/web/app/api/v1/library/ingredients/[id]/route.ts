import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, withApi } from "@/lib/api/handler";
import type { Ingredient } from "@/lib/cmo/ingredients";

export const dynamic = "force-dynamic";

const body = z.object({ action: z.enum(["pin", "unpin", "remove"]) });

/** Pin an idea so posts take it first, or remove it for good: a removed idea is never found again. */
export const POST = withApi({ body, rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 } }, async ({ supabase, body, params }) => {
  if (!z.uuid().safeParse(params.id).success) throw new ApiError(404, "This idea is no longer in your Library.");
  return rpcOrThrow<Ingredient>(supabase, "ingredient_set", { p_id: params.id, p_action: body.action });
});
