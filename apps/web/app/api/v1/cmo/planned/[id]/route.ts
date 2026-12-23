import { z } from "zod";

import { ApiError } from "@/lib/api/errors";
import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { fillSlotIdeas } from "@/lib/cmo/slot-ideas";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const body = z.discriminatedUnion("action", [
  /** The calendar's drag, or its Move picker: another day; two posts for the same place change days. */
  z.object({ action: z.literal("move"), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`))) }).strict(),
  /** The founder's own idea for it. */
  z.object({ action: z.literal("edit"), idea: z.string().trim().min(3).max(300) }).strict(),
]);

/**
 * A post on the calendar nobody wrote yet (owner, 2026-12-23): the founder moves it or writes its idea. SQL checks that
 * it is theirs, that no draft has started, and that the day has room.
 */
export const POST = withApi(
  { body, rateLimit: { bucket: "schedule", limit: 120, windowSeconds: 3600 } },
  async ({ supabase, user, body, params }) => {
    if (!UUID.test(params.id ?? "")) throw new ApiError(404, "Post not found.");
    if (body.action === "move") return rpcOrThrow<{ swapped: boolean }>(supabase, "move_planned_post", { p_item: params.id, p_day: body.day });
    await rpcOrThrow(supabase, "edit_planned_post", { p_item: params.id, p_idea: body.idea });
    // The Library's idea it had is free again: another post still without one takes it.
    await fillSlotIdeas(user.id);
    return { ok: true };
  },
);
