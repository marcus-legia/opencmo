/**
 * Weekly review (architecture P2, the CMO's goal loop). Runs on Sunday, on the numbers read by the end of Saturday:
 *
 *   1. compares the founder's posts with each other (`weekly-review.ts`) and keeps the result, which Analytics and the
 *      Monday email show;
 *   2. measures the week against the goal the founder approved and records it;
 *   3. writes the week's `general` lesson (memory tier 3), which the Monday plan reads;
 *   4. proposes next week's goal. It only becomes the goal when the founder approves the card.
 *
 * Code writes all of it (owner, 2026-12-23): free, and no sentence claims more than the numbers.
 */

import { buildReview, lessonOf, reviewLines, reviewUntil } from "../weekly-review";
import type { JobContext, JobOutput } from "./runner";
import { mondayOf } from "./summarize-memory";
import { dayStart } from "@/lib/time-zone";
import { isoDay, type Goal, type GoalMetric, type WeekResults } from "./types";

/** One line describing the goal and how far the week got. */
export function goalLine(goal: Goal | null, results: WeekResults): string {
  if (!goal || goal.status !== "approved") return "No goal was approved for this week.";
  const reached = results[goal.metric];
  return `Goal: "${goal.goal}" (${goal.target} ${goal.metric}). Reached ${reached} of ${goal.target}${reached >= goal.target ? ": met" : ": not met"}.`;
}

/** `cmo_put_goal` refuses a higher target. */
const MAX_TARGET = 1_000_000;

/** The goal's wording with its new target. Only the number that was the target changes: "2 posts past 1,000 views" keeps its 2. */
function reworded(goal: Goal, target: number): string {
  let found = false;
  const text = goal.goal.replace(/\d+(?:[,.]\d{3})*(?![\d]|[,.]\d|\s?[kKmM%]\b)/g, (n) => {
    if (found || Number(n.replace(/[,.]/g, "")) !== goal.target) return n;
    found = true;
    return /[,.]/.test(n) ? target.toLocaleString("en-US") : String(target);
  });
  if (found) return text;
  return goal.metric === "views" ? `Reach ${target.toLocaleString("en-US")} views` : `Approve and post ${target} posts`;
}

/**
 * Next week's goal: keep the metric, nudge the target up when it was met. A `replies` goal starts over with posts: the
 * replies it counted came from the Sales scan, deleted 2026-12-18.
 */
export function nextGoal(goal: Goal | null, results: WeekResults): { goal: string; metric: GoalMetric; target: number } {
  if (goal && goal.status === "approved" && goal.metric !== "replies") {
    const met = results[goal.metric] >= goal.target;
    const target = met ? Math.min(MAX_TARGET, goal.target + Math.max(1, Math.round(goal.target * 0.2))) : goal.target;
    return { goal: target === goal.target ? goal.goal : reworded(goal, target), metric: goal.metric, target };
  }
  return { goal: "Approve and post 3 posts", metric: "posts", target: 3 };
}

export async function reviewWeek(ctx: JobContext): Promise<JobOutput> {
  const { store, run } = ctx;
  // The founder's day when the run started: a run that crosses midnight on Sunday still reviews that week.
  const week = mondayOf(ctx.today);
  const nextWeek = isoDay(7, new Date(`${week}T00:00:00Z`));
  const since = dayStart(week, ctx.timezone).toISOString();
  const until = reviewUntil(week, ctx.timezone);

  const { goal, results, posts } = await ctx.step(
    "get_results",
    "Measuring this week",
    async () => ({
      goal: await store.goal(run.user_id, week),
      results: await store.weekResults(run.user_id, since),
      posts: await store.reviewPosts(run.user_id, until.toISOString()),
    }),
    ({ goal: g, results: r }) => goalLine(g, r),
  );

  if (goal?.status === "approved") {
    await store.recordGoalResult(run.user_id, week, results[goal.metric]);
  }

  const review = await ctx.step("review", "Comparing your posts", async () => {
    const r = buildReview({ week, until, posts });
    await store.saveWeeklyReview(run.user_id, run.id, r);
    return r;
  }, (r) => {
    const line = reviewLines(r)[0]!;
    return `${line.label}: ${line.text}`;
  });

  await ctx.step("write_lessons", "Saving the lesson", () => store.saveLessons(run.user_id, run.id, week, [{ topic: "general", body: lessonOf(review, goalLine(goal, results)) }]), () => "Lesson saved");
  const proposed = await ctx.step(
    "propose_goal",
    "Proposing next week's goal",
    () => store.proposeGoal(run.user_id, run.id, nextWeek, nextGoal(goal, results)),
    (g) => (g ? "Goal card in Approvals" : "Next week's goal is already approved"),
  );
  return { result: goal?.status === "approved" ? results[goal.metric] : null, proposed: proposed?.id ?? null, enough: review.enough };
}
