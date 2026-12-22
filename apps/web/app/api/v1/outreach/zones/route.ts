import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";
import { MAX_ZONES, ZONE_SOURCES } from "@/lib/outreach/view";

export const dynamic = "force-dynamic";

/**
 * The founder's whole list of zones. Saving makes the list theirs: Ferreto never rewrites it on its own after this
 * (`outreach_zones_save` sets `zones_edited_at`). A zone that keeps its id keeps the people it found.
 */
const ZonesBody = z.object({
  zones: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        who: z.string().trim().min(1, "Say who the zone is for.").max(120),
        why: z.string().trim().max(300).default(""),
        source: z.enum(ZONE_SOURCES),
        query: z.string().trim().min(1, "Each zone needs a search.").max(200),
        location: z.string().trim().max(120).nullable().default(null),
        enabled: z.boolean().default(true),
      }),
    )
    .max(MAX_ZONES, `A radar has at most ${MAX_ZONES} zones.`),
});

export const PUT = withApi(
  {
    body: ZonesBody,
    rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    await rpcOrThrow(supabase, "outreach_zones_save", {
      p_zones: body.zones.map((z) => ({ ...z, location: z.location || null })),
    });
    return loadRadar(supabase, user.id);
  },
);
