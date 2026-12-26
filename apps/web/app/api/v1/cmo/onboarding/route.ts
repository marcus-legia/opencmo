import { z } from "zod";

import { apiErrorFromPostgrest } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { BusinessSchema } from "@/lib/cmo/business";
import { runOnboarding } from "@/lib/cmo/onboard";
import { type OnboardingStatus, type RunState } from "@/lib/cmo/onboard-status";

export const dynamic = "force-dynamic";
// Reading a few pages and one model call take 20–60 s; then the first week's plan and draft run in `after()`.
export const maxDuration = 300;

// `business`: the lines the founder confirmed after the scan. Without them there is no run (owner, 2026-12-22).
const body = z.object({ site: z.string().trim().min(3).max(300), business: BusinessSchema });

// Each onboarding reads a website and runs the model. An account gets one free (owner, 2026-12-22; a run that failed on
// our side does not count): `start_cmo_run` answers the next with the 402 `plan_required`, before any of that work. This limit stops a loop before the database is asked at all.
export const POST = withApi({ body, demo: "allowed", rateLimit: { bucket: "onboarding", limit: 20, windowSeconds: 3600 } }, async ({ supabase, user, body }) =>
  runOnboarding(supabase, user.id, body.site, body.business, Date.now()),
);

type RunRow = { id: string; kind: string; status: RunState; error: string | null; steps: unknown; created_at: string };

const stepsOf = (value: unknown): NonNullable<OnboardingStatus["run"]>["steps"] =>
  Array.isArray(value)
    ? value.flatMap((step) => {
        const { id, status } = (step ?? {}) as { id?: unknown; status?: unknown };
        return typeof id === "string" && (status === "running" || status === "done" || status === "failed") ? [{ id, status }] : [];
      })
    : [];

/**
 * What the Feed polls while an account is being set up: the latest onboarding run with its steps, and the runs started
 * after it. Read under RLS.
 */
export const GET = withApi({}, async ({ supabase }) => {
  const { data: run, error } = await supabase
    .from("cmo_runs")
    .select("id, kind, status, error, steps, created_at")
    .eq("kind", "onboard")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<RunRow>();
  if (error) throw apiErrorFromPostgrest(error);
  if (!run) return { run: null, email: null, scan: null, plan: null, draft: null, reddit: null } satisfies OnboardingStatus;
  const { data: after } = await supabase
    .from("cmo_runs")
    .select("kind, status")
    .in("kind", ["outreach_zones", "reddit_scan", "plan_week", "post_draft", "reddit_draft"])
    .gte("created_at", run.created_at)
    .order("created_at", { ascending: true })
    .limit(20)
    .returns<Pick<RunRow, "kind" | "status">[]>();
  const first = (kind: string): RunState | null => after?.find((row) => row.kind === kind)?.status ?? null;
  return {
    run: { id: run.id, status: run.status === "queued" ? "running" : run.status, error: run.error, steps: stepsOf(run.steps), createdAt: run.created_at },
    email: first("outreach_zones"),
    scan: first("reddit_scan"),
    plan: first("plan_week"),
    draft: first("post_draft"),
    reddit: first("reddit_draft"),
  } satisfies OnboardingStatus;
});
