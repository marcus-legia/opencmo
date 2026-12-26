/**
 * The posting plan's pure helpers:
 *
 *     cd apps/web && npx tsx lib/cmo/posting-plan.check.ts
 */
import assert from "node:assert/strict";

import defaults from "../../../../packages/contracts/schedule-defaults.json";

import { PostingPlanSchema, REDDIT_PER_WEEK_MAX, TEXT_MAX, TEXT_PLATFORMS, VIDEO_PLATFORMS, activeOnly, chosenChannels, connectedOnly, dayTargets, daysText, defaultPostingPlan, monthlyCredits, planOrDefault, postsOn, redditPerWeekPerSub, redditSubs, redditWeek, savedPlan, subredditName, type PostingPlan } from "./posting-plan";
import { JOB_PRICES } from "./jobs/progress";

const [POST, WEEK, REDDIT] = [JOB_PRICES.post_draft!, JOB_PRICES.plan_week!, JOB_PRICES.reddit_draft!];

const failures: string[] = [];
function check(label: string, run: () => void): void {
  try {
    run();
  } catch (err) {
    failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const zeroVideo = { tiktok: 0, instagram: 0, youtube: 0 };

check("post i targets every platform whose count is above i", () => {
  const plan: PostingPlan = { text: { x: 2, threads: 1, linkedin: 1, facebook: 0 }, video: zeroVideo };
  assert.deepEqual(dayTargets(plan), [["x", "threads"], ["x"], ["linkedin"]]);
});

check("all zero gives no posts", () => {
  const plan: PostingPlan = { text: { x: 0, threads: 0, linkedin: 0, facebook: 0 }, video: zeroVideo };
  assert.deepEqual(dayTargets(plan), []);
});

check("nothing connected defaults to X, one a day", () => {
  const plan = defaultPostingPlan([]);
  assert.equal(plan.text.x, 1);
  assert.equal(plan.text.threads, 0);
  assert.equal(plan.text.linkedin, 0);
});

check("connected platforms default to one a day, video stays off", () => {
  const plan = defaultPostingPlan(["linkedin", "tiktok"]);
  assert.equal(plan.text.linkedin, 1);
  assert.equal(plan.text.x, 0);
  for (const p of VIDEO_PLATFORMS) assert.equal(plan.video[p], 0);
  assert.deepEqual(Object.keys(plan.text), [...TEXT_PLATFORMS]);
});

check("chosen channels fill the default with nothing connected", () => {
  assert.deepEqual(defaultPostingPlan([], ["x", "threads"]).text, { x: 1, threads: 1, linkedin: 0, facebook: 0 });
  assert.deepEqual(defaultPostingPlan([], []).text, { x: 1, threads: 0, linkedin: 0, facebook: 0 });
});

check("connected and chosen join; non-text channels are dropped", () => {
  assert.deepEqual(defaultPostingPlan(["linkedin"], ["threads", "tiktok"]).text, { x: 0, threads: 1, linkedin: 1, facebook: 0 });
});

check("a saved plan wins over the chosen channels", () => {
  assert.equal(planOrDefault({ text: { x: 2 }, video: {} }, [], ["threads"]).text.threads, 0);
  assert.equal(planOrDefault({ text: { x: 2 }, video: {} }, [], ["threads"]).text.x, 2);
  assert.equal(planOrDefault(null, [], ["threads"]).text.threads, 1);
});

check("chosenChannels keeps strings only", () => {
  assert.deepEqual(chosenChannels({ channels: ["x", 3, null, "threads"] }), ["x", "threads"]);
  assert.deepEqual(chosenChannels({ channels: "x" }), []);
  assert.deepEqual(chosenChannels(undefined), []);
});

check("monthlyCredits: the most posts a day, 30 days, plus four week plans", () => {
  const plan = (text: PostingPlan["text"]): PostingPlan => ({ text, video: zeroVideo });
  assert.equal(monthlyCredits(plan({ x: 5, threads: 2, linkedin: 0, facebook: 0 })), 5 * 30 * POST + 4 * WEEK, "one core post serves every platform of its slot");
  assert.equal(monthlyCredits(plan({ x: 1, threads: 1, linkedin: 0, facebook: 0 })), 30 * POST + 4 * WEEK);
  assert.equal(monthlyCredits(plan({ x: 1, threads: 1, linkedin: 1, facebook: 0 })), 60 * POST + 4 * WEEK, "LinkedIn is a post of its own");
  assert.equal(monthlyCredits(plan({ x: 0, threads: 0, linkedin: 0, facebook: 0 })), 0, "no posts, no week plans counted");
});

check("the schema rejects out-of-range counts", () => {
  const base = defaultPostingPlan([]);
  assert.equal(PostingPlanSchema.safeParse(base).success, true);
  // As many as the calendar has times for (owner, 2026-12-23).
  assert.deepEqual(TEXT_MAX, Object.fromEntries(TEXT_PLATFORMS.map((p) => [p, defaults.platforms[p].dailyCap])));
  assert.equal(PostingPlanSchema.safeParse({ ...base, text: { ...base.text, x: 10 } }).success, true);
  assert.equal(PostingPlanSchema.safeParse({ ...base, text: { ...base.text, x: 11 } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, text: { ...base.text, threads: 3 } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, text: { ...base.text, linkedin: 2 } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, video: { ...base.video, tiktok: 8 } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, text: { ...base.text, x: 1.5 } }).success, false);
});

check("a count saved before the most was lowered reads as the most, not as an unset plan", () => {
  const old = { text: { x: 10, threads: 3, linkedin: 3, facebook: 0 }, video: zeroVideo };
  assert.deepEqual(savedPlan(old)?.text, { x: 10, threads: 2, linkedin: 1, facebook: 0 });
  assert.equal(planOrDefault(old, []).text.x, 10);
  assert.equal(savedPlan(null), null);
  assert.equal(savedPlan({ text: { x: "3" }, video: {} }), null);
});

check("connectedOnly: a platform with no account writes nothing, and the saved counts are kept", () => {
  const plan: PostingPlan = { text: { x: 2, threads: 1, linkedin: 3, facebook: 0 }, video: zeroVideo };
  const running = connectedOnly(plan, ["x"]);
  assert.deepEqual(running.text, { x: 2, threads: 0, linkedin: 0, facebook: 0 });
  // The founder's own plan is untouched: connecting Threads again brings its post back without retyping the number.
  assert.deepEqual(plan.text, { x: 2, threads: 1, linkedin: 3, facebook: 0 });
  // Video is not part of this rule.
  assert.deepEqual(running.video, plan.video);
  assert.deepEqual(connectedOnly(plan, []).text, { x: 0, threads: 0, linkedin: 0, facebook: 0 });
  assert.deepEqual(connectedOnly(plan, ["x", "threads", "linkedin"]).text, plan.text);
  // An account connected on a platform the plan has off stays off: connecting is not turning it on.
  assert.equal(connectedOnly({ ...plan, text: { ...plan.text, x: 0 } }, ["x"]).text.x, 0);
});

check("connectedOnly: the day's targets drop the platforms that cannot receive them", () => {
  const plan: PostingPlan = { text: { x: 1, threads: 1, linkedin: 0, facebook: 0 }, video: zeroVideo };
  assert.deepEqual(dayTargets(plan), [["x", "threads"]]);
  assert.deepEqual(dayTargets(connectedOnly(plan, ["x"])), [["x"]]);
  assert.deepEqual(dayTargets(connectedOnly(plan, [])), []);
});

check("Reddit: a plan without the section reads as none, and it is not one of the day's targets", () => {
  const plan: PostingPlan = { text: { x: 1, threads: 0, linkedin: 0, facebook: 0 }, video: zeroVideo };
  assert.equal(redditPerWeekPerSub(plan), 0);
  assert.deepEqual(dayTargets(plan), [["x"]], "Reddit never joins the core post's slots");
  assert.deepEqual(dayTargets({ ...plan, reddit: { perWeekPerSub: 3 } }), [["x"]]);
  // The platform list the day is built from stays the four fast channels.
  assert.deepEqual([...TEXT_PLATFORMS], ["x", "threads", "linkedin", "facebook"]);
});

check("Reddit: the schema takes 0 to 3 a week in one community", () => {
  const base = defaultPostingPlan([]);
  assert.equal(PostingPlanSchema.safeParse(base).success, true, "no Reddit section is valid");
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: 0 } }).success, true);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: REDDIT_PER_WEEK_MAX } }).success, true);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: REDDIT_PER_WEEK_MAX + 1 } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: 1.5 } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeek: 1 } }).success, false, "the unit is per sub");
  // The communities (owner, 2026-12-20): at most 5, names without "r/", no repeats.
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: 1, subs: ["saas", "indiehackers"] } }).success, true);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: 1, subs: ["a1", "b1", "c1", "d1", "e1", "f1"] } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: 1, subs: ["saas", "saas"] } }).success, false);
  assert.equal(PostingPlanSchema.safeParse({ ...base, reddit: { perWeekPerSub: 1, subs: ["r/SaaS"] } }).success, false);
  assert.equal(subredditName(" r/SaaS/ "), "saas");
  assert.equal(subredditName("Hacker News"), null);
  assert.deepEqual(redditSubs(null, ["r/SaaS", "Hacker News", "Facebook group: Founders", "r/indiehackers", "r/SaaS", "r/a1", "r/b1", "r/c1", "r/d1"]), ["saas", "indiehackers", "a1", "b1", "c1"]);
  assert.deepEqual(redditSubs({ ...base, reddit: { perWeekPerSub: 1, subs: ["startups"] } } as PostingPlan, ["r/SaaS"]), ["startups"]);
  assert.deepEqual(redditSubs(null, "not a list"), []);
  const two = { ...base, reddit: { perWeekPerSub: 2, subs: ["saas", "startups"] } } as PostingPlan;
  assert.deepEqual(redditWeek(two, []).map((r) => r.slot), ["saas#1", "saas#2", "startups#1", "startups#2"]);
  assert.deepEqual(redditWeek(two, [], [], 1).map((r) => r.slot), ["saas#1", "startups#1"], "Monday: post 1");
  assert.deepEqual(redditWeek(two, [], [], 3).map((r) => r.slot), ["saas#2", "startups#2"], "Wednesday: post 2");
  assert.deepEqual(redditWeek(two, [], [], 5), [], "Friday: only with three a week");
  assert.deepEqual(redditWeek(two, [], ["reddit"]), [], "a paused Reddit agent writes nothing");
  assert.deepEqual(redditWeek({ ...base, reddit: { perWeekPerSub: 0, subs: ["saas"] } } as PostingPlan, []), []);
  assert.deepEqual(redditWeek(base, ["r/SaaS"]), [], "no Reddit section: none a week");
});

check("monthlyCredits counts Reddit per community, and nothing when none is on", () => {
  const plan: PostingPlan = { text: { x: 1, threads: 0, linkedin: 0, facebook: 0 }, video: zeroVideo, reddit: { perWeekPerSub: 2 } };
  assert.equal(monthlyCredits(plan), 30 * POST + 4 * WEEK, "no communities on: Reddit adds nothing");
  assert.equal(monthlyCredits(plan, 2), 30 * POST + 4 * WEEK + 2 * 2 * 4 * REDDIT, "two a week in each of two communities, four weeks");
  const redditOnly: PostingPlan = { text: { x: 0, threads: 0, linkedin: 0, facebook: 0 }, video: zeroVideo, reddit: { perWeekPerSub: 1 } };
  assert.equal(monthlyCredits(redditOnly, 1), 4 * REDDIT, "Reddit alone still costs its drafts");
  assert.equal(monthlyCredits(redditOnly, 0), 0);
});

check("a paused agent's channel reads as 0 in the running plan (review 2026-12-18)", () => {
  const plan: PostingPlan = { text: { x: 2, threads: 1, linkedin: 1, facebook: 0 }, video: zeroVideo, reddit: { perWeekPerSub: 2 } };
  assert.deepEqual(activeOnly(plan, []), plan, "nothing paused changes nothing");
  const noThreads = activeOnly(plan, ["threads"]);
  assert.equal(noThreads.text.threads, 0, "a paused channel posts nothing");
  assert.equal(noThreads.text.x, 2, "and the others keep their counts");
  assert.equal(plan.text.threads, 1, "the saved plan is not touched: turning it back on brings its posts back");
  assert.deepEqual(dayTargets(noThreads)[0], ["x"], "so it is not one of the day's targets either");
  assert.equal(redditPerWeekPerSub(activeOnly(plan, ["reddit"])), 0, "Reddit's own cadence too");
  assert.equal(activeOnly({ text: plan.text, video: zeroVideo }, ["reddit"]).reddit, undefined, "a plan with no Reddit section stays without one");
});

check("a channel that writes its own posts takes slots of its own (2026-12-19)", () => {
  const plan: PostingPlan = { text: { x: 2, threads: 1, linkedin: 1, facebook: 0 }, video: zeroVideo };
  assert.deepEqual(dayTargets(plan), [["x", "threads"], ["x"], ["linkedin"]],
    "X and Threads share one short post; LinkedIn and Facebook always write their own (owner, 2026-12-22)");
  assert.deepEqual(dayTargets(plan, ["threads"]), [["x"], ["x"], ["threads"], ["linkedin"]], "Threads takes its own slot, after the shared ones");
  assert.deepEqual(dayTargets(plan, ["x"]), [["threads"], ["x"], ["x"], ["linkedin"]], "two a day is two slots of its own");
  assert.deepEqual(dayTargets(plan, ["x", "threads", "linkedin", "facebook"]), [["x"], ["x"], ["threads"], ["linkedin"]],
    "every channel on its own: no shared slot at all");
  assert.deepEqual(dayTargets({ ...plan, text: { ...plan.text, facebook: 2 } }).slice(-2), [["facebook"], ["facebook"]]);
  // And the estimate counts the extra drafts.
  assert.ok(monthlyCredits(plan, 0, ["threads"]) > monthlyCredits(plan), "its own slots cost their own drafts");
});

check("posting days: absent is every day, and the text says them", () => {
  const plan: PostingPlan = { text: { x: 2, threads: 0, linkedin: 0, facebook: 0 }, video: zeroVideo };
  assert.equal(daysText(plan), "every day");
  assert.ok(postsOn(plan, 0));
  const work = { ...plan, days: [1, 2, 3, 4, 5] };
  assert.deepEqual([postsOn(work, 5), postsOn(work, 0)], [true, false]);
  assert.equal(daysText(work), "Monday to Friday");
  assert.equal(daysText({ ...plan, days: [5, 1, 3] }), "Mon, Wed and Fri");
  assert.equal(daysText({ ...plan, days: [6, 0] }), "Sat and Sun");
  assert.equal(daysText({ ...plan, days: [2] }), "Tuesday");
  assert.equal(monthlyCredits({ ...plan, days: [1] }), 4 * WEEK + Math.round((2 * 30) / 7) * POST, "one day a week costs a seventh");
  assert.deepEqual(connectedOnly(work, ["x"]).days, work.days, "the running plan keeps them");
  assert.deepEqual(savedPlan(work)?.days, work.days);
  for (const days of [[], [7], [1, 1]]) assert.equal(savedPlan({ ...plan, days }), null, JSON.stringify(days));
});

if (failures.length) {
  console.error(`posting-plan.check: ${failures.length} failed\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("posting-plan.check: ok");
