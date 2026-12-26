import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";

export const dynamic = "force-dynamic";

/**
 * What goes under every email: the signature and the postal address a cold email must carry (empty removes one), and the
 * email that says someone wrote back. Only what is sent changes.
 */
export const PUT = withApi(
  {
    body: z.object({
      signature: z.string().max(1000).optional(),
      postalAddress: z.string().max(300, "The address is too long.").optional(),
      replyAlerts: z.boolean().optional(),
    }),
    rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    // The address first: it is the one that can be refused, and then nothing was saved by half.
    if (body.postalAddress !== undefined)
      await rpcOrThrow(supabase, "outreach_address_set", {
        p_address: body.postalAddress,
      });
    if (body.signature !== undefined)
      await rpcOrThrow(supabase, "outreach_signature_set", {
        p_signature: body.signature,
      });
    if (body.replyAlerts !== undefined)
      await rpcOrThrow(supabase, "outreach_reply_alerts_set", {
        p_on: body.replyAlerts,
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
