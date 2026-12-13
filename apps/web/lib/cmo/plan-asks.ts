import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Whether the content plan Ferreto wrote from the founder's website is still waiting to be looked at (owner,
 * 2026-12-13). The shell turns this into one reminder a day.
 *
 * "Looked at" is `created_by`: every version is written either by the agent or by the founder, so a Post plan whose
 * newest version is the agent's is one nobody has corrected or signed off. The Looks right button saves it as theirs,
 * which is also what lets a pillar be `measured`.
 *
 * It asks only once there are pillars to look at: a founder who has not onboarded yet is already being walked through
 * setup, and a second nudge there would be noise. Read under RLS with the session's client; an error reads as "do not
 * ask", because this is a hint and must never break the shell.
 */
export async function postPlanAsks(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase
    .from("marketing_documents_latest")
    .select("body, created_by")
    .eq("kind", "post_plan")
    .maybeSingle<{ body: Record<string, unknown>; created_by: string }>();
  if (error || !data) return false;
  const pillars = data.body?.pillars;
  if (!Array.isArray(pillars) || pillars.length === 0) return false;
  return data.created_by !== "user";
}
