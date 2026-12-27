import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { hitRateLimit, rpcOrThrow, withApi } from "@/lib/api/handler";
import { createAdminClient } from "@/lib/supabase/admin";
import { addWatched } from "@/lib/watch/add";
import { watchLive } from "@/lib/watch/flag";
import { loadWatch } from "@/lib/watch/load";
import { createReader } from "@/lib/watch/read";
import { runWatch } from "@/lib/watch/run";

export const dynamic = "force-dynamic";
// "Check now" reads a competitor's pages while the founder waits.
export const maxDuration = 60;

function live(): void {
  if (!watchLive()) throw new ApiError(404, "Not found.");
}

/** The Competitors page: what changed, whom competitors show as customers, and agencies seen on the founder's list. */
export const GET = withApi({}, async ({ supabase, user }) => {
  live();
  return loadWatch(supabase, user.id);
});

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("check"), competitor: z.uuid() }),
  z.object({ action: z.literal("add"), customer: z.uuid() }),
  z.object({ action: z.literal("hide"), customer: z.uuid() }),
  z.object({ action: z.literal("hide_idea"), site: z.string().trim().min(3).max(253) }),
]);

const CHECK_MS = 35_000;

export const POST = withApi({ body, rateLimit: { bucket: "composer", limit: 120, windowSeconds: 3600 } }, async ({ supabase, user, body }) => {
  live();
  if (body.action === "check") {
    // Read as the founder first: the reader below works with the service role and takes the id as it is.
    const { data, error } = await supabase.from("competitors").select("id").eq("id", body.competitor).eq("user_id", user.id).maybeSingle();
    if (error) throw new ApiError(503, "Could not read your competitors. Try again.");
    if (!data) throw new ApiError(404, "Competitor not found.");
    await hitRateLimit(supabase, { bucket: "watch-check", limit: 30, windowSeconds: 3600 });
    const started = Date.now();
    const reader = createReader();
    const admin = createAdminClient();
    // The home page names the other pages, and those name the customers: each round reads what the last one found.
    for (let round = 0; round < 3; round++) {
      const left = CHECK_MS - (Date.now() - started);
      if (left < 5_000) break;
      const { read, failed } = await runWatch(admin, reader, { budgetMs: left, limit: 24, competitor: body.competitor, again: round === 0 });
      if (read + failed === 0) break;
    }
  } else if (body.action === "add") await addWatched(supabase, user.id, body.customer);
  else if (body.action === "hide") await rpcOrThrow(supabase, "competitor_customer_hide", { p_customer: body.customer });
  else await rpcOrThrow(supabase, "competitor_idea_hide", { p_site: body.site });
  return loadWatch(supabase, user.id);
});
