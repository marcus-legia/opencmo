/**
 * The CMO's loops (H5, after the marketing-loops skill of marketingskills): each one declares its cadence, when it
 * runs, the job it queues and that job's input. The cron (`/api/cron/cmo`) only reads state and asks this table, so
 * adding or dropping a loop is one edit here, with a pure check (no database).
 *
 * The rule of every loop (marketing-loops): the CMO may draft on its own, never post. Every result is a card that
 * waits for approval. A loop runs once a day per founder (`schedule.ts` `queuedToday`), and one that spends credits
 * runs only when the founder set the intent (an item on the calendar), except W7 once a week.
 */

import type { CmoJobKind } from "./jobs/types";

export type LoopState = {
  /** 0 = Sunday … 6 = Saturday (UTC). */
  weekday: number;
  /** The post due today; `id` is the calendar item, for linking its work order. */
  duePost: { idea: string; id?: string } | null;
  /** Competitors in Competitor Analysis that have an X handle. */
  competitorHandles: number;
  /** Posts published in the last 14 days (to measure). */
  publishedRecently: number;
  /** Accounts connected through Zernio (P6 A1): their numbers need no social reader. */
  connectedAccounts?: number;
  /** Replies marked "replied" three or more days ago and not checked yet (P6 A3). */
  repliesDue?: number;
  /** People replied to 4+ days ago with no answer and no nudge yet (wave 3 B2): `pull_metrics` drafts their nudges. */
  nudgesDue?: number;
  /** The server has a ScrapeCreators key (or the fake). */
  socialReader: boolean;
  /**
   * The account has a plan or credits left (`cmo_require_paid`). An unpaid account had its free first run at
   * onboarding (CMO review 3, 3.1) and gets no loop: no Monday plan, no daily draft, no metrics, so the cron's log has
   * no "not enough credits" noise. Unset counts as paid (older callers and checks).
   */
  paid?: boolean;
};

export type LoopRun = { loop: string; kind: CmoJobKind; input: Record<string, unknown> };

type Loop = { name: string; cadence: string; when: (s: LoopState) => boolean; run: (s: LoopState) => LoopRun };

/** Saturday, where the founder is: the numbers are read the day before the Sunday review. */
export const METRICS_DAY = 6;

export const LOOPS: Loop[] = [
  {
    name: "weekly-plan",
    cadence: "Monday",
    when: (s) => s.weekday === 1,
    run: () => ({ loop: "weekly-plan", kind: "plan_week", input: { source: "schedule" } }),
  },
  {
    // Monday's post is the new plan's: `plan_week` queues its drafts when the calendar is written (`queueDueDrafts`).
    // A draft queued here beside the plan ran before the plan existed, wrote a post from no item, and left the
    // plan's Monday post for Tuesday.
    name: "daily-post-draft",
    cadence: "daily, when a post is due",
    when: (s) => Boolean(s.duePost),
    run: () => ({ loop: "daily-post-draft", kind: "post_draft", input: { source: "schedule" } }),
  },
  {
    name: "competitor-research",
    cadence: "Sunday, when competitors have X handles (2 credits)",
    when: (s) => s.socialReader && s.weekday === 0 && s.competitorHandles > 0,
    run: () => ({ loop: "competitor-research", kind: "competitor_research", input: { source: "schedule" } }),
  },
  {
    // Before the Monday plan: the planner reads the lessons this writes.
    name: "memory-summary",
    cadence: "Sunday (free)",
    when: (s) => s.weekday === 0,
    run: () => ({ loop: "memory-summary", kind: "summarize_memory", input: { source: "schedule" } }),
  },
  {
    // The day after `post-metrics` read the week's numbers: compares the posts, records the approved goal's result,
    // writes the general lesson and proposes next week's goal. No model.
    name: "weekly-review",
    cadence: "Sunday (free)",
    when: (s) => s.weekday === 0,
    run: () => ({ loop: "weekly-review", kind: "review_week", input: { source: "schedule" } }),
  },
  {
    // After the review, before the Monday plan: more ideas for the pillars, with the review saying where posts do well.
    name: "ingredients",
    cadence: "Sunday (free)",
    when: (s) => s.socialReader && s.weekday === 0,
    run: () => ({ loop: "ingredients", kind: "refresh_ingredients", input: { source: "schedule" } }),
  },
  {
    // Connected accounts are read every day. X posts are read publicly on Saturday only, the day before the review
    // (owner, 2026-12-23): each one is a paid lookup, and the review needs one settled reading a week.
    name: "post-metrics",
    cadence: "daily when an account is connected; Saturday when something was published in the last 14 days (free)",
    when: (s) => (s.socialReader && s.weekday === METRICS_DAY && s.publishedRecently > 0) || (s.connectedAccounts ?? 0) > 0 || (s.repliesDue ?? 0) > 0 || (s.nudgesDue ?? 0) > 0,
    run: () => ({ loop: "post-metrics", kind: "pull_metrics", input: { source: "schedule" } }),
  },
];

/** The runs to queue today for one user, in the table's order; none for an account without a plan or credits. */
export function dueLoops(state: LoopState): LoopRun[] {
  if (state.paid === false) return [];
  return LOOPS.filter((loop) => loop.when(state)).map((loop) => loop.run(state));
}
