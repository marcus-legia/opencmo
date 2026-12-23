import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import type { Ingredient } from "@/lib/cmo/ingredients";

export const dynamic = "force-dynamic";

const body = z.object({ pillar: z.string().trim().min(1).max(200), line: z.string().trim().min(1).max(300) });

/** The founder's own idea on one of their pillars. The pillar, the limits and the text are checked in `ingredient_add`. */
export const POST = withApi({ body, rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 } }, async ({ supabase, body }) =>
  rpcOrThrow<Ingredient>(supabase, "ingredient_add", { p_pillar: body.pillar, p_line: body.line }),
);
