import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { PostingPlanSchema, type PostingPlan } from "@/lib/cmo/posting-plan";
import { readPostingPlan } from "@/lib/cmo/read-posting-plan";
import { fillSlotIdeas } from "@/lib/cmo/slot-ideas";

export const dynamic = "force-dynamic";

/**
 * The founder's posting plan (owner, 2026-11-12): which platforms get a post every day, how many, and how many video
 * scripts a week. `saved` is false while the founder has not chosen: the plan shown is the default for their connected
 * accounts and the channels they chose in onboarding, as the week plan reads it.
 */
export const GET = withApi({}, ({ supabase }) => readPostingPlan(supabase));

/**
 * Saves the plan through `save_posting_plan`, which holds the bounds and changes the planned week with it: extra posts
 * leave, missing ones join. Those take their ideas here; `note` says when the Library has too few.
 */
export const PUT = withApi(
  { body: PostingPlanSchema, rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 } },
  async ({ supabase, user, body }) => {
    const plan = await rpcOrThrow<PostingPlan>(supabase, "save_posting_plan", { p_plan: body });
    return { plan: PostingPlanSchema.parse(plan), saved: true, note: await fillSlotIdeas(user.id) };
  },
);
