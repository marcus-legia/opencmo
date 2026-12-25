/**
 * The week's schedule: which topic, idea and format each post takes, decided by code (owner, 2026-12-23).
 *
 *   npx tsx lib/cmo/week-schedule.check.ts
 */
import assert from "node:assert/strict";

import type { Ingredient, IngredientKind } from "./ingredients";
import type { Pillar } from "./jobs/pillar-sources";
import type { ItemRow } from "./jobs/types";
import { formatOf } from "./writer/formats";
import { businessFacts, scheduleWeek, storedPlan, type ScheduleInput } from "./week-schedule";
import type { WeeklyReview } from "./weekly-review";

const TODAY = "2026-12-28";
const pillar = (name: string, id: string): Pillar => ({ id, name, promise: "", standing: "", proof: "reasoned", evidence: [], formats: [], product: false });
const pillars = [pillar("Cleaning order", "cleaning-order"), pillar("Stains", "stains"), pillar("Rentals", "rentals")];
const KINDS: IngredientKind[] = ["question", "mistake", "debate", "tip"];
const NOUNS = ["shower", "mirror", "carpet", "kettle", "window", "sofa", "oven", "gutter", "fridge", "mattress", "curtain", "radiator", "doormat", "chandelier", "bookshelf"];
const idea = (p: string, n: number, over: Partial<Ingredient> = {}): Ingredient => ({
  id: `${p}-${n}`, pillar: p, line: `${p} ${NOUNS[n % NOUNS.length]} number${n}`, kind: KINDS[n % 4]!, quote: "", url: "", place: "", score: null, origin: "scan", status: "new", pinned: false, used_at: null,
  created_at: `2026-12-${String(27 - (n % 20)).padStart(2, "0")}T00:00:00Z`, ...over,
});
const full = (n = 12) => pillars.flatMap((p) => Array.from({ length: n }, (_, i) => idea(p.name, i)));
const week = (perDay: string[][] = [["x", "threads"]]) => Array.from({ length: 7 }, (_, day_offset) => perDay.map((targets, slot) => ({ day_offset, slot, targets }))).flat();
const run = (over: Partial<ScheduleInput> = {}) => scheduleWeek({ slots: week(), pillars, shelf: full(), review: null, history: [], facts: ["The same cleaner every visit"], today: TODAY, ...over });
const count = (out: ReturnType<typeof run>) => pillars.map((p) => out.filter((s) => s.plan?.pillar === p.name).length);
const review = (over: Partial<WeeklyReview>): WeeklyReview => ({ version: 1, week: "2026-12-21", from: "2026-12-20", to: "2026-12-26", posts: 7, enough: true, best: null, pillars: [], formats: [], winners: [], missing: [], ...over });
const item = (id: string, over: Partial<ItemRow>): ItemRow => ({ id, run_id: null, department: "post", platform: "X", day: "2026-12-24", idea: "", reason: "", status: "published", priority: "medium", body: {}, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: "2026-12-24T08:00:00Z", ...over }) as ItemRow;

// A plain week: one in five about the business, the rest shared evenly, and everything filled in.
{
  const out = run();
  assert.equal(out.length, 7);
  assert.deepEqual(count(out), [2, 2, 2]);
  assert.equal(out.filter((s) => s.plan?.business).length, 1);
  assert.equal(out.find((s) => s.plan?.business)!.plan!.line, "The same cleaner every visit");
  assert.ok(out.every((s) => s.plan && s.plan.line && formatOf(s.plan.format) && s.reason), "every slot has an idea, a format and a reason");
  assert.equal(new Set(out.map((s) => s.plan!.line)).size, 7, "no idea twice in a week");
  for (let i = 1; i < out.length; i++) assert.notEqual(out[i]!.plan!.pillar, out[i - 1]!.plan!.pillar, "two posts in a row are on two topics");
  for (let i = 2; i < out.length; i++) assert.equal(new Set(out.slice(i - 2, i + 1).map((s) => s.plan!.format)).size, 3, "three posts in a row are built three ways");
  assert.deepEqual(run(), out, "the same data gives the same week");
  assert.deepEqual(run({ facts: [] }).filter((s) => s.plan?.business), [], "a website that says nothing about itself has no business post");
}
// Inside one topic the kinds take turns: a question, then a mistake.
{
  const out = run();
  const kinds = out.filter((s) => s.plan?.pillar === "Stains").map((s) => s.plan!.kind);
  assert.deepEqual(kinds, ["question", "mistake"]);
  // The turn goes on from the last post on that topic.
  const after = run({ history: [item("a", { body: { targets: ["x"], pillar: { id: "stains", name: "Stains", evidence: ["Stains old"] }, from: { topic: "Stains", kind: "mistake", line: "Stains old" }, format: "hot_take" } })] });
  assert.deepEqual(after.filter((s) => s.plan?.pillar === "Stains").map((s) => s.plan!.kind), ["debate", "tip"]);
}
// Pinned first, then the most answered.
{
  const shelf = [idea("Stains", 0), idea("Stains", 4, { score: 3 }), idea("Stains", 3, { pinned: true }), ...full().filter((r) => r.pillar !== "Stains")];
  assert.deepEqual(run({ shelf }).filter((s) => s.plan?.pillar === "Stains").map((s) => s.plan!.ingredient), ["Stains-3", "Stains-4"]);
}
// A topic that does well takes one post from the weakest, which keeps at least one.
{
  const group = (id: string, name: string, times: number, verdict: "strong" | "normal" | "weak") => ({ id, name, posts: 3, times, verdict });
  const lean = run({ review: review({ pillars: [group("cleaning-order", "Cleaning order", 1.8, "strong"), group("stains", "Stains", 1, "normal"), group("rentals", "Rentals", 0.5, "weak")] }) });
  assert.deepEqual(count(lean), [3, 2, 1]);
  assert.ok(lean.some((s) => s.reason.includes("1.8×")), "the reason says why");
  // Three posts: nobody can give one up.
  assert.deepEqual(count(run({ slots: week().slice(0, 3), review: review({ pillars: [group("cleaning-order", "Cleaning order", 1.8, "strong")] }) })), [1, 1, 1]);
}
// A post that reached twice the usual gets one second version, built another way.
{
  const won = item("won", { body: { targets: ["x", "threads"], pillar: { id: "stains", name: "Stains", evidence: ["Blot, never rub"] }, from: { topic: "Stains", kind: "mistake", line: "Blot, never rub" }, format: "habit_fix" } });
  const winners = [{ itemId: "won", platform: "x" as const, title: "Blot it", times: 2.4, pillarId: "stains", format: "habit_fix" }];
  const again = run({ review: review({ winners }), history: [won] }).filter((s) => s.plan?.again);
  assert.equal(again.length, 1);
  assert.deepEqual([again[0]!.plan!.again, again[0]!.plan!.line, again[0]!.plan!.pillar], ["won", "Blot, never rub", "Stains"]);
  assert.notEqual(again[0]!.plan!.format, "habit_fix");
  const none = (history: ItemRow[]) => assert.equal(run({ review: review({ winners }), history }).filter((s) => s.plan?.again).length, 0);
  none([won, item("second", { body: { targets: ["x"], again: "won" } })]);
  none([{ ...won, body: { ...won.body, again: "older" } }]);
  none([]);
}
// Each group of channels has its own week: another topic on the same day, and long posts built as long posts.
{
  const out = run({ slots: week([["x", "threads"], ["linkedin"]]) });
  const on = (t: string) => out.filter((s) => s.targets.includes(t));
  assert.equal(on("linkedin").length, 7);
  assert.ok(on("linkedin").every((s) => formatOf(s.plan!.format)!.long));
  const same = on("x").filter((s, i) => s.plan!.pillar === on("linkedin")[i]!.plan!.pillar);
  assert.equal(same.length, 0, "not the same topic on both on one day");
  assert.equal(new Set(out.map((s) => s.plan!.line)).size >= 13, true, "with a full Library the groups do not share ideas");
  // X on its own posts: its slots are not the shared ones.
  const own = run({ slots: week([["threads"], ["x"]]), own: ["x"] });
  assert.deepEqual([own.filter((s) => s.targets[0] === "x" && s.plan?.business).length, own.filter((s) => s.targets[0] === "threads" && s.plan?.business).length], [1, 1]);
}
// Not enough ideas: an idea used over four weeks ago comes back; then a neighbour's; then the slot stays empty.
{
  const old = idea("Stains", 1, { status: "used", used_at: "2026-11-01T00:00:00Z" });
  const recent = idea("Stains", 2, { status: "used", used_at: "2026-12-20T00:00:00Z" });
  const out = run({ facts: [], pillars: [pillars[1]!], shelf: [idea("Stains", 0), old, recent] });
  assert.deepEqual(out.flatMap((s) => (s.plan ? [s.plan.ingredient] : [])), ["Stains-0", "Stains-1"], "never one used last week");
  assert.equal(out.length, 7, "an empty slot is reported");
  const lent = run({ facts: [], shelf: full().filter((r) => r.pillar !== "Rentals") });
  assert.ok(lent.every((s) => s.plan), "a topic with no ideas lends its days");
  assert.equal(run({ shelf: full().map((r) => ({ ...r, status: "removed" as const })) }).filter((s) => s.plan?.pillar).length, 0, "what the founder removed is not used");
  // Two ideas that say the same thing are one idea.
  const twins = run({ facts: [], pillars: [pillars[1]!], shelf: [idea("Stains", 0, { line: "Blot fresh stains quickly with cold water" }), idea("Stains", 1, { line: "Blot fresh stains with cold water quickly, always" })] });
  assert.equal(twins.filter((s) => s.plan).length, 1);
}
// One extra slot on one day: the topic posted longest ago, never an idea another post is waiting to use.
{
  const waiting = item("w", { status: "planned", day: "2026-12-29", body: { targets: ["x"], plan: { pillar: "Rentals", line: idea("Rentals", 0).line, kind: "question", format: "steps" } } });
  const past = (n: number, p: Pillar) => item(`h${n}`, { day: `2026-12-2${n}`, body: { targets: ["x"], pillar: { id: p.id, name: p.name, evidence: [`old ${n}`] } } });
  const [one] = run({ slots: week().slice(0, 1), history: [waiting, past(5, pillars[0]!), past(4, pillars[1]!)] });
  assert.equal(one!.plan!.pillar, "Stains", "Rentals has a post waiting, Cleaning order went out last");
  const [rental] = run({ slots: week().slice(0, 1), pillars: [pillars[2]!], history: [waiting] });
  assert.notEqual(rental!.plan!.line, idea("Rentals", 0).line);
}
// What the calendar carries comes back whole, or not at all.
{
  const plan = run()[0]!.plan!;
  assert.deepEqual(storedPlan({ plan }), plan);
  for (const bad of [null, {}, { plan: "x" }, { plan: { ...plan, line: "" } }, { plan: { ...plan, format: "sonnet" } }]) assert.equal(storedPlan(bad as never), null);
  assert.equal(storedPlan({ plan: { ...plan, url: "javascript:alert(1)" } })!.url, undefined, "only a link we read");
}
assert.deepEqual(businessFacts({ product: { features: [" We bring our own products ", 3], one_liner: "House cleaning in Leeds" } } as never), ["We bring our own products", "House cleaning in Leeds"]);
assert.deepEqual(businessFacts({}), []);

console.log("week-schedule.check: ok");
