import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Whether the content plan Ferreto wrote from the founder's website is still waiting to be looked at (owner,
 * 2026-12-13). The shell turns this into one reminder a day.
 *
 * "Looked at" is `reviewed_at`, which only Post > Plan writes. `created_by` was the first signal and it was wrong:
 * onboarding ends by calling `cmo_onboarding_answers`, which writes this document again through the founder's own
 * session, so the newest version reads as theirs on every account that answered the setup questions.
 *
 * It asks only once there are pillars to look at: a founder who has not onboarded yet is already being walked through
 * setup, and a second nudge there would be noise. Read under RLS with the session's client; an error reads as "do not
 * ask", because this is a hint and must never break the shell.
 */
export async function postPlanAsks(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase
    .from("marketing_documents_latest")
    .select("body")
    .eq("kind", "post_plan")
    .maybeSingle<{ body: Record<string, unknown> }>();
  if (error || !data) return false;
  const pillars = data.body?.pillars;
  if (!Array.isArray(pillars) || pillars.length === 0) return false;
  const reviewed = data.body?.reviewed_at;
  return typeof reviewed !== "string" || reviewed.trim() === "";
}
