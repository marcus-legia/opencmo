import { ApiError } from "@/lib/api/errors";
import type { SupabaseClient } from "@/lib/api/handler";

import { chosenChannels, planOrDefault, savedPlan, type PostingPlan } from "./posting-plan";

/**
 * The founder's posting plan as the week plan reads it: theirs, or the default for their connected accounts and the
 * channels they chose in onboarding. `saved` is false while they have not chosen. Any change starts from this one: a
 * plan built from less would drop the channels it does not name.
 */
export async function readPostingPlan(supabase: SupabaseClient): Promise<{ plan: PostingPlan; saved: boolean }> {
  const [profile, accounts, postPlan] = await Promise.all([
    supabase.from("profiles").select("posting_plan").maybeSingle<{ posting_plan: unknown }>(),
    supabase.from("social_accounts").select("platform").eq("status", "connected"),
    supabase.from("marketing_documents_latest").select("body").eq("kind", "post_plan").maybeSingle<{ body: unknown }>(),
  ]);
  if (profile.error || accounts.error) throw new ApiError(500, "Could not read your posting plan.");
  const connected = ((accounts.data ?? []) as { platform: string }[]).map((a) => a.platform);
  return {
    plan: planOrDefault(profile.data?.posting_plan, connected, chosenChannels(postPlan.error ? undefined : postPlan.data?.body)),
    saved: savedPlan(profile.data?.posting_plan) !== null,
  };
}
