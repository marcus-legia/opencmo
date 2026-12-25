import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { AGENT_CHANNELS, agentFlags } from "@/lib/cmo/agent-flags";
import { fillSlotIdeas } from "@/lib/cmo/slot-ideas";

export const dynamic = "force-dynamic";

/**
 * The two switches on a channel agent's own page (owner, 2026-12-17): whether it runs at all, and whether it writes
 * its own posts instead of a version of the day's core post. `set_agent_flags` holds the rules; null leaves a switch
 * alone, so the two never overwrite each other.
 */
const FlagsBody = z
  .object({
    channel: z.enum(AGENT_CHANNELS),
    active: z.boolean().optional(),
    ownPosts: z.boolean().optional(),
  })
  .refine((v) => v.active !== undefined || v.ownPosts !== undefined, "Say what to change.");

export const GET = withApi({}, async ({ supabase, user }) => {
  const r = await supabase.from("profiles").select("agents_paused, agents_own_posts").eq("id", user.id).maybeSingle();
  if (r.error) throw new ApiError(500, "Could not read your agents.");
  return agentFlags(r.data as { agents_paused?: unknown; agents_own_posts?: unknown } | null);
});

export const PUT = withApi(
  { body: FlagsBody, rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 } },
  async ({ supabase, user, body }) => {
    // `paused` is the stored sense; the screen speaks in "active", which is how a founder reads it.
    const next = await rpcOrThrow<{ paused: string[]; ownPosts: string[] }>(supabase, "set_agent_flags", {
      p_platform: body.channel,
      p_paused: body.active === undefined ? null : !body.active,
      p_own_posts: body.ownPosts ?? null,
    });
    return { paused: next.paused, ownPosts: next.ownPosts, note: await fillSlotIdeas(user.id) };
  },
);
