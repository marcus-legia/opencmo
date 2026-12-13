/**
 * A CMO run the chat started has finished: the line the chat shows, and where column 3 goes
 * (docs/plans/cmo/2026-11-02-cmo-chat-live-plan.md). Pure module: the chat panel (client), the session view and the
 * turn context (server) and the check all import it. The line is fixed text per run kind; nothing a model or a
 * stranger wrote gets into it, and showing it never starts a model turn.
 */

import type { PanelOpen } from "./panel";

/**
 * `post` and `platform`: the draft a finished `post_draft` wrote, so the line can say which platform it is for and
 * the Open button can land on that card. Absent on every other kind, and on a run that wrote nothing.
 *
 * The post's number is deliberately not here. `numbersFromNewest` counts from the newest post, so #1 becomes #2 the
 * moment the next draft lands: a number written into a chat message would point at a different post by tomorrow.
 * The card names its own number, which is always the current one.
 */
export type RunRow = {
  id: string;
  kind: string;
  status: string;
  error?: string | null;
  post?: string | null;
  platform?: string | null;
  /** The worker's own step labels, shown while the run is still going. */
  steps?: { label?: string; status?: string }[] | null;
};

/** The platforms a draft can be for, as the line names them. Anything else is left unnamed rather than guessed. */
const PLATFORM: Record<string, string> = { x: "X", threads: "Threads", linkedin: "LinkedIn" };
export type RunLine = { run_id: string; kind: string; status: "done" | "failed"; text: string; open: PanelOpen | null };

const FINISHED = new Set(["done", "failed"]);

/** What finished, and the screen that shows it. Kinds the chat cannot start fall back to a plain "Task". */
const KINDS: Record<string, { done: string; noun: string; open: PanelOpen | null }> = {
  post_draft: { done: "Draft ready to review", noun: "The draft", open: { screen: "writer" } },
  write_caption: { done: "Caption ready to review", noun: "The caption", open: { screen: "writer" } },
  write_video_brief: { done: "Video brief ready", noun: "The video brief", open: { screen: "schedule" } },
  plan_week: { done: "Your week is planned", noun: "The week plan", open: { screen: "dashboard" } },
  sales_scan: { done: "Sales scan finished. New threads are in Sales", noun: "The Sales scan", open: { screen: "sales" } },
  competitor_research: { done: "Research finished", noun: "The research", open: { screen: "research" } },
  niche_video_research: { done: "Video research finished", noun: "The video research", open: { screen: "research" } },
};

export function isFinished(status: string): status is "done" | "failed" {
  return FINISHED.has(status);
}

/**
 * What a run is doing right now, for the chat to show while it waits (owner, 2026-12-13): the label of the step it
 * is on. The worker writes these labels, this repo's own text, one per step ("Taking today's post from your content
 * pillars"). A run with no steps yet is queued, and says so.
 */
export function runStepLine(run: { kind: string; status: string; steps?: { label?: string; status?: string }[] | null }): string | null {
  if (isFinished(run.status)) return null;
  const steps = run.steps ?? [];
  const running = [...steps].reverse().find((step) => step.status === "running") ?? steps[steps.length - 1];
  const label = running?.label?.trim();
  return label || (KINDS[run.kind] ? `${KINDS[run.kind]!.noun} is queued` : "Queued");
}

/** Null while the run is still queued or running. */
export function runLine(run: RunRow): RunLine | null {
  if (!isFinished(run.status)) return null;
  const known = KINDS[run.kind];
  const ids = { ids: [run.id] };
  if (run.status === "done") {
    // A finished draft names its platform and opens its own card. Both come from the row, never from the post's
    // words: the line stays text this file wrote.
    const platform = run.post && run.platform ? PLATFORM[run.platform] : undefined;
    const text = run.kind === "post_draft" && platform ? `Draft ready for ${platform}` : (known?.done ?? "Task finished");
    const open = known?.open ? { ...known.open, ...ids, ...(run.post ? { post: run.post } : {}) } : null;
    return { run_id: run.id, kind: run.kind, status: "done", text, open };
  }
  // The reason stays in the run (get_run_result reads it); the line stays short.
  return { run_id: run.id, kind: run.kind, status: "failed", text: `${known?.noun ?? "The task"} did not finish. Ask me why, or to try again`, open: null };
}

/** Run ids a turn's `create_task` results started (the `view.open` ids it carried). */
export function startedRunIds(results: { name: string; ok: boolean; view?: { open?: { ids?: unknown } } | null }[]): string[] {
  return results.flatMap((result) => {
    const ids = result.name === "create_task" && result.ok ? result.view?.open?.ids : undefined;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  });
}
