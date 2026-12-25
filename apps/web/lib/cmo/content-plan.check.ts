/**
 * The content plan's parts, as Posts > What to write and Context show and save them, and the week behind the topics.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/content-plan.check.ts
 */
import assert from "node:assert/strict";

import { dayAsks } from "./day-asks";
import { firstContentPlan, followPillars, founderPlanLines, planParts, untouchedContentPlan, withPlanParts } from "./content-plan";
import type { Ingredient } from "./ingredients";
import { weekTopics } from "./week-topics";

const fields = { topics: [], rhythm: "Three posts a week", pillars: [{ name: "Stains", promise: "Clean clothes", proof: "reasoned" }, { name: "Drains", promise: "No clogs", proof: "observed" }] };
const first = firstContentPlan(fields);
const parts = planParts(first, fields);
assert.equal(parts.language, "English.");
assert.match(parts.voice, /^plain, direct/);
assert.match(parts.never, /^pitching the product/);
assert.deepEqual([parts.days, parts.rules], [[], ""], "our own template holds nothing of the founder's");
assert.equal(withPlanParts(first, fields, parts), first, "nothing changed, nothing rewritten");

// One part changes; every other line stays, in its place.
const spanish = withPlanParts(first, fields, { ...parts, language: "Spanish" });
assert.equal(spanish, first.replace("Language: English.", "Language: Spanish"));
const both = withPlanParts(first, fields, { ...parts, voice: "Warm.\nShort.", never: "Prices" });
assert.deepEqual([planParts(both, fields).voice, planParts(both, fields).never, planParts(both, fields).language], ["Warm. Short.", "Prices", "English."]);
assert.ok(both.indexOf("Voice:") < both.indexOf("Hook:") && both.indexOf("Hook:") < both.indexOf("Never:"), "each back in its place");
assert.equal(planParts(withPlanParts(first, fields, { ...parts, never: "" }), fields).never, "");

// Days and rules of their own: read back as written, read by the week plan, and removed without a trace.
const full = { ...parts, days: ["Every Friday: One lesson from a customer call"], rules: "Say van, not truck.\nWe never open on Sundays" };
const mine = withPlanParts(first, fields, full);
assert.deepEqual(planParts(mine, fields), full);
assert.deepEqual(dayAsks(mine).map((a) => [a.days, a.idea]), [[[5], "One lesson from a customer call"]]);
assert.ok(founderPlanLines(mine, fields).includes("Every Friday: One lesson from a customer call"));
assert.equal(withPlanParts(mine, fields, parts), first);
assert.ok(untouchedContentPlan(withPlanParts(mine, fields, parts), fields), "a plan put back is untouched again");

// A plan the founder wrote as they liked: shown whole, and kept when another part is saved.
const free = "Week 1: why invoices get paid late.\n\nNever:\n- Discounts\n- Politics\n\nTalk about:\nOn Mondays, share one billing tip";
const read = planParts(free, fields);
assert.deepEqual(read, { language: "", voice: "", never: "- Discounts\n- Politics", days: ["On Mondays, share one billing tip"], rules: "Week 1: why invoices get paid late.\nTalk about:" });
const dutch = withPlanParts(free, fields, { ...read, language: "Dutch" });
assert.deepEqual(planParts(dutch, fields), { ...read, language: "Dutch" });
assert.ok(free.split("\n").every((line) => dutch.includes(line)), "no line of theirs is lost");
assert.equal(planParts(withPlanParts("", fields, { ...planParts("", fields), rules: "Only our own work." }), fields).rules, "Only our own work.");

// Renaming a topic after that still moves only our own list.
const renamed = { ...fields, pillars: [{ ...fields.pillars[0]!, name: "Red wine" }, fields.pillars[1]!] };
const followed = String(followPillars({ ...fields, content_plan: mine }, { ...renamed, content_plan: mine }).content_plan);
assert.deepEqual(planParts(followed, renamed), full);
assert.match(followed, /- Red wine — Clean clothes/);

// The week behind the topics.
const idea = (pillar: string, line: string, more: Partial<Ingredient> = {}): Ingredient => ({ id: line, pillar, line, kind: "tip", quote: "", url: "", place: "", score: null, origin: "plan", status: "new", pinned: false, used_at: null, created_at: "2026-12-20T00:00:00Z", ...more });
const post = (day: string, status: "planned" | "published", plan: Record<string, unknown> | null) => ({ day, status, body: plan ? { plan: { format: "quick_tip", ...plan } } : {} });
const week = weekTopics({
  names: ["Stains", "Drains", "New one"],
  today: "2026-12-24",
  items: [post("2026-12-22", "published", { pillar: "Stains", line: "Salt first" }), post("2026-12-23", "planned", { pillar: "Stains", line: "Missed" }), post("2026-12-25", "planned", { pillar: "Stains", line: "Cold water" }), post("2026-12-26", "planned", { business: true, line: "We come at night" }), post("2026-12-27", "planned", null)],
  shelf: [idea("Stains", "Soap last"), idea("Drains", "Hot water"), idea("Drains", "Pull the hair out", { pinned: true }), idea("Drains", "Gone", { status: "used" })],
});
assert.deepEqual(week, {
  posts: 5,
  business: 1,
  topics: { Stains: { posts: 3, next: "Cold water", ready: 1 }, Drains: { posts: 0, next: "Pull the hair out", ready: 2 }, "New one": { posts: 0, next: null, ready: 0 } },
});
console.log("content-plan.check: ok");
