import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";
import {
  MAX_PLACES,
  MAX_PLANS,
  MAX_ZONES,
  ZONE_SOURCES,
} from "@/lib/outreach/view";

export const dynamic = "force-dynamic";

/**
 * The founder's whole list of zones. Saving makes the list theirs: Ferreto never rewrites it on its own after this
 * (`outreach_zones_save` sets `zones_edited_at`). A zone that keeps its id keeps the people it found.
 */
const PlaceId = z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{1,3}(-[0-9]{1,10})?)?$/);
const ZonesBody = z.object({
  zones: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        who: z.string().trim().min(1, "Say who the zone is for.").max(120),
        why: z.string().trim().max(300).default(""),
        plans: z
          .array(
            z.object({
              source: z.enum(ZONE_SOURCES),
              query: z
                .string()
                .trim()
                .min(1, "Each way of searching needs a search.")
                .max(200),
              enabled: z.boolean().default(true),
            }),
          )
          .min(1, "Each zone needs a way to search.")
          .max(MAX_PLANS, `A zone searches in at most ${MAX_PLANS} ways.`),
        // Null: the radar's places.
        scope: z.array(PlaceId).max(MAX_PLACES).nullable().default(null),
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
      p_zones: body.zones,
    });
    return loadRadar(supabase, user.id);
  },
);
