import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Whether Post > Plan is still waiting on the two questions only the founder can answer (owner, 2026-12-11): what
 * their customers usually get wrong, and a number they measured. The shell turns this into one reminder a day.
 *
 * It asks only once there are pillars to improve: a founder who has not onboarded yet is already being walked through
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
  return typeof data.body?.founder_knows !== "string" || data.body.founder_knows.trim() === "";
}
