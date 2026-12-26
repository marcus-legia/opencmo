/**
 * What the Feed shows while a new account is being set up (owner, 2026-12-22): the run's real steps, then the runs it
 * started. Pure types and wording, shared by the route and the screen.
 */

export type RunState = "queued" | "running" | "done" | "failed";
export type StepState = "running" | "done" | "failed";

export type OnboardingStatus = {
  /** The latest onboarding run, or null before the first one. */
  run: { id: string; status: "running" | "done" | "failed"; error: string | null; steps: { id: string; status: StepState }[]; createdAt: string } | null;
  /** Started after that run: who to email, the community read, the week's plan, its first draft, the Reddit draft. Null when not started. */
  email: RunState | null;
  scan: RunState | null;
  plan: RunState | null;
  draft: RunState | null;
  reddit: RunState | null;
};

export type SetupStep = { id: string; label: string; state: "waiting" | StepState };

/** The steps the run reports itself (`cmo_onboard_step`), in the order they are kept. */
export const SETUP_ORDER = ["site", "product", "strategy", "competitors", "post_plan", "brand", "research", "pillars"] as const;

/** Several of the run's steps make one line a founder can follow. */
const FROM_RUN: { id: string; label: string; of: readonly string[] }[] = [
  { id: "site", label: "Reading your website", of: ["site"] },
  { id: "documents", label: "Writing down your business", of: ["product", "strategy", "competitors", "post_plan", "brand"] },
  { id: "pillars", label: "Planning what to post about", of: ["research", "pillars"] },
];
const AFTER: { id: "email" | "scan" | "plan" | "draft" | "reddit"; label: string }[] = [
  { id: "email", label: "Working out who to email" },
  { id: "scan", label: "Reading a community on Reddit" },
  { id: "plan", label: "Planning your week" },
  { id: "draft", label: "Writing your first post" },
  { id: "reddit", label: "Writing a Reddit post" },
];

const runStep = (state: RunState | null): SetupStep["state"] => (state === null ? "waiting" : state === "queued" ? "running" : state);

/** The lines of the setup card, each in its real state. The Reddit lines show only once their run exists. */
export function setupSteps(status: OnboardingStatus): SetupStep[] {
  const states = new Map((status.run?.steps ?? []).map((step) => [step.id, step.status]));
  const over = status.run?.status === "done";
  return [
    ...FROM_RUN.map(({ id, label, of }) => {
      const seen = of.map((step) => states.get(step));
      const state: SetupStep["state"] = over || seen.every((s) => s === "done") ? "done" : seen.includes("failed") ? "failed" : seen.some(Boolean) ? "running" : "waiting";
      return { id, label, state };
    }),
    ...AFTER.filter(({ id }) => (id !== "scan" && id !== "reddit") || status[id] !== null).map(({ id, label }) => ({ id, label, state: runStep(status[id]) })),
  ];
}

/** A run older than this is not setup any more: a job that never ends must not keep the card up for ever. */
export const SETUP_MAX_MS = 15 * 60_000;

/** Whether setup still works, by `now`. After the documents, that is until none of the runs it started is waiting. */
export function setupWorking(status: OnboardingStatus, now: number): boolean {
  const { run } = status;
  if (!run || run.status === "failed") return false;
  if (now - Date.parse(run.createdAt) > SETUP_MAX_MS) return false;
  if (run.status === "running") return true;
  const live = (state: RunState | null) => state === "queued" || state === "running";
  return AFTER.some(({ id }) => live(status[id]));
}

/**
 * One job ends and the next is not seen running yet: its row comes a moment later, or the page has not read it. For
 * this long after the last work seen, setup is still going on as far as the founder is concerned.
 */
export const HAND_OVER_MS = 20_000;

/** Whether the pause since `busyAt` (null: no work seen yet) is such a hand-over. Not when every line has ended. */
export const handingOver = (steps: { state: SetupStep["state"] }[], busyAt: number | null, now: number): boolean =>
  busyAt !== null && now - busyAt < HAND_OVER_MS && steps.some((s) => s.state === "waiting");
