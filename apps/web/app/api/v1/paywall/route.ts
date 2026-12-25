import { withApi } from "@/lib/api/handler";
import { shapePaywall } from "@/lib/paywall";

export const dynamic = "force-dynamic";

/**
 * What the paywall shows (owner, 2026-11-30): the sample scan's people and the first drafts, most of them locked. Only
 * what is shown leaves the server; locked posts come as a first line cut short (`shapePaywall`).
 */
export const GET = withApi({}, async ({ supabase, user }) => {
  const [scan, opps, posts, email] = await Promise.all([
    // The free run (a Reddit scan since 2026-12-18): its status is all the paywall reads from it.
    supabase.from("cmo_runs").select("status, output").eq("user_id", user.id).eq("kind", "reddit_scan").order("created_at", { ascending: false }).limit(1).returns<{ status: string; output: { verdict?: unknown } | null }[]>(),
    supabase.from("opportunities").select("id, platform, community, title, score_parts", { count: "exact" }).eq("user_id", user.id).order("score", { ascending: false }).limit(50),
    supabase.from("content_items").select("platform, body").eq("user_id", user.id).eq("department", "post").eq("status", "in_review").order("created_at", { ascending: true }).limit(3),
    // One person and their email in full, a line about each other one (owner, 2026-12-25). Never an address.
    supabase.rpc("outreach_preview"),
  ]);
  if (scan.error) throw scan.error;
  if (opps.error) throw opps.error;
  if (posts.error) throw posts.error;
  // The Email part never costs the founder the rest of the page.
  if (email.error) console.warn("[paywall] email preview not read", email.error.message);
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
    opportunities,
    total: opps.count ?? opportunities.length,
    summaries,
    posts: posts.data ?? [],
    email: email.data,
  });
});
