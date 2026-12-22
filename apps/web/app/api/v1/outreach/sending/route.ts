import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";

export const dynamic = "force-dynamic";

/** The signature under every email (cold outreach spec 05). Empty removes it. */
export const PUT = withApi(
  {
    body: z.object({ signature: z.string().max(1000) }),
    rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    await rpcOrThrow(supabase, "outreach_signature_set", {
      p_signature: body.signature,
    });
    return loadRadar(supabase, user.id);
  },
);

/** The founder's own block list: an address or a domain, added or removed. */
export const POST = withApi(
  {
    body: z.object({
      value: z.string().trim().min(3).max(300),
      blocked: z.boolean(),
    }),
    rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    await rpcOrThrow(supabase, "outreach_block_set", {
      p_value: body.value,
      p_blocked: body.blocked,
    });
    return loadRadar(supabase, user.id);
  },
);
