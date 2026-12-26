import "server-only";

import type { SupabaseClient } from "@/lib/api/handler";
import { createAdminClient } from "@/lib/supabase/admin";

import { founderClock } from "@/lib/time-zone";

import { startCmoRun } from "./jobs/start";
import { fillSlotIdeas } from "./slot-ideas";

/**
 * Plans the week right after a platform is connected, when nothing is planned from today on.
 *
 * Posts are written only for connected platforms (`connectedOnly`), so a founder who onboards before connecting
 * anything gets a week plan with no posts, and the weekly plan runs again only on Monday. Connecting X on a Tuesday
 * then left the Post page empty for six days. A week that already has posts is not planned again: the new account's posts
 * join it (`retarget_planned_posts`), with their ideas, so the calendar shows them at once (owner, 2026-12-23).
 *
 * Never fails the connect: the account is saved either way, and a plan that cannot start (paused, no credits, today's
 * limit) waits for Monday as before.
 */
export async function planAfterConnect(supabase: SupabaseClient, userId: string, now = new Date()): Promise<boolean> {
  const { data: profile } = await supabase.from("profiles").select("timezone").eq("id", userId).maybeSingle<{ timezone: string | null }>();
  const { today } = founderClock(now, profile?.timezone);
  const { count, error } = await supabase
    .from("content_items")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("department", "post")
    .gte("day", today)
    .neq("status", "skipped");
  if (error) {
    console.error("[accounts] week not read after connect", error.message);
    return false;
  }
  // The week demo mode wrote for free is a look, not the founder's week (owner, 2026-12-22): only a week that was paid
  // for stands. "This week" is the last seven days, as the weekly plan runs once in them.
  const { data: planned } = await supabase
    .from("cmo_runs")
    .select("id")
    .eq("kind", "plan_week")
    .gt("credits", 0)
    .in("status", ["queued", "running", "done"])
    .gte("created_at", new Date(now.getTime() - 7 * 86_400_000).toISOString())
    .limit(1);
  if ((count ?? 0) > 0 && planned?.length) {
    try {
      const { error: joined } = await createAdminClient().rpc("retarget_planned_posts", { p_user: userId });
      if (joined) throw new Error(joined.message);
      await fillSlotIdeas(userId, now);
    } catch (error) {
      console.error("[accounts] the new account's posts not planned", error instanceof Error ? error.message : error);
    }
    return false;
  }
  try {
    await startCmoRun(supabase, "plan_week", { source: "connect" });
    return true;
  } catch (error) {
    console.error("[accounts] week not planned after connect", error instanceof Error ? error.message : error);
    return false;
  }
}
