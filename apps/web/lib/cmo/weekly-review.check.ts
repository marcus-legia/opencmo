/**
 * The weekly review: what the numbers read by Saturday say, computed by code. No network, no database, no model.
 *
 *   cd apps/web && npx tsx lib/cmo/weekly-review.check.ts
 */

import assert from "node:assert/strict";

import { buildReview, lessonOf, reviewLines, reviewUntil, WeeklyReviewSchema, type ReviewPost } from "./weekly-review";

const week = "2026-12-14";
const until = reviewUntil(week);
assert.equal(until.toISOString(), "2026-12-20T00:00:00.000Z", "Sunday's review reads what was measured by the end of Saturday");

const at = (daysBefore: number) => new Date(until.getTime() - daysBefore * 86_400_000).toISOString();
let n = 0;
const post = (o: Partial<ReviewPost> & { reach: number | null; ago: number }): ReviewPost => {
  const { ago, ...rest } = o;
  n += 1;
  return { itemId: `i${n}`, platform: "threads", title: `Post ${n}`, publishedAt: at(ago), measuredAt: o.reach === null ? null : at(Math.max(0.5, ago - 2)), pillar: null, format: null, ...rest };
};
const A = { id: "a", name: "Cleaning order" };
const B = { id: "b", name: "Stains that come back" };

// Too few measured posts on a channel: no multiple, no verdict, and the review says so.
const few = buildReview({ week, until, posts: [post({ reach: 900, ago: 4, pillar: A }), post({ reach: 10, ago: 5, pillar: A }), post({ reach: 20, ago: 6, pillar: A })] });
assert.equal(few.enough, false);
assert.equal(few.best, null, "three posts are no basis for a multiple");
assert.deepEqual(few.pillars.map((p) => p.verdict), ["unknown"]);
assert.match(reviewLines(few).map((l) => l.text).join(" "), /Not enough posts/);

// The usual post is the median, so one viral post does not move it.
const posts = [
  post({ reach: 100, ago: 20, pillar: B, format: "steps" }),
  post({ reach: 100, ago: 18, pillar: B, format: "steps" }),
  post({ reach: 40, ago: 15, pillar: B, format: "steps" }),
  post({ reach: 100, ago: 12 }),
  post({ reach: 100, ago: 10 }),
  post({ reach: 180, ago: 6, pillar: A, format: "habit_fix" }),
  post({ reach: 200, ago: 5, pillar: A, format: "habit_fix" }),
  post({ reach: 5000, ago: 4, pillar: A, format: "hot_take", title: "Clean the shower first" }),
];
const review = buildReview({ week, until, posts });
WeeklyReviewSchema.parse(review);
assert.equal(review.enough, true);
assert.equal(review.best?.title, "Clean the shower first");
assert.equal(review.best?.times, 50);
assert.deepEqual(review.pillars.map((p) => [p.id, p.posts, p.times, p.verdict]), [["a", 3, 2, "strong"], ["b", 3, 1, "normal"]]);
assert.equal(review.formats.find((f) => f.id === "habit_fix")?.verdict, "unknown", "two posts say nothing about a format");
assert.deepEqual(review.winners.map((w) => w.times), [50, 2], "posts at twice the usual or more, best first");
assert.equal(review.posts, 3, "posts that went out in the seven days");

// One shared post on two channels is one post of its pillar, not two.
const shared = [...posts.map((p) => ({ ...p, pillar: null, format: null })), ...posts.map((p) => ({ ...p, platform: "x" as const, pillar: null, format: null }))]
  .map((p) => (p.itemId === posts[5]!.itemId || p.itemId === posts[6]!.itemId ? { ...p, pillar: A } : p));
const both = buildReview({ week, until, posts: shared });
assert.equal(both.pillars[0]!.posts, 2);
assert.equal(both.pillars[0]!.verdict, "unknown", "four readings of two posts are still two posts");
assert.equal(both.posts, 3, "a shared post is counted once");

// Weak needs three posts too.
const weak = buildReview({ week, until, posts: [...posts.map((p) => ({ ...p, pillar: null })), post({ reach: 30, ago: 9, pillar: B }), post({ reach: 40, ago: 8, pillar: B }), post({ reach: 50, ago: 7, pillar: B })] });
assert.equal(weak.pillars[0]!.verdict, "weak");

// A post is this week's when its reading is: one read before last Sunday was in the last review.
assert.ok(!review.winners.some((w) => w.itemId === posts[0]!.itemId));
const old = buildReview({ week, until, posts: [...posts.slice(0, 7), post({ reach: 9000, ago: 12 })] });
assert.notEqual(old.best?.times, 90, "last week's hit is not this week's best post");

// Posts nobody could measure are named by channel; one younger than two days is only waiting.
const missing = buildReview({ week, until, posts: [...posts, post({ reach: null, ago: 4, platform: "linkedin" }), post({ reach: null, ago: 1, platform: "x" }), post({ reach: null, ago: 15, platform: "facebook" })] });
assert.deepEqual(missing.missing, [{ platform: "linkedin", posts: 1 }]);
assert.match(reviewLines(missing).map((l) => `${l.label} ${l.text}`).join("\n"), /1 post on LinkedIn/);

// The lesson the Monday plan reads: the goal first, then only what the numbers show, inside the column's 600 characters.
const lesson = lessonOf(review, "Goal met.");
assert.ok(lesson.startsWith("Goal met.") && lesson.includes("Cleaning order") && lesson.length <= 600);
assert.match(lessonOf(few, "Goal met."), /Keep the pillars even/);
const long = buildReview({ week, until, posts: posts.map((p) => ({ ...p, title: "<b>" + "x".repeat(400), pillar: { id: "a", name: "y".repeat(300) } })) });
WeeklyReviewSchema.parse(long);
assert.ok(lessonOf(long, "g".repeat(400)).length <= 600 && !lessonOf(long, "").includes("<"), "bounded, and no tag in a prompt");

// Nothing went out: a calm week, not an error.
const none = buildReview({ week, until, posts: [] });
WeeklyReviewSchema.parse(none);
assert.match(reviewLines(none)[0]!.text, /No posts went out/);

console.log("weekly-review.check: ok");

// The week ends when Saturday does where the founder is; the dates shown stay Sunday to Saturday.
assert.equal(reviewUntil("2026-12-14", "Asia/Ho_Chi_Minh").toISOString(), "2026-12-19T17:00:00.000Z");
assert.equal(reviewUntil("2026-12-14", "America/New_York").toISOString(), "2026-12-20T05:00:00.000Z");
const vn = buildReview({ week: "2026-12-14", until: reviewUntil("2026-12-14", "Asia/Ho_Chi_Minh"), posts: [] });
assert.deepEqual([vn.from, vn.to], ["2026-12-13", "2026-12-19"]);
