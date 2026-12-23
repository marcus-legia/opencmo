import { z } from "zod";

import { JOB_PRICES } from "./jobs/progress";

/**
 * The founder's posting plan: which platforms get a post every day and how many, and how many videos a week.
 * SQL keeps the same bounds in `save_posting_plan` (`profiles.posting_plan`, null = use the default).
 */

// Text platforms the CMO writes a daily core post for, in slot order. Facebook is a Page (D9, 2026-11-12).
export const TEXT_PLATFORMS = ["x", "threads", "linkedin", "facebook"] as const;
export const VIDEO_PLATFORMS = ["tiktok", "instagram", "youtube"] as const;

export type TextPlatform = (typeof TEXT_PLATFORMS)[number];
export type VideoPlatform = (typeof VIDEO_PLATFORMS)[number];

export type PostingPlan = {
  text: Record<TextPlatform, number>; // posts a day, 0 to TEXT_MAX
  video: Record<VideoPlatform, number>; // videos a week, 0–7
  /** The weekdays to post on, 0 = Sunday (owner, 2026-12-23). Absent: every day. Reddit keeps its own days. */
  days?: number[];
  /**
   * Reddit's cadence (owner, 2026-12-17). Absent on every plan saved before the Reddit agent, and read as none.
   *
   * The unit is posts a week PER SUBREDDIT, not per week, because that is the unit the communities use: two a
   * week across two subs is ordinary, two a week in one sub breaks "one self-post a week" in most of them. The
   * community's own rule caps it lower at draft time (`subreddit_rules`), so this is the founder's ceiling, not
   * a promise.
   */
  reddit?: {
    perWeekPerSub: number;
    /**
     * The communities the Reddit agent writes for (owner, 2026-12-20), at most `REDDIT_SUBS_MAX`, names without "r/".
     * Absent: the first ones of the strategy's "Where they ask" (`redditSubs`).
     */
    subs?: string[];
  };
};

/**
 * Posts a day each text platform takes: as many as the calendar has times for (`schedule-defaults.json` `dailyCap`;
 * owner, 2026-12-23). A count above it was planned and drafted, then found no time that day.
 */
export const TEXT_MAX: Record<TextPlatform, number> = { x: 10, threads: 2, linkedin: 1, facebook: 2 };
/** The most drafts one day can have: every platform at its most, with none sharing a post. */
export const MAX_POSTS_A_DAY = Object.values(TEXT_MAX).reduce((a, b) => a + b, 0);

/** Posts a week Reddit takes in ONE community. Three is already more than most communities allow. */
export const REDDIT_PER_WEEK_MAX = 3;

function counts<K extends string>(keys: readonly K[], max: (key: K) => number) {
  // A plan saved before Facebook joined has no `facebook`: it reads as 0, not as an unset plan.
  const count = (key: K) => z.number().int().min(0).max(max(key)).default(0);
  return z.object(Object.fromEntries(keys.map((k) => [k, count(k)])) as Record<K, ReturnType<typeof count>>);
}

export const PostingPlanSchema = z.object({
  text: counts(TEXT_PLATFORMS, (p) => TEXT_MAX[p]),
  video: counts(VIDEO_PLATFORMS, () => 7),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine((l) => new Set(l).size === l.length, "No repeats.").optional(),
  // Optional, so a plan saved before the Reddit agent still parses (SQL `save_posting_plan` takes it the same way).
  reddit: z
    .object({
      perWeekPerSub: z.number().int().min(0).max(REDDIT_PER_WEEK_MAX),
      subs: z.array(z.string().regex(/^[a-z0-9_]{2,21}$/)).max(5).refine((l) => new Set(l).size === l.length, "No repeats.").optional(),
    })
    .optional(),
}) as z.ZodType<PostingPlan>;

/** The plan posts on this weekday (0 = Sunday). SQL `posting_day_on`. */
export const postsOn = (plan: Pick<PostingPlan, "days">, weekday: number): boolean => !plan.days || plan.days.includes(weekday);

/** Monday first, as the calendar shows them. */
export const WEEK: readonly { day: number; name: string }[] = [
  { day: 1, name: "Monday" }, { day: 2, name: "Tuesday" }, { day: 3, name: "Wednesday" }, { day: 4, name: "Thursday" },
  { day: 5, name: "Friday" }, { day: 6, name: "Saturday" }, { day: 0, name: "Sunday" },
];

/** The days as a plan keeps them: in order, each once, and none when it is every day. */
export function allWeek(days: readonly number[]): number[] | undefined {
  const on = [...new Set(days)].sort((a, b) => a - b);
  return on.length === 7 ? undefined : on;
}

/** "every day", "Monday to Friday", "Mon, Wed and Fri". */
export function daysText(plan: PostingPlan): string {
  const on = WEEK.filter((d) => postsOn(plan, d.day));
  if (on.length === 7) return "every day";
  const first = WEEK.indexOf(on[0]!);
  if (on.length > 2 && on.every((d, i) => WEEK[first + i] === d)) return `${on[0]!.name} to ${on.at(-1)!.name}`;
  const short = on.map((d) => d.name.slice(0, 3));
  return short.length === 1 ? on[0]!.name : `${short.slice(0, -1).join(", ")} and ${short.at(-1)}`;
}

/** The most communities the Reddit agent writes for (owner, 2026-12-20: "5 subreddit mà chúng ta chọn cho user"). */
export const REDDIT_SUBS_MAX = 5;

/** A community name as stored: lower case, no "r/"; null when it is not one (SQL `save_posting_plan` holds the same rule). */
export function subredditName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/^\/?r\//i, "").replace(/\/$/, "").toLowerCase();
  return /^[a-z0-9_]{2,21}$/.test(name) ? name : null;
}

/**
 * The communities the Reddit agent writes for: the ones saved in the plan, else the first `REDDIT_SUBS_MAX`
 * subreddits of the strategy's "Where they ask" (places that are not a subreddit are skipped).
 */
export function redditSubs(plan: PostingPlan | null | undefined, whereTheyAsk: unknown): string[] {
  if (plan?.reddit?.subs) return plan.reddit.subs.slice(0, REDDIT_SUBS_MAX);
  const places = Array.isArray(whereTheyAsk) ? whereTheyAsk : [];
  const names = places.filter((p) => typeof p === "string" && /(^|\s|\/)r\//i.test(p)).map((p) => subredditName(String(p).match(/r\/([A-Za-z0-9_]+)/i)?.[0]));
  return [...new Set(names.filter((n): n is string => n !== null))].slice(0, REDDIT_SUBS_MAX);
}

/** The weekday (0 = Sunday) each of a community's posts of the week is drafted: Monday, Wednesday, Friday. */
export const REDDIT_DAYS = [1, 3, 5] as const;

/**
 * The week's Reddit drafts (owner, 2026-12-20): `perWeekPerSub` in each community, one run each, keyed so the cron
 * queues each once. Nothing is measured: whether the founder posted the last one does not change the count.
 *
 * Post n of a community is drafted on `REDDIT_DAYS[n]`, so the drafts of one community never run side by side: each
 * sees the one before (`already_drafted`) and takes another subject, and the posts come spread over the week.
 * `weekday` omitted: the whole week.
 */
export function redditWeek(plan: PostingPlan | null | undefined, whereTheyAsk: unknown, paused: readonly string[] = [], weekday?: number): { sub: string; slot: string }[] {
  if (!plan || paused.includes("reddit")) return [];
  const n = Math.min(redditPerWeekPerSub(plan), REDDIT_DAYS.length);
  return redditSubs(plan, whereTheyAsk).flatMap((sub) =>
    Array.from({ length: n }, (_, i) => i)
      .filter((i) => weekday === undefined || REDDIT_DAYS[i] === weekday)
      .map((i) => ({ sub, slot: `${sub}#${i + 1}` })),
  );
}

/** Reddit posts a week in one community; 0 for a plan that has no Reddit section. */
export function redditPerWeekPerSub(plan: PostingPlan): number {
  return plan.reddit?.perWeekPerSub ?? 0;
}

/**
 * Connected text platforms and the ones the founder chose in onboarding (the Post plan's `channels`) at 1 a day; X at 1
 * when there are none; video all 0. The chosen channels count because most founders connect nothing before the first
 * week plan: reading only connected accounts planned X alone for a founder who picked X and Threads (2026-11-24).
 */
export function defaultPostingPlan(connected: readonly string[], chosen: readonly string[] = []): PostingPlan {
  const on = TEXT_PLATFORMS.filter((p) => connected.includes(p) || chosen.includes(p));
  const picked = on.length ? on : (["x"] as const);
  return {
    text: Object.fromEntries(TEXT_PLATFORMS.map((p) => [p, (picked as readonly string[]).includes(p) ? 1 : 0])) as PostingPlan["text"],
    video: Object.fromEntries(VIDEO_PLATFORMS.map((p) => [p, 0])) as PostingPlan["video"],
  };
}

/** These read longer posts than X and Threads, so they never share a slot with them (owner, 2026-12-22). */
export const ALWAYS_OWN: readonly string[] = ["linkedin", "facebook"];

/**
 * The posts of one day, as slots. [] when every count is 0. SQL's `retarget_planned_posts` builds the same slots.
 *
 * X and Threads share the day's short post: slot i targets each of them whose count is above i, so one draft and one
 * approval serve both. LinkedIn and Facebook (`ALWAYS_OWN`) always take slots of their own.
 *
 * A channel in `own` (owner, 2026-12-17: "tự viết bài riêng") leaves that pool and takes slots of its own, one per
 * post a day, each targeting only itself. `plan_week` writes one idea per slot, so its posts are its own subjects, not
 * the day's story reworded — which is the whole point of the switch. It costs a draft per slot, and `monthlyCredits`
 * counts them.
 *
 * The shared slots come first.
 */
export function dayTargets(plan: PostingPlan, own: readonly string[] = []): string[][] {
  const owns = new Set([...own, ...ALWAYS_OWN]);
  const shared = TEXT_PLATFORMS.filter((p) => !owns.has(p));
  const most = Math.max(0, ...shared.map((p) => plan.text[p]));
  const days: string[][] = [];
  for (let i = 0; i < most; i++) days.push(shared.filter((p) => plan.text[p] > i));
  // In the platforms' own order, so two founders with the same plan get the same calendar.
  for (const p of TEXT_PLATFORMS.filter((x) => owns.has(x))) {
    for (let i = 0; i < plan.text[p]; i++) days.push([p]);
  }
  return days;
}

/** The idea SQL's `post_day_sync` writes on a post it adds, until it gets one of its own. */
export const DAY_FILL_STAND_IN = "Today's post, from your content plan";

/** Week plans in a month: Monday's plan runs about four times (owner's estimate, 2026-11-27). */
const WEEK_PLANS_A_MONTH = 4;

/**
 * About how many credits the plan's posts use in a month: one draft per slot a posting day, 30 days (a shared slot goes to
 * every platform of that slot, so the shared ones are the most posts a day, not their sum; a channel that writes its
 * own posts adds its own slots), plus the week plans. A plan with
 * no posts uses none. An estimate for the panel, not a hold: refunds (no story fits, the backlog guard) make it lower.
 */
export function monthlyCredits(plan: PostingPlan, redditSubs = 0, own: readonly string[] = []): number {
  const posts = dayTargets(plan, own).length;
  // Reddit is its own track: its drafts are counted per community, not per slot of the day's core post. The caller
  // passes how many communities are on; with none, Reddit adds nothing.
  const reddit = redditPerWeekPerSub(plan) * Math.max(0, redditSubs) * WEEK_PLANS_A_MONTH * (JOB_PRICES.reddit_draft ?? 1);
  if (posts === 0) return reddit;
  return Math.round((posts * 30 * (plan.days?.length ?? 7)) / 7) * (JOB_PRICES.post_draft ?? 1) + WEEK_PLANS_A_MONTH * (JOB_PRICES.plan_week ?? 1) + reddit;
}

/** The saved plan; null when it does not parse. A count above today's most, saved before it was lowered, reads as the most. */
export function savedPlan(saved: unknown): PostingPlan | null {
  const text = (saved as { text?: Record<string, unknown> } | null | undefined)?.text;
  const fits = text && typeof text === "object"
    ? { ...(saved as object), text: Object.fromEntries(Object.entries(text).map(([p, n]) => [p, typeof n === "number" && n > (TEXT_MAX[p as TextPlatform] ?? n) ? TEXT_MAX[p as TextPlatform] : n])) }
    : saved;
  return PostingPlanSchema.safeParse(fits).data ?? null;
}

/**
 * The founder's saved plan, else the default for their connected accounts and chosen channels; a saved value that no
 * longer parses counts as unset.
 */
export function planOrDefault(saved: unknown, connected: readonly string[], chosen: readonly string[] = []): PostingPlan {
  return savedPlan(saved) ?? defaultPostingPlan(connected, chosen);
}

/**
 * The plan as it can actually run: a text platform with no connected account writes nothing, whatever the saved plan
 * or the onboarding channels say (owner, 2026-11-26).
 *
 * Nothing is written for an account that cannot receive it. A post written for an unconnected platform could only
 * fail at its time, and a failure then asked for a new time, so one unconnected platform filled the calendar with
 * copies of a post that was never going to go out.
 *
 * This is the running plan, not the saved one: the founder's counts stay as they set them, so connecting a platform
 * again brings its posts back without them typing the number a second time. Video platforms are untouched.
 */
export function connectedOnly(plan: PostingPlan, connected: readonly string[]): PostingPlan {
  const live = new Set(connected);
  return {
    ...plan,
    text: Object.fromEntries(TEXT_PLATFORMS.map((p) => [p, live.has(p) ? plan.text[p] : 0])) as PostingPlan["text"],
  };
}

/**
 * The plan with every paused channel at zero (owner, 2026-12-17: the switch on an agent's page). Same idea as
 * `connectedOnly`: the running plan is what the founder's switches leave, and their saved counts stay saved, so
 * turning a channel back on brings its posts back. Without this the switch only moved a chip on the screen.
 */
export function activeOnly(plan: PostingPlan, paused: readonly string[]): PostingPlan {
  if (!paused.length) return plan;
  const off = new Set(paused);
  return {
    ...plan,
    text: Object.fromEntries(TEXT_PLATFORMS.map((p) => [p, off.has(p) ? 0 : plan.text[p]])) as PostingPlan["text"],
    ...(plan.reddit && off.has("reddit") ? { reddit: { ...plan.reddit, perWeekPerSub: 0 } } : {}),
  };
}

/** The Post plan's `channels` as strings; anything else in the document reads as no choice. */
export function chosenChannels(postPlan: unknown): string[] {
  const channels = (postPlan as { channels?: unknown } | null | undefined)?.channels;
  return Array.isArray(channels) ? channels.filter((c): c is string => typeof c === "string") : [];
}
