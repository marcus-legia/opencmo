/**
 * The weekly review, computed by code from the numbers themselves (owner, 2026-12-23). No model writes any of it, so it
 * costs nothing and cannot claim a result nobody measured.
 *
 * The week's order: Saturday reads the numbers, Sunday reviews them, Monday plans. A post is compared with what is usual
 * for the same founder on the same channel (the median of the last 28 days: one viral post does not move it), and a
 * pillar or a format is judged only from `MIN_POSTS_TO_JUDGE` posts on. Below that the review says it cannot tell yet.
 *
 * Pure and safe in the browser: the Analytics screen and the Monday email write the same lines from the saved body.
 */

import { z } from "zod";

import { PLATFORM_LABEL, PLATFORMS, PlatformSchema, type Platform } from "@/lib/screens/common";
import { dayStart } from "@/lib/time-zone";

const DAY_MS = 86_400_000;
/** A channel needs this many measured posts before "usual" means anything there. */
export const MIN_POSTS_PER_CHANNEL = 5;
export const MIN_POSTS_TO_JUDGE = 3;
export const STRONG_TIMES = 1.5;
export const WEAK_TIMES = 0.67;
/** A post at this many times the usual is worth a second version. */
export const WINNER_TIMES = 2;
/** A post is read once it is two days old (SQL `cmo_review_posts`); Saturday's reading runs early, so allow a day more. */
const LATE_DAYS = 3;
const MAX_WINNERS = 3;

/** One published post on one channel, with its first reading at two days old or more (SQL `cmo_review_posts`). */
export type ReviewPost = {
  itemId: string;
  platform: Platform;
  title: string;
  publishedAt: string;
  pillar: { id: string; name: string } | null;
  format: string | null;
  /** Null: nobody could read it. */
  reach: number | null;
  measuredAt: string | null;
};

const VerdictSchema = z.enum(["strong", "normal", "weak", "unknown"]);
const GroupSchema = z.object({ id: z.string().max(80), name: z.string().max(120), posts: z.number().int().min(1), times: z.number().min(0).nullable(), verdict: VerdictSchema });
const PostRefSchema = z.object({ itemId: z.string().max(80), platform: PlatformSchema, title: z.string().max(120), times: z.number().min(0), pillarId: z.string().max(80).nullable(), format: z.string().max(60).nullable() });

export const WeeklyReviewSchema = z.object({
  version: z.literal(1),
  /** The Monday of the week reviewed. */
  week: z.iso.date(),
  /** The seven days the review covers, Sunday to Saturday: the days since the last reading. */
  from: z.iso.date(),
  to: z.iso.date(),
  /** Posts that went out in those days; a post on two channels is one post. */
  posts: z.number().int().min(0),
  /** False until one channel has enough measured posts to compare. */
  enough: z.boolean(),
  best: PostRefSchema.nullable(),
  pillars: z.array(GroupSchema).max(20),
  formats: z.array(GroupSchema).max(40),
  winners: z.array(PostRefSchema).max(MAX_WINNERS),
  missing: z.array(z.object({ platform: PlatformSchema, posts: z.number().int().min(1) })).max(PLATFORMS.length),
});
export type WeeklyReview = z.infer<typeof WeeklyReviewSchema>;
type Group = z.infer<typeof GroupSchema>;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Numbers read before this moment count: the end of Saturday where the founder is, the day before the review. */
export function reviewUntil(week: string, timezone = "UTC"): Date {
  return dayStart(addDays(week, 6), timezone);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
const round1 = (n: number) => Math.round(n * 10) / 10;
/** A title or a pillar's name goes into a prompt and an email: one line, no tag, bounded. */
const clean = (text: string, max: number) => text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

export function buildReview({ week, until, posts }: { week: string; until: Date; posts: ReviewPost[] }): WeeklyReview {
  const end = until.getTime();
  const start = end - 7 * DAY_MS;
  const measured = posts.filter((p): p is ReviewPost & { reach: number; measuredAt: string } => p.reach !== null && p.measuredAt !== null && Date.parse(p.measuredAt) < end);

  const usual = new Map<Platform, number>();
  for (const platform of PLATFORMS) {
    const reach = measured.filter((p) => p.platform === platform).map((p) => p.reach);
    if (reach.length >= MIN_POSTS_PER_CHANNEL && median(reach) > 0) usual.set(platform, median(reach));
  }
  const scored = measured.flatMap((p) => (usual.has(p.platform) ? [{ ...p, times: p.reach / usual.get(p.platform)! }] : []));

  /** Groups by pillar or format. A post on two channels gives its group one score, the average of the two. */
  const groups = (keyOf: (p: ReviewPost) => { id: string; name: string } | null): Group[] => {
    const by = new Map<string, { name: string; items: Set<string>; scores: Map<string, number[]> }>();
    for (const p of measured) {
      const key = keyOf(p);
      if (!key) continue;
      const g = by.get(key.id) ?? { name: key.name, items: new Set<string>(), scores: new Map<string, number[]>() };
      g.items.add(p.itemId);
      by.set(key.id, g);
    }
    for (const p of scored) {
      const g = by.get(keyOf(p)?.id ?? "");
      if (g) g.scores.set(p.itemId, [...(g.scores.get(p.itemId) ?? []), p.times]);
    }
    return [...by]
      .map(([id, g]): Group => {
        const scores = [...g.scores.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length);
        const times = scores.length ? median(scores) : null;
        const verdict = times === null || scores.length < MIN_POSTS_TO_JUDGE ? "unknown" : times >= STRONG_TIMES ? "strong" : times <= WEAK_TIMES ? "weak" : "normal";
        return { id: id.slice(0, 80), name: clean(g.name, 120), posts: g.items.size, times: times === null ? null : round1(times), verdict };
      })
      .sort((a, b) => (b.times ?? -1) - (a.times ?? -1) || b.posts - a.posts);
  };

  const ref = (p: (typeof scored)[number]) => ({ itemId: p.itemId, platform: p.platform, title: clean(p.title, 120), times: round1(p.times), pillarId: p.pillar?.id.slice(0, 80) ?? null, format: p.format?.slice(0, 60) ?? null });
  // This week's posts are the ones first read in these seven days, so each post is reported in one review only.
  const fresh = scored.filter((p) => Date.parse(p.measuredAt) >= start).sort((a, b) => b.times - a.times);
  const winners: ReturnType<typeof ref>[] = [];
  for (const p of fresh) if (p.times >= WINNER_TIMES && winners.length < MAX_WINNERS && !winners.some((w) => w.itemId === p.itemId)) winners.push(ref(p));

  const missing = PLATFORMS.flatMap((platform) => {
    const count = posts.filter((p) => {
      const out = Date.parse(p.publishedAt);
      return p.platform === platform && p.reach === null && out <= end - LATE_DAYS * DAY_MS && out > start - LATE_DAYS * DAY_MS;
    }).length;
    return count ? [{ platform, posts: count }] : [];
  });

  return {
    version: 1,
    week,
    from: addDays(week, -1),
    to: addDays(week, 5),
    posts: new Set(posts.filter((p) => Date.parse(p.publishedAt) >= start && Date.parse(p.publishedAt) < end).map((p) => p.itemId)).size,
    enough: usual.size > 0,
    best: fresh[0] && fresh[0].times > 1 ? ref(fresh[0]) : null,
    pillars: groups((p) => p.pillar).slice(0, 20),
    formats: groups((p) => (p.format ? { id: p.format, name: p.format } : null)).slice(0, 40),
    winners,
    missing,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const groupText = (g: Group) => `${g.name}: ${plural(g.posts, "post", "posts")}, ${g.times}× your usual`;

export type ReviewLine = { label: string; text: string };

/** The review as short lines, the same on Analytics and in the Monday email. */
export function reviewLines(r: WeeklyReview): ReviewLine[] {
  const strong = r.pillars.filter((p) => p.verdict === "strong");
  const weak = r.pillars.filter((p) => p.verdict === "weak");
  const lines: ReviewLine[] = [];
  if (r.best) lines.push({ label: "Best post", text: `“${r.best.title}” · ${PLATFORM_LABEL[r.best.platform]} · ${r.best.times}× your usual` });
  for (const p of strong) lines.push({ label: "Working", text: groupText(p) });
  for (const p of weak) lines.push({ label: "Weaker", text: groupText(p) });
  if (!r.enough) lines.push({ label: "Compare", text: r.posts || r.pillars.length || r.missing.length ? `Not enough posts yet. It takes ${MIN_POSTS_PER_CHANNEL} measured posts on one channel.` : "No posts went out this week." });
  else if (!lines.length) lines.push({ label: "Compare", text: r.posts ? "Your posts did about as well as usual." : "No posts went out this week." });
  for (const m of r.missing) lines.push({ label: "No numbers", text: `${plural(m.posts, "post", "posts")} on ${PLATFORM_LABEL[m.platform]}` });
  return lines;
}

/** The `general` lesson the Monday plan reads (`cmo_lessons`, at most 600 characters). */
export function lessonOf(r: WeeklyReview, goal: string): string {
  const strong = r.pillars.filter((p) => p.verdict === "strong");
  const weak = r.pillars.filter((p) => p.verdict === "weak");
  const parts = [
    clean(goal, 200),
    r.best ? `Best post: "${r.best.title.slice(0, 80)}" on ${PLATFORM_LABEL[r.best.platform]}, ${r.best.times}x the usual.` : "",
    strong[0] ? `Working: the pillar "${strong[0].name.slice(0, 60)}" (${strong[0].times}x over ${strong[0].posts} posts). Give it one more post next week.` : "",
    weak[0] ? `Weaker: the pillar "${weak[0].name.slice(0, 60)}" (${weak[0].times}x over ${weak[0].posts} posts). Keep at least one post on it.` : "",
    !strong.length && !weak.length ? "The numbers do not show a stronger or weaker pillar yet. Keep the pillars even." : "",
  ];
  return parts.filter(Boolean).join(" ").slice(0, 600);
}
