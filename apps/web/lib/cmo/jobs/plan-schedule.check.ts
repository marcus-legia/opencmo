/**
 * The scheduled week through the jobs (owner, 2026-12-23): the plan gives each post its topic, idea and format, the
 * planner model only words the angle, and the draft is written from exactly what its slot says.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/plan-schedule.check.ts
 */
import assert from "node:assert/strict";

import type { Ingredient } from "../ingredients";
import { storedPlan } from "../week-schedule";
import { memoryStore } from "./memory-store";
import { drainCmoQueue } from "./runner";
import { isoDay, type Documents, type ItemRow } from "./types";

process.env.OPENCMO_CMO_FAKE ??= "1";

const pillars = ["Cleaning order", "Stains", "Rentals"].map((name) => ({ name, promise: `Know ${name.toLowerCase()}`, standing: "", proof: "reasoned", evidence: [] as string[], formats: [] }));
const docs = {
  product: { name: "BrightNest", one_liner: "House cleaning in Leeds", features: ["The same cleaner every visit"] },
  strategy: { icp: "Busy families" },
  post_plan: { topics: ["Cleaning"], rhythm: "", channels: ["x", "threads"], pillars },
} as unknown as Documents;
const KINDS = ["question", "mistake", "debate", "tip"] as const;
const THINGS = ["shower", "mirror", "carpet", "kettle", "window", "sofa", "oven", "gutter"];
const shelf = (): Ingredient[] =>
  pillars.flatMap((p) => THINGS.map((thing, n) => ({ id: `${p.name}-${n}`, pillar: p.name, line: `In ${p.name.toLowerCase()} the ${thing} needs ${["warm soap", "dry cloth", "slow drying", "white vinegar", "cold rinsing", "gentle brushing", "short soaking", "daily airing"][n]}`, kind: KINDS[n % 4]!, quote: "", url: "https://www.reddit.com/r/CleaningTips/comments/1/", place: "r/CleaningTips", score: n, origin: "scan" as const, status: "new" as const, pinned: false, used_at: null, created_at: "2026-12-20T00:00:00Z" })));

type Call = { label: string; prompt: string; system: string };
const stocked = (rows = shelf(), plan: Record<string, unknown> = {}) => {
  const m = memoryStore({ ...docs, post_plan: { ...docs.post_plan, ...plan } }, []);
  m.posting.plan = { text: { x: 1, threads: 1, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } };
  m.ingredients.push(...rows);
  return m;
};
type Mem = ReturnType<typeof stocked>;
const drain = async (m: Mem, answer: (call: Call) => unknown = () => undefined) => {
  const calls: Call[] = [];
  await drainCmoQueue(m.store, { think: async (call) => (calls.push(call as never), (answer(call as never) ?? call.fake!()) as never) });
  return calls;
};
const posts = (m: Mem, status = "planned") => m.items.filter((i) => i.department === "post" && i.status === status).sort((a, b) => a.day.localeCompare(b.day));

async function main() {
  // The plan: every post has its idea, and one call words the angles.
  {
    const m = stocked();
    const run = m.enqueue("plan_week", { source: "schedule" });
    let good = "";
    const calls = await drain(m, (call) => {
      if (call.label !== "plan_week") return undefined;
      const lines = [...call.prompt.matchAll(/^<post id="(s\d+)"[\s\S]*?^What it teaches: (.+)$/gm)];
      assert.equal(lines.length, 6, "six posts teach an idea, one is about the business");
      good = `Why ${lines[0]![2]!.toLowerCase()}`;
      return { items: [{ slot: lines[0]![1], angle: good }, { slot: lines[2]![1], angle: `The post looks at this: ${lines[2]![2]}` }, { slot: lines[1]![1], angle: "Vinegar dissolves limescale in ten minutes" }, { slot: "s99", angle: "Nowhere" }] };
    });
    assert.equal(run.status, "done", run.error ?? "");
    assert.equal(calls.filter((c) => c.label === "plan_week").length, 1);
    assert.ok(!/Sales|library/i.test(calls[0]!.system), "nothing about Sales is left");
    const week = [...posts(m), ...posts(m, "in_review")].sort((a, b) => a.day.localeCompare(b.day));
    assert.equal(week.length, 7);
    const planned = posts(m).map((i) => ({ i, plan: storedPlan(i.body)! }));
    assert.ok(planned.every((p) => p.plan), "every planned post carries what it is written from");
    assert.equal(planned.filter((p) => p.plan.business && p.i.body.angle === "cta").length, 1);
    assert.ok(week.some((i) => i.idea === good), "an angle on its own idea is kept");
    assert.ok(!week.some((i) => /the post/i.test(i.idea)), "nor one about the post itself");
    assert.ok(!week.some((i) => /Vinegar/.test(i.idea)), "one from what the model knows is not: the idea itself stands");
    assert.ok(planned.filter((p) => p.i.idea !== good).every((p) => p.i.idea === p.plan.line));
  }

  // The model is down: the week is still planned.
  {
    const m = stocked();
    const run = m.enqueue("plan_week", {});
    await drain(m, (call) => { if (call.label === "plan_week") throw new Error("busy"); });
    assert.equal(run.status, "done", run.error ?? "");
    assert.equal(posts(m).length, 7);
  }

  // The draft is written from its slot: that idea alone, that format, and where it came from.
  const planOne = async (m: Mem) => {
    m.enqueue("plan_week", {});
    await drain(m);
    return posts(m)[0]!;
  };
  const draft = async (m: Mem, item: ItemRow) => {
    const run = m.enqueue("post_draft", { source: "schedule", item_id: item.id });
    const calls = await drain(m);
    return { run, calls, card: m.items.find((i) => i.id === item.id)! };
  };
  {
    const m = stocked();
    const item = await planOne(m);
    const plan = storedPlan(item.body)!;
    const { run, calls, card } = await draft(m, item);
    assert.equal(run.status, "done", run.error ?? "");
    assert.deepEqual((card.body.pillar as { evidence: string[] }).evidence, [plan.line]);
    assert.equal(card.body.format, plan.format);
    assert.deepEqual(card.body.from, { topic: plan.pillar, kind: plan.kind, line: plan.line, url: plan.url, place: plan.place });
    assert.equal([...calls.find((c) => c.label === "pick_format")!.prompt.matchAll(/^- [a-z_]+: .* Use it when:/gm)].length, 1, "the format is decided");
  }
  // Removed from the Library since Monday: another idea of that topic, and the calendar says so.
  {
    const m = stocked();
    const item = await planOne(m);
    const plan = storedPlan(item.body)!;
    m.ingredients.find((r) => r.line === plan.line)!.status = "removed";
    const { card } = await draft(m, item);
    const line = (card.body.pillar as { evidence: string[] }).evidence[0]!;
    assert.notEqual(line, plan.line);
    assert.equal(card.idea, line);
    assert.ok(!posts(m).some((i) => storedPlan(i.body)!.line === line), "never one another post is waiting to use");
  }
  // The post about the business rests on the website, not on a pillar.
  {
    const m = stocked();
    await planOne(m);
    const item = posts(m).find((i) => storedPlan(i.body)!.business)!;
    item.day = isoDay(-1);
    const { card, calls } = await draft(m, item);
    assert.equal(card.body.pillar, undefined);
    assert.ok(calls.some((c) => c.label !== "pick_format" && c.prompt.includes("The same cleaner every visit") && c.prompt.includes("inviting them to try")));
  }
  // Planned again mid-week: what is written stays, and its slot is not planned twice.
  {
    const m = stocked();
    const item = await planOne(m);
    const { card } = await draft(m, item);
    const used = (card.body.pillar as { evidence: string[] }).evidence[0]!;
    m.ingredients.find((r) => r.line === used)!.status = "used";
    await planOne(m);
    assert.equal(posts(m).length, 6);
    assert.ok(!posts(m).some((i) => i.day === card.day || storedPlan(i.body)!.line === used));
  }
  // A slot added after the plan takes the next idea, with no planning call; with nothing left it is not written.
  {
    const extra = (m: Mem): ItemRow => {
      const row = { id: "extra", run_id: null, department: "post", platform: "X", day: isoDay(), idea: "Today's post, from your content plan", reason: "", status: "planned", priority: "medium", body: { slot: 1, targets: ["x"], planned_from: "day_fill" }, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: new Date().toISOString() } as ItemRow;
      m.items.push(row);
      return row;
    };
    const m = stocked();
    await planOne(m);
    const { card, calls } = await draft(m, extra(m));
    assert.ok(!calls.some((c) => c.label === "plan_idea"));
    const line = (card.body.pillar as { evidence: string[] }).evidence[0]!;
    assert.ok(!posts(m).some((i) => storedPlan(i.body)!.line === line));
    assert.equal(card.idea, line);
    const bare = stocked(shelf().map((r) => ({ ...r, status: "used" as const, used_at: new Date().toISOString() })));
    const none = await draft(bare, extra(bare));
    assert.equal((none.run.output as { refund?: boolean }).refund, true);
    assert.equal(none.card.status, "skipped");
  }
  // The founder's own hand: an idea they wrote stays on its day, and a line of their content plan takes its weekday.
  {
    const at = (n: number) => new Date(Date.parse(`${isoDay()}T00:00:00Z`) + n * 86_400_000);
    const name = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][at(3).getUTCDay()];
    const m = stocked(shelf(), { content_plan: `On ${name}, share a before and after of one room` });
    m.items.push({ id: "mine", run_id: null, department: "post", platform: "X", day: isoDay(2), idea: "Why I quote by the room", reason: "Your idea.", status: "planned", priority: "medium", body: { slot: 0, targets: ["x", "threads"], source: "founder" }, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: new Date().toISOString() } as ItemRow);
    m.enqueue("plan_week", {});
    await drain(m);
    const on = (n: number) => posts(m).filter((i) => i.day === isoDay(n));
    assert.deepEqual(on(2).map((i) => i.idea), ["Why I quote by the room"], "one post that day, theirs");
    assert.deepEqual(on(3).map((i) => [i.idea, i.body.source, i.reason]), [["Share a before and after of one room", "content_plan", "From your content plan."]]);
    // A post the founder moved stays, and its idea is not planned a second time.
    const moved = stocked();
    const line = moved.ingredients[0]!;
    moved.items.push({ id: "moved", run_id: null, department: "post", platform: "X", day: isoDay(2), idea: line.line, reason: "", status: "planned", priority: "medium", body: { slot: 0, targets: ["x", "threads"], moved: true, plan: { pillar: line.pillar, line: line.line, format: "steps", ingredient: line.id } }, final_text: null, external_url: null, decided_at: null, published_at: null, created_at: new Date().toISOString() } as ItemRow);
    moved.enqueue("plan_week", {});
    await drain(moved);
    assert.deepEqual(posts(moved).filter((i) => i.day === isoDay(2)).map((i) => i.id), ["moved"], "the moved post keeps its day");
    assert.equal([...posts(moved), ...posts(moved, "in_review")].filter((i) => storedPlan(i.body)?.line === line.line || (i.body.from as { line?: string } | undefined)?.line === line.line).length, 1, "its idea once");
    // A week of four days has four posts.
    const four = stocked();
    four.posting.plan!.days = [0, 1, 2, 3].map((n) => at(n).getUTCDay());
    four.enqueue("plan_week", {});
    await drain(four);
    assert.deepEqual([...new Set([...posts(four), ...posts(four, "in_review")].map((i) => i.day))].sort(), [0, 1, 2, 3].map((n) => isoDay(n)));
  }
  // What a pillar says reaches all three steps: the plan, the writing, and the check of what was written.
  {
    const m = stocked(shelf(), { pillars: pillars.map((p, i) => ({ ...p, promise: `Reader promise ${i}`, standing: `Founder standing ${i}` })) });
    m.enqueue("plan_week", {});
    const planning = (await drain(m)).find((c) => c.label === "plan_week")!.prompt;
    const item = posts(m).find((i) => storedPlan(i.body)!.pillar)!;
    const plan = storedPlan(item.body)!;
    const at = pillars.findIndex((p) => p.name === plan.pillar);
    for (const [i, p] of pillars.entries()) {
      assert.ok(planning.includes(`<pillar name="${p.name}" proof="reasoned"`), "plan: every pillar");
      assert.ok(planning.includes(`Reader promise ${i}`) && planning.includes(`Founder standing ${i}`), "plan: what it says");
    }
    assert.ok(planning.includes(`What it teaches: ${plan.line}`), "plan: the post's own line");

    item.day = isoDay();
    m.enqueue("post_draft", { source: "schedule", item_id: item.id });
    const off = "You can grow faster when you post more often and talk to your audience.";
    const on = `${plan.line}.\n\nYou see it the next day.`;
    const calls = await drain(m, (call) => ({ pick_format: { spark: plan.line, format: plan.format }, draft_post: { text: off, rationale: "" }, fix_post: { text: on, rationale: "" }, write_hooks: { hooks: [] } })[call.label]);
    const writing = calls.find((c) => c.label === "draft_post")!.prompt;
    for (const said of [plan.line, `Reader promise ${at}`, `Founder standing ${at}`]) assert.ok(writing.includes(said), `writing: ${said}`);
    const fix = calls.find((c) => c.label === "fix_post");
    assert.ok(fix, "check: a post that left its pillar is written again");
    assert.ok(/<problems>[\s\S]*<\/problems>/.exec(fix.prompt)![0].includes(plan.line), "check: and told what to teach");
    assert.equal(m.items.find((i) => i.id === item.id)!.body.text, on);
  }
  // An empty Library: the week says so instead of repeating itself.
  {
    const m = stocked(shelf().slice(0, 2));
    const run = m.enqueue("plan_week", {});
    await drain(m);
    assert.equal(posts(m).length, 3, "two ideas and the post about the business");
    assert.match((run.output as { note?: string }).note ?? "", /4 days have no idea/);
  }
}
main().then(() => console.log("plan-schedule.check: ok"), (error) => { console.error(error); process.exit(1); });
