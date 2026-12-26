import { ApiError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { writingNow, type RadarWork, type WorkTarget } from "@/lib/outreach/work";

export const dynamic = "force-dynamic";

const LIVE = ["queued", "running"];

/**
 * What the Email agent does this minute. Asked every few seconds while it works, so it reads four small rows and never
 * the whole radar (`/outreach`); the page asks for that again only when something landed.
 */
export const GET = withApi({}, async ({ supabase, user }) => {
  const [settings, search, runs, waiting] = await Promise.all([
    supabase.from("outreach_settings").select("status, status_detail").eq("user_id", user.id)
      .maybeSingle<{ status: string; status_detail: { found?: number; need?: number } | null }>(),
    supabase.from("tasks").select("status").eq("user_id", user.id).eq("kind", "outreach_radar").in("status", LIVE).limit(1)
      .maybeSingle<{ status: string }>(),
    supabase.from("cmo_runs").select("kind, status, steps").eq("user_id", user.id).in("kind", ["outreach_zones", "outreach_draft"]).in("status", LIVE)
      .is("input->follow_ups", null)
      .order("created_at", { ascending: true }).limit(10)
      .returns<{ kind: string; status: string; steps: unknown }[]>(),
    supabase.from("outreach_people").select("name, site", { count: "exact" }).eq("user_id", user.id).in("state", ["waiting", "unchecked"]).is("draft_at", null)
      .order("created_at", { ascending: false }).limit(100)
      .returns<WorkTarget[]>(),
  ]);
  if (settings.error || search.error || runs.error || waiting.error) throw new ApiError(500, "Could not read what the Email agent is doing.");
  const detail = settings.data?.status_detail ?? {};
  const drafts = (runs.data ?? []).filter((r) => r.kind === "outreach_draft");
  const draft = drafts.find((r) => r.status === "running") ?? drafts[0];
  return {
    searching: settings.data?.status === "running" && search.data ? { queued: search.data.status === "queued", found: detail.found ?? 0, need: detail.need ?? 0 } : null,
    reading: (runs.data ?? []).some((r) => r.kind === "outreach_zones"),
    writing: draft ? writingNow(draft.steps, waiting.data ?? [], waiting.count ?? 0) : null,
  } satisfies RadarWork;
});
