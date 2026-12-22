/**
 * A planned post comes from the founder's material, not from what the model knows (owner, 2026-12-22).
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/plan-ground.check.ts
 */
import assert from "node:assert/strict";

import { firstContentPlan } from "../generate";
import { aboutBusiness, nextPillarIdea, onMaterial, realSources, toPlanItems } from "./plan-week";
import type { Documents } from "./types";

const pillars = [{ name: "The order you clean in", promise: "", standing: "", proof: "reasoned", evidence: ["Clean the shower before the mirror. Steam fogs it.", "Dust before you vacuum the floor."], formats: [] }];
const plan = { topics: ["The order you clean in"], rhythm: "", pillars };
const docs = (content_plan = firstContentPlan(plan as never)) => ({ post_plan: { ...plan, content_plan } }) as unknown as Documents;

const from = (idea: string, over: Record<string, unknown> = {}, d = docs()) => onMaterial([{ department: "post", idea, sources: [], angle: "share", ...over } as never], d).length === 1;

assert.equal(from("The order you clean in: why the shower goes before the mirror"), true);
assert.equal(from("The order you clean in: vinegar removes hard water stains"), false, "a tip of the model's own, under a real pillar's name");
assert.equal(from("Vinegar removes hard water stains", { sources: ["C1"] }), true, "a conversation the plan cites is material too");
// A few shared words are not a source (real run, 2026-12-22): the idea names its pillar, and rests on that pillar's line.
assert.equal(from("What to wear when you clean the shower and the mirror"), false);
assert.equal(from("the order you clean in: dust before the vacuum touches the floor"), true, "the name in any case");
// The post about the business rests on what the business said about itself, and there is one in five of them.
const shop = { ...docs(), product: { name: "BrightNest", one_liner: "House cleaning in Leeds", features: ["The same cleaner every visit", "We bring our own products"], pricing: "From £18 an hour" } } as unknown as Documents;
assert.equal(from("Why the same cleaner comes every visit", { angle: "cta" }, shop), true);
assert.equal(from("The same cleaner every visit, from £12 an hour", { angle: "cta" }, shop), false, "a price the business never gave");
assert.equal(from("How to list last weekend's housework and mark the slowest jobs", { angle: "cta" }, shop), false, "a tip of the model's own, marked as the business post");
const offers = Array.from({ length: 5 }, () => ({ department: "post", idea: "Why the same cleaner comes every visit", sources: [], angle: "cta" }) as never);
assert.equal(onMaterial(offers, shop).length, 1, "five posts, one about the business");
assert.equal(from("Vinegar removes hard water stains", { department: "reddit" }), true, "only posts are held to it");
// Nothing was read about the field: the model planned a whole week from what it knows (three real runs, 2026-12-22).
// Its ideas go, and the slots take the subjects the website gave.
const bare = { post_plan: { topics: ["No time to clean at the weekend", "Rental must be clean between tenants"] } } as unknown as Documents;
assert.equal(from("The order of jobs in a rental between tenants: repairs first, then the clean", {}, bare), false);
assert.equal(from("Rental between tenants", { sources: ["C1"] }, bare), true);
assert.equal(nextPillarIdea(bare, ["No time to clean at the weekend"]), "Rental must be clean between tenants");
// The founder's own plan is theirs to widen; the one we wrote is not a source.
assert.equal(from("Vinegar and hard water stains", {}, docs("Every Friday: hard water stains and vinegar.")), true);
assert.equal(from("What people raised in the threads and how they are handling it"), false);
// A pillar renamed after the plan was written: our own template is still not a source (review, 2026-12-22).
const renamed = { post_plan: { ...plan, pillars: [{ ...pillars[0]!, name: "Cleaning in order" }], content_plan: firstContentPlan(plan as never) } } as unknown as Documents;
assert.equal(from("Share the drain problem most homeowners miss", {}, renamed), false);
const added = { post_plan: { ...renamed.post_plan, content_plan: `${firstContentPlan(plan as never)}\nEvery Friday: hard water stains and vinegar.` } } as unknown as Documents;
assert.equal(from("Vinegar and hard water stains", {}, added), true, "the line the founder added is");
assert.equal(from("Share the drain problem most homeowners miss", {}, added), false);
// Which posts are about the business: the draft writes those from the Product document, not from a pillar.
assert.equal(aboutBusiness("Why the same cleaner comes every visit", shop), true);
assert.equal(aboutBusiness("The order you clean in: why the shower goes before the mirror", shop), false);

const library = [{ id: "t1", name: "Late payments", count: 1, entries: [{ opportunityId: "o1", platform: "reddit", community: "freelance", postedAt: null, summary: "Chasing a client", quotes: [] }] }] as never;
assert.deepEqual(realSources(["c1", "C99"], library), ["c1"], "a made-up conversation is no source");

// The day's post when its idea does not hold up: the next line nobody has posted from.
assert.equal(nextPillarIdea(docs(), []), "The order you clean in: Clean the shower before the mirror. Steam fogs it.");
assert.equal(nextPillarIdea(docs(), ["The order you clean in: Clean the shower before the mirror. Steam fogs it."]), "The order you clean in: Dust before you vacuum the floor.");
assert.equal(nextPillarIdea({} as Documents, []), null);
// The planner restates a line in its own words: that line is used all the same. Newest first; the oldest comes round again.
const shower = "The order you clean in: why the shower goes before the mirror";
const dust = "The order you clean in: dust first, vacuum the floor after";
assert.match(nextPillarIdea(docs(), [shower])!, /Dust before/);
assert.match(nextPillarIdea(docs(), [shower, dust])!, /Dust before/);
assert.match(nextPillarIdea(docs(), [dust, shower])!, /Clean the shower/);

// An empty slot takes a line the week does not use yet, before it repeats one.
const used = "The order you clean in: Clean the shower before the mirror, steam fogs it";
const week = toPlanItems({ items: [{ department: "post", platform: "x", day_offset: 0, slot: 0, idea: used, reason: "r", sources: [], image: false }] } as never, { text: { x: 1, threads: 0, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } } as never, { docs: docs(), library: [] });
assert.equal(week[0]!.idea, used);
assert.equal(week[1]!.idea, "The order you clean in: Dust before you vacuum the floor.");
// With every line used, the first slot to repeat takes the line planned furthest from it.
const both = toPlanItems({ items: ["Clean the shower before the mirror", "Dust before you vacuum the floor"].map((idea, slot) => ({ department: "post", platform: "x", day_offset: slot, slot: 0, idea: `The order you clean in: ${idea}`, reason: "r", sources: [], image: false })) } as never, { text: { x: 2, threads: 0, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } } as never, { docs: docs(), library: [] });
assert.match(both.find((p) => p.slot === 1)!.idea, /Dust before/, "not the same line twice on day one");

console.log("plan-ground.check: ok");
