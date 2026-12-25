import { z } from "zod";

import { ApiError, rpcOrThrow, withApi } from "@/lib/api/handler";
import { loadRadar } from "@/lib/outreach/load";
import { MAX_PLACES, MAX_ZONES } from "@/lib/outreach/view";

export const dynamic = "force-dynamic";

/**
 * The founder's whole list of zones. Saving makes the list theirs: Ferreto never rewrites it on its own after this
 * (`outreach_zones_save` sets `zones_edited_at`). A zone that keeps its id keeps the people it found.
 *
 * Marcus 2026-12-25: Ferreto picks who a zone is and the ways it searches; the founder only turns a zone on or off,
 * removes it, and picks where it looks. So the body names zones by id, and who, why and plans come from what is
 * stored, never from the request.
 */
const PlaceId = z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{1,3}(-[0-9]{1,10})?)?$/);
const ZonesBody = z.object({
  zones: z
    .array(
      z.object({
        id: z.string().uuid(),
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
    const { data, error } = await supabase
      .from("outreach_zones")
      .select("id, who, why, plans")
      .eq("user_id", user.id);
    if (error) throw error;
    const stored = new Map((data ?? []).map((z) => [z.id as string, z]));
    const zones = body.zones.map((z) => {
      const row = stored.get(z.id);
      if (!row) throw new ApiError(404, "That zone is gone. Reload the page.");
      return {
        id: z.id,
        who: row.who,
        why: row.why ?? "",
        plans: row.plans,
        scope: z.scope,
        enabled: z.enabled,
      };
    });
    await rpcOrThrow(supabase, "outreach_zones_save", { p_zones: zones });
    return loadRadar(supabase, user.id);
  },
);
