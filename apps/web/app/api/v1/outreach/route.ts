import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { kickCmoQueue, startCmoRun } from "@/lib/cmo/jobs/start";
import { cmoPausedEverywhere } from "@/lib/cmo/pause";
import { loadRadar } from "@/lib/outreach/load";
import { PER_DAY_MAX } from "@/lib/outreach/view";

export const dynamic = "force-dynamic";

/** The Email agent's Radar tab (cold outreach specs 01 and 02): everything it shows, in one read. */
export const GET = withApi({}, async ({ supabase, user }) =>
  loadRadar(supabase, user.id),
);

/** The radar's switch, emails a day and where to look. `outreach_settings_set` holds the rules. */
const SettingsBody = z.object({
  enabled: z.boolean(),
  perDay: z.number().int().min(1).max(PER_DAY_MAX),
  location: z.string().trim().max(120).nullable(),
});

export const PUT = withApi(
  {
    body: SettingsBody,
    rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    await rpcOrThrow(supabase, "outreach_settings_set", {
      p_enabled: body.enabled,
      p_per_day: body.perDay,
      p_location: body.location || null,
    });
    return loadRadar(supabase, user.id);
  },
);

/**
 * Read the founder's website into zones (`outreach_zones`, free, three a day). The page calls it on its own when
 * there is nothing to show yet; a list the founder edited is never rewritten by it.
 */
const ReadBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read_site") }),
  z.object({ action: z.literal("draft") }),
]);

export const POST = withApi(
  {
    body: ReadBody,
    rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 },
  },
  async ({ supabase, user, body }) => {
    // First emails for people waiting without one (spec 04): free for now, queued only for an account with a plan.
    if (body.action === "draft") {
      if (cmoPausedEverywhere()) return loadRadar(supabase, user.id);
      if (await rpcOrThrow<boolean>(supabase, "outreach_drafts_request", {}))
        kickCmoQueue();
      return loadRadar(supabase, user.id);
    }
    const view = await loadRadar(supabase, user.id);
    if (!view.hasSite)
      throw new ApiError(
        409,
        "Add your website in Settings first, so Ferreto knows what you sell.",
      );
    if (!view.reading)
      await startCmoRun(supabase, "outreach_zones", { source: "email_agent" });
    return loadRadar(supabase, user.id);
  },
);
