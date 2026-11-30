import { withApi } from "@/lib/api/handler";
import { shapePaywall } from "@/lib/paywall";

export const dynamic = "force-dynamic";

/**
 * What the paywall shows (owner, 2026-11-30): the sample scan's people and the first drafts, most of them locked. Only
 * what is shown leaves the server; locked posts come as a first line cut short (`shapePaywall`).
 */
export const GET = withApi({}, async ({ supabase, user }) => {
  const [scan, opps, posts] = await Promise.all([
    // The last two scans: a single free scan that found no one may run once more (`cmo_first_run_free`).
    supabase.from("cmo_runs").select("status, output").eq("user_id", user.id).eq("kind", "sales_scan").order("created_at", { ascending: false }).limit(2).returns<{ status: string; output: { verdict?: unknown } | null }[]>(),
    supabase.from("opportunities").select("id, platform, community, title, score_parts", { count: "exact" }).eq("user_id", user.id).order("score", { ascending: false }).limit(50),
    supabase.from("content_items").select("platform, body").eq("user_id", user.id).eq("department", "post").eq("status", "in_review").order("created_at", { ascending: true }).limit(3),
  ]);
  if (scan.error) throw scan.error;
  if (opps.error) throw opps.error;
  if (posts.error) throw posts.error;
  const opportunities = opps.data ?? [];
  const ids = opportunities.slice(0, 2).map((o) => o.id);
  const summaries = new Map<string, string>();
  if (ids.length) {
    const { data, error } = await supabase.from("library_entries").select("opportunity_id, summary").in("opportunity_id", ids);
    if (error) throw error;
    for (const row of data ?? []) summaries.set(row.opportunity_id as string, row.summary as string);
  }
  const runs = scan.data ?? [];
  return shapePaywall({
    scanStatus: runs[0]?.status ?? null,
    scanCanRetry: runs.length === 1 && runs[0].status === "done" && runs[0].output?.verdict === "none",
    opportunities,
    total: opps.count ?? opportunities.length,
    summaries,
    posts: posts.data ?? [],
  });
});
