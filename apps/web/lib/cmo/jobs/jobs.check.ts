/**
 * Kiểm hàng đợi việc CMO không cần Supabase: store trong bộ nhớ + LLM giả.
 * Chạy: `NODE_OPTIONS=--conditions=react-server tsx lib/cmo/jobs/jobs.check.ts` (trong check:contracts).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.OPENCMO_AGENT_FAKE = "1";

import { checkPost, X_LIMIT } from "./check-post";
import { classifyEdits } from "./classify-edits";
import { fakeRules, groundedRules } from "./distill-ratings";
import { eventLine, sheetDrafts } from "../voice";
import { EDIT_MODES } from "./edit-taxonomy";
import { DRAFT_REASONS } from "../../../components/cards/labels";
import { mondayOf } from "./summarize-memory";
import { goalBlock, knownNumbers, recall } from "./context";
import { founderClock } from "@/lib/time-zone";
import { goalLine, nextGoal } from "./review-week";
import { DAY_FILL_STAND_IN } from "../posting-plan";
import { pickDueItem } from "./draft-post";
import { fakePlan, toPlanItems } from "./plan-week";
import type { PostingPlan } from "../posting-plan";
import { drainCmoQueue } from "./runner";
import { factIssues } from "./check-post";
import { openingLine } from "./competitor-research";
import type { JobContext } from "./runner";
import { parseRedditSearch, type RedditThread } from "../social/reddit";
import { memoryStore } from "./memory-store";
import { isoDay, type Documents, type ItemRow, type MemoryEvent } from "./types";
import { NO_PILLARS } from "./pillar-sources";
import { REPURPOSE_SYSTEM } from "./repurpose-post";
import { formatOf } from "../writer/formats";
import { HOOK_ILLUSTRATIONS } from "../writer/hooks";

/** A memory store whose Library holds one conversation (wave 3 B3): the week plan writes posts only from it. */
function withLibrary(m: ReturnType<typeof memoryStore>): ReturnType<typeof memoryStore> {
  const url = "https://www.reddit.com/r/freelance/comments/lib1/late/";
  m.opps.push({ url, community: "freelance", title: "Clients pay late", author: "mo", snippet: "", posted_at: new Date().toISOString(), comments: 3, score: 80, score_parts: [], reply: "Try reminders." });
  m.library.set(url, { url, summary: "A designer with ten clients has three invoices over 60 days late.", theme: "Chasing late invoices", quotes: [{ kind: "pain", text: "I hate chasing" }] });
  return m;
}

async function main() {
  const docs: Documents = {
    product: { name: "Paylane", one_liner: "Invoicing that chases late payments.", pricing: "$12/month" },
    strategy: { icp: "Freelancers who invoice 3–15 clients a month" },
    brand: { avoid: ["revolutionary", "game-changer"] },
    post_plan: { topics: ["The 3-7-14 reminder rule", "Why invoices go unpaid"] },
  };

  // checkPost: độ dài, từ cấm, số bịa (số ≥ 10 hoặc % phải có trong document).
  const known = knownNumbers(docs);
  assert.deepEqual(checkPost("Reminders on day 3, 7 and 14.", { avoid: [], known }), [], "số nhỏ và số có trong document được phép");
  // X's own limit, not the 280 the owner dropped on 2026-11-28: `X_LIMIT` reads it from the platform profile now.
  assert.deepEqual(checkPost("x".repeat(281), { avoid: [], known }), [], "281 characters is a normal X post");
  assert.ok(checkPost("x".repeat(X_LIMIT + 1), { avoid: [], known })[0]?.includes(`${X_LIMIT + 1} characters`), "past X's limit it is too long");
  assert.ok(checkPost("A revolutionary way to invoice", { avoid: ["revolutionary"], known }).some((m) => m.includes("revolutionary")), "từ cấm");
  assert.ok(checkPost("We grew 340% last month", { avoid: [], known }).some((m) => m.includes("340%")), "phần trăm bịa");
  assert.ok(checkPost("Used by 5,000 freelancers", { avoid: [], known }).some((m) => m.includes("5,000")), "số lớn bịa");
  assert.deepEqual(checkPost("Plans start at $12/month.", { avoid: [], known }), [], "giá có trong document");
  assert.deepEqual(checkPost("Since 2024 we invoice.", { avoid: [], known }), [], "năm không tính là số bịa");

  // toPlanItems (daily core drafts, owner 2026-11-12): the code builds the week from the founder's posting plan; the
  // model only fills ideas. Slot i of a day targets every platform whose count is above i.
  const today = new Date(Date.UTC(2026, 9, 5));
  const plan = (text: Partial<PostingPlan["text"]>, video: Partial<PostingPlan["video"]> = {}): PostingPlan => ({
    text: { x: 0, threads: 0, linkedin: 0, facebook: 0, ...text },
    video: { tiktok: 0, instagram: 0, youtube: 0, ...video },
  });
  const post = (day_offset: number, idea: string, slot?: number) => ({ day_offset, department: "post" as const, platform: "X", idea, reason: "r", ...(slot === undefined ? {} : { slot }) });
  const both = toPlanItems({ items: [
    post(0, "Monday's idea", 0), post(0, "A second idea for a one-slot day", 0), post(1, "Slot five is not asked for", 5), post(9, "Clamped to the last day"),
  ] }, plan({ x: 1, threads: 1 }), { today, docs });
  assert.equal(both.length, 7, "one post a day for seven days");
  assert.ok(both.every((p) => p.department === "post" && p.platform === "X" && JSON.stringify(p.targets) === '["x","threads"]'), "each post goes to X and Threads");
  assert.deepEqual(both.map((p) => `${p.day.slice(8)} ${p.idea}`), [
    "05 Monday's idea", "06 Slot five is not asked for", "07 The 3-7-14 reminder rule", "08 Why invoices go unpaid", "09 The 3-7-14 reminder rule", "10 Why invoices go unpaid", "11 Clamped to the last day",
  ], "an idea for a slot not asked for takes its day's open slot; an empty slot is filled from the pillars");
  // Review of #239: with no Library, a week from the founder's brief or the first week marks its posts, so their
  // drafts later write them instead of refusing them for an empty Library.
  const briefed = toPlanItems({ items: [post(0, "Our launch")] }, plan({ x: 1 }), { today, docs, library: [], fromBrief: true, plannedFrom: "brief" });
  const briefPosts = briefed.filter((p) => p.department === "post");
  assert.ok(briefPosts.length > 0 && briefPosts.every((p) => p.planned_from === "brief" && !p.sources), "a brief's posts are marked");
  // Every planned post rests on something real: with a Library an idea that cites nothing takes a theme with its
  // sources; with no Library, no pillars and no brief, nothing is planned (X News posts dropped, owner 2026-12-22).
  {
    const library = [{ id: "t1", name: "Late payments", count: 1, entries: [{ opportunityId: "o1", platform: "reddit", community: "freelance", postedAt: null, summary: "Chasing a client for 60 days", quotes: [] }] }] as never;
    const items = { items: [post(1, "A plain idea", 0), { ...post(2, "Cites c1", 0), sources: ["c1"] }] };
    const week = toPlanItems(items, plan({ x: 1 }), { today, docs, library });
    assert.deepEqual(week.slice(1, 3).map((p) => [p.sources?.length ?? 0, p.idea.startsWith("What people say")]), [[1, true], [1, false]]);
    assert.ok(week.every((p) => p.sources?.length && !("news" in p)), "every post cites a conversation, none rides the news");
    const topics = toPlanItems({ items: [] }, plan({ x: 1 }), { today, docs, library: [] });
    assert.deepEqual(topics.slice(0, 2).map((p) => p.idea), ["The 3-7-14 reminder rule", "Why invoices go unpaid"], "no Library and no pillars: the Post plan's topics");
    const { post_plan: _none, ...bareDocs } = docs;
    assert.deepEqual(toPlanItems(items, plan({ x: 1 }), { today, docs: bareDocs, library: [] }), [], "no topics either: nothing to write from, no post");
  }
  // The week from the founder's pillars (2026-12-12): one idea per evidence line, pillar by pillar, and a
  // conversation post every third filled slot while the Library still has themes.
  {
    const pillarDocs: Documents = {
      ...docs,
      post_plan: {
        ...(docs.post_plan ?? {}),
        pillars: [
          { name: "Why invoices go unpaid", promise: "Know which reminder gets paid", standing: "", proof: "observed", evidence: ["The first reminder is the one people read", "The amount in the subject gets it opened"], formats: [] },
          { name: "Getting paid without chasing", promise: "Stop chasing", standing: "", proof: "reasoned", evidence: ["A due date nobody agreed to is not a due date"], formats: [] },
        ],
      },
    };
    const themes = [{ id: "t1", name: "Late payments", count: 1, entries: [{ opportunityId: "o1", platform: "reddit", community: "freelance", postedAt: null, summary: "Chasing a client for 60 days", quotes: [] }] }] as never;
    const week = toPlanItems({ items: [] }, plan({ x: 1 }), { today, docs: pillarDocs, library: [] }).filter((p) => p.department === "post");
    assert.equal(week.length, 7);
    assert.deepEqual(week.slice(0, 3).map((p) => p.idea), [
      "Why invoices go unpaid: The first reminder is the one people read",
      "Getting paid without chasing: A due date nobody agreed to is not a due date",
      "Why invoices go unpaid: The amount in the subject gets it opened",
    ], "the ideas rotate through the pillars, one evidence line each");
    assert.match(week[0]!.reason, /From your pillar "Why invoices go unpaid"/);
    // With a Library as well, every third filled slot is a conversation post and the rest stay on the pillars.
    const mixed = toPlanItems({ items: [] }, plan({ x: 1 }), { today, docs: pillarDocs, library: themes }).filter((p) => p.department === "post");
    assert.deepEqual(mixed.map((p) => p.idea.startsWith("What people say")), [false, false, true, false, false, true, false],
      "pillar, pillar, conversation, round the week");
    assert.ok(mixed.filter((p) => p.sources?.length).every((p) => p.idea.startsWith("What people say")), "only the conversation posts cite conversations");
  }

  const two = toPlanItems({ items: [] }, plan({ x: 2, threads: 1 }), { today, docs });
  assert.equal(two.length, 14);
  assert.deepEqual(two.slice(0, 2).map((p) => [p.platform, p.targets]), [["X", ["x", "threads"]], ["X", ["x"]]]);
  assert.deepEqual(two.slice(0, 4).map((p) => p.slot), [0, 1, 0, 1], "each post keeps its slot's index in the day, the retarget's order");
  assert.deepEqual(toPlanItems({ items: [post(0, "Anything")] }, plan({ threads: 1 }), { today, docs }).map((p) => [p.platform, p.targets]).slice(0, 1), [["Threads", ["threads"]]], "the label is the first target's");
  assert.deepEqual(toPlanItems({ items: [post(0, "Anything", 0)] }, plan({}), { today, docs }), [], "a plan with every count at 0 writes no post");

  // Owner, 2026-11-24: about four posts in five share, one in five is a call to action. Every post carries its angle;
  // the model's cta marks past one in five (rounded up) become share, in slot order.
  {
    const week = toPlanItems({ items: [] }, plan({ x: 1 }), { today, docs });
    assert.ok(week.every((p) => p.angle === "share"), "a filled slot shares");
    const asked = toPlanItems({ items: [0, 1, 2, 3, 4].map((d) => ({ ...post(d, `Idea ${d}`, 0), angle: "cta" as const })) }, plan({ x: 1 }), { today, docs });
    assert.deepEqual(asked.map((p) => p.angle), ["cta", "cta", "share", "share", "share", "share", "share"], "at most two of seven are cta");
    const fake = toPlanItems(fakePlan(docs, plan({ x: 1 })), plan({ x: 1 }), { today, docs });
    assert.ok(fake.filter((p) => p.angle === "cta").length <= 2 && fake.filter((p) => p.angle === "share").length >= 5);
  }

  // Wave 4b: video is not planned; an item the model still writes for it is dropped.
  assert.deepEqual(toPlanItems({ items: [{ day_offset: 2, department: "video", platform: "TikTok", idea: "Demo", reason: "r" } as never] }, plan({}), { today, docs }), [], "no video item");

  // C3: at most two posts a week get an image; never another kind of item.
  const pictured = toPlanItems({ items: [
    { ...post(0, "Launch", 0), image: true }, { ...post(1, "Screen", 0), image: true }, { ...post(2, "Third", 0), image: true },
  ] }, plan({ x: 1 }), { today, docs });
  assert.deepEqual(pictured.filter((p) => p.image).map((p) => p.idea), ["Launch", "Screen"]);
  assert.equal(pictured.every((p) => p.department === "post"), true, "the week plans posts only (2026-12-18)");

  // The fake week plan follows the founder's plan end to end, and the calendar keeps each post's targets.
  {
    const followed = withLibrary(memoryStore(docs));
    followed.posting.plan = plan({ x: 1, threads: 1 }, { tiktok: 2 });
    const run = followed.enqueue("plan_week");
    await drainCmoQueue(followed.store);
    assert.equal(run.status, "done", `the plan is done (${run.error})`);
    const posts = followed.items.filter((i) => i.department === "post");
    assert.equal(posts.length, 7, "seven post items");
    assert.ok(posts.every((i) => JSON.stringify(i.body.targets) === '["x","threads"]'), "each with body.targets = [x, threads]");
    assert.ok(posts.every((i) => i.body.slot === 0), "and body.slot = 0, as cmo_plan_week writes it");
    // Wave 3 B4: a post draft reads the founder's writing samples and intro line from the Brand.
  {
    const asks: string[] = [];
    const branded = withLibrary(memoryStore({ ...docs, brand: { voice: "Plain.", voice_samples: ["I send three reminders, then I call."], intro_line: "I make Paylane.", avoid: [], look: {} } }));
    branded.enqueue("post_draft", { idea: "How I chase invoices" });
    await drainCmoQueue(branded.store, { think: async (call) => (asks.push(call.prompt), call.fake!()) });
    assert.ok(asks.some((p) => p.includes("<founder_writing>") && p.includes("then I call") && p.includes("<intro_line>I make Paylane.")), "the post prompt carries the founder's writing");
  }
  // With no Library, no pillars and no topics the week has no posts, and the run says what to set up.
    const empty = memoryStore({ ...docs, post_plan: {} });
    const bare = empty.enqueue("plan_week", { source: "schedule" });
    await drainCmoQueue(empty.store);
    assert.equal(bare.status, "done", `an empty Library is not an error (${bare.error})`);
    assert.equal(empty.items.filter((i) => i.department === "post").length, 0, "nothing to write from: no post");
    assert.ok(bare.steps.some((s) => s.tool === "library"), "the plan says why in one line");
    assert.equal((bare.output as { note?: string }).note, NO_PILLARS);
    // Onboarding: the first week plans posts even with an empty Library (a new founder sees first drafts).
    const first = memoryStore(docs);
    const onboarding = first.enqueue("plan_week", { source: "onboarding" });
    await drainCmoQueue(first.store, { runId: onboarding.id });
    assert.equal(onboarding.status, "done", `the onboarding plan is done (${onboarding.error})`);
    assert.ok(first.items.some((i) => i.department === "post"), "the first week has posts without the Library");
    const firstDraft = first.enqueue("post_draft", { source: "onboarding" });
    await drainCmoQueue(first.store, { runId: firstDraft.id });
    assert.ok(first.items.some((i) => i.status === "in_review"), "and its first draft is written");
    const briefed = memoryStore(docs);
    briefed.enqueue("plan_week", { brief: "a week about our launch" });
    await drainCmoQueue(briefed.store);
    assert.ok(briefed.items.some((i) => i.department === "post"), "a brief from the chat still plans posts");
    assert.equal(followed.items.filter((i) => i.department === "video").length, 0, "no video item, even with videos in an old posting plan");
    assert.ok(!followed.items.some((i) => i.platform === "Slideshow"), "no slideshow");
    const silent = memoryStore(docs);
    silent.posting.plan = plan({});
    silent.enqueue("plan_week");
    await drainCmoQueue(silent.store);
    assert.equal(silent.items.filter((i) => i.department === "post").length, 0, "every count at 0: no post, and no error");
  }

  // cmo-review B3.3: each job kind runs under the registry's max_steps (every job in this file runs under them).
  const { maxSteps } = await import("../step-limits");
  assert.equal(maxSteps("post_draft"), 12);
  assert.equal(maxSteps("reddit_scan"), 4);
  assert.equal(maxSteps("build_video"), 40, "Studio kinds come from the same registry");
  assert.equal(maxSteps("not_a_kind"), null);

  // cmo-review B3.5: stage fit in code. With no proof in the documents, an item that needs customers is dropped.
  const { fitStage } = await import("./plan-week");
  const proofless = { product: { name: "Cutline", one_liner: "Cut video by words" } } as Documents;
  const staged = [
    { department: "post" as const, platform: "X", day: "2026-10-05", idea: "Share a testimonial from an early user", reason: "Proof" },
    { department: "post" as const, platform: "X", day: "2026-10-06", idea: "How cutting by words works", reason: "Pillar" },
  ];
  assert.deepEqual(fitStage(staged, proofless).map((i) => i.idea), ["How cutting by words works"]);
  assert.equal(fitStage(staged, { ...proofless, strategy: { proof: "Testimonials: “Saved me hours” (Ana, freelancer)" } } as Documents).length, 2, "with proof in the documents it stays");

  // pickDueItem: mục X planned cũ nhất có ngày ≤ hôm nay.
  const mk = (day: string, status: ItemRow["status"], department: ItemRow["department"] = "post") =>
    ({ id: day + status + department, day, status, department }) as ItemRow;
  assert.equal(pickDueItem([mk("2026-10-07", "planned"), mk("2026-10-04", "planned"), mk("2026-10-03", "planned", "sales")], "2026-10-05")?.day, "2026-10-04");
  assert.equal(pickDueItem([mk("2026-10-07", "planned")], "2026-10-05"), null, "chưa tới hạn");
  const named = [mk("2026-10-03", "planned"), mk("2026-10-04", "planned")];
  assert.equal(pickDueItem(named, "2026-10-05", named[1]!.id)?.day, "2026-10-04", "the item the schedule named wins");
  assert.equal(pickDueItem(named, "2026-10-05", "gone"), null, "a named item no longer planned is not swapped for another");

  // W1 then W2 drain the queue with the fake model.
  const mem = withLibrary(memoryStore(docs));
  const w1 = mem.enqueue("plan_week");
  const w2 = mem.enqueue("post_draft");
  assert.equal(await drainCmoQueue(mem.store), 2, "two runs");
  assert.equal(w1.status, "done", `W1 is done (${w1.error})`);
  assert.ok(w1.steps.every((s) => s.status === "done"), "every W1 step is done");
  assert.deepEqual(w1.steps.map((s) => s.tool), ["read_doc", "get_results", "plan_items", "write_calendar"]);
  assert.ok(mem.items.filter((i) => i.status === "planned").length >= 5, "the calendar has at least five items");

  assert.equal(w2.status, "done", `W2 is done (${w2.error})`);
  // One post, then its first lines (owner, 2026-12-22): a format is picked before, and no model reviews the draft.
  assert.deepEqual(w2.steps.map((s) => s.tool), ["next_due_item", "read_doc", "pick_format", "draft_post", "write_hooks", "create_card"]);
  const card = mem.items.find((i) => i.status === "in_review");
  assert.ok(card, "a card waits for review");
  assert.ok(typeof card!.body.text === "string" && (card!.body.text as string).length <= 280, "the post is at most 280 characters");
  assert.equal(card!.day, isoDay(), "it takes the item due today");
  // Owner, 2026-11-24: a draft from sources keeps them for the card's links, and no stranger's name, title or address
  // reaches the post.
  assert.equal((card!.body.sources as { opportunityId: string }[] | undefined)?.length, 1, "the draft keeps its source");
  for (const leak of ["mo", "Clients pay late", "reddit.com"]) assert.ok(!new RegExp(`\\b${leak.replace(".", "\\.")}\\b`, "i").test(card!.body.text as string), `no "${leak}" in the post`);

  // Posts with a calendar item of their own.
  {
    const now = new Date().toISOString();
    const calendarItem = (id: string, body: Record<string, unknown>, idea = "How we chase invoices") =>
      ({ id, run_id: null, department: "post", platform: "X", day: isoDay(), idea, reason: "", status: "planned", priority: "medium", body,
        final_text: null, external_url: null, decided_at: null, published_at: null, created_at: now }) as ItemRow;
    const draftOne = async (m: ReturnType<typeof memoryStore>, id: string, asks: string[] = []) => {
      const run = m.enqueue("post_draft", { source: "schedule", item_id: id });
      await drainCmoQueue(m.store, { think: async (call) => (asks.push(call.prompt), call.fake!()) });
      return run;
    };

    // An item the old planner sent to the news (`required`), still on the calendar: written from the Post plan's topics
    // now. With no topics, pillars or Library there is nothing to write from: the credit comes back, today's post waits,
    // and one already late is skipped so it does not take tomorrow's draft.
    const topical = memoryStore(docs);
    topical.items.push(calendarItem("today", { slot: 0, targets: ["x"], news: "required" }));
    assert.equal((await draftOne(topical, "today")).status, "done");
    assert.equal(topical.items[0]!.status, "in_review", "the topics are ground enough");
    const old = memoryStore({ ...docs, post_plan: {} });
    old.items.push(calendarItem("today", { slot: 0, targets: ["x"], news: "required" }), { ...calendarItem("late", { slot: 0, targets: ["x"], news: "required" }), day: isoDay(-1) });
    for (const id of ["today", "late"]) {
      const run = await draftOne(old, id);
      assert.equal(run.status, "done", `nothing to write is not an error (${run.error})`);
      assert.deepEqual(run.output, { refund: true, reason: NO_PILLARS });
    }
    assert.deepEqual(old.items.map((i) => i.status), ["planned", "skipped"]);
    assert.equal(old.items[1]!.body.skip_reason, "no_source");

    // Content pillars (design 2026-12-09): with no Library conversation, the post is written from the
    // founder's own pillar instead of being refunded. This is the week that used to produce nothing at all.
    {
      const evidence = ["The first reminder is the one people read", "A reminder with the amount in the subject gets opened"];
      const pillarDocs: Documents = {
        ...docs,
        post_plan: {
          ...(docs.post_plan ?? {}),
          pillars: [
            {
              name: "Why invoices go unpaid",
              promise: "Know which reminder actually gets paid",
              standing: "We chase invoices for freelancers every day",
              proof: "observed",
              evidence,
              formats: ["list"],
            },
          ],
        },
      };
      const withPillar = memoryStore(pillarDocs);
      withPillar.items.push(calendarItem("pillar-1", { slot: 0, targets: ["x"] }, "Why invoices go unpaid"));
      const asks: string[] = [];
      const rp = await draftOne(withPillar, "pillar-1", asks);
      assert.equal(rp.status, "done", `the pillar post is written (${rp.error})`);
      assert.equal((rp.output as { refund?: boolean }).refund, undefined, "a pillar is ground enough: no refund");
      const made = withPillar.items.find((i) => i.id === "pillar-1")!;
      assert.equal(made.status, "in_review", "the founder gets a card");
      assert.deepEqual((made.body.pillar as { id: string; evidence: string[] }).evidence, evidence,
        "the card keeps the evidence it used, so the next post takes other lines");
      assert.ok(asks.some((a) => a.includes("<pillar proof=\"observed\"") && a.includes("The first reminder is the one people read")),
        "the writer reads the pillar and its evidence");
      assert.ok(rp.steps.some((st) => st.tool === "pillar"), "the run says which pillar it took");

      // A Library no longer takes a newsless post away from the pillars (owner, 2026-12-13). On production every such
      // post was written from the one theme a six-day-old scan had left, under a first line taken from the pillar the
      // item was planned from — a hook and a body about different things. The order for a founder with pillars is
      // pillar -> Library.
      {
        const both = withLibrary(memoryStore(pillarDocs));
        both.items.push(calendarItem("pillar-lib", { slot: 0, targets: ["x"] }, "Why invoices go unpaid"));
        const rb = await draftOne(both, "pillar-lib");
        assert.equal(rb.status, "done", `the post is written (${rb.error})`);
        assert.ok(rb.steps.some((st) => st.tool === "pillar"), "the pillar is the ground, not the closest Library theme");
        const card = both.items.find((i) => i.id === "pillar-lib")!;
        assert.ok(!((card.body.sources as unknown[] | undefined)?.length), "no conversation is cited");
        assert.ok(card.body.pillar, "the card records the pillar it used");
      }

      // The post about the business is written from the Product document, not from the pillar that shares most words
      // with it, and it may end with the invitation (review, 2026-12-22).
      {
        const shop = memoryStore({ ...pillarDocs, product: { ...pillarDocs.product, features: ["Reminder schedules for every client"], pricing: "$12 a month" } } as Documents);
        const item = calendarItem("about-us", { slot: 0, targets: ["x"] }, "How reminder schedules work for every client");
        shop.items.push({ ...item, body: { ...item.body, angle: "cta" } });
        const prompts: string[] = [];
        const ru = await draftOne(shop, "about-us", prompts);
        assert.equal(ru.status, "done", `the business post is written (${ru.error})`);
        assert.equal((ru.output as { refund?: boolean }).refund, undefined);
        assert.ok(!ru.steps.some((st) => st.tool === "pillar"), "no pillar for the business post");
        assert.ok(prompts.some((p) => p.includes("End with one plain line inviting them to try the product.")), "it invites");
        assert.ok(!prompts.some((p) => p.includes("This post is not about the product")));
      }

      // An idea that names the product turns the gate off: it is an instruction, and refusing every version would
      // cost the founder the post (2026-12-13).
      {
        const asked = memoryStore(pillarDocs);
        asked.items.push(calendarItem("pillar-asked", { slot: 0, targets: ["x"] }, "What Paylane does in one sentence"));
        const run = asked.enqueue("post_draft", { source: "schedule", item_id: "pillar-asked" });
        await drainCmoQueue(asked.store, { think: async (call) => call.fake!() });
        assert.equal(run.status, "done", `the post is written (${run.error})`);
        assert.equal(asked.items.find((i) => i.id === "pillar-asked")!.status, "in_review");
      }

      // The product gate (2026-12-12): a pillar that is not the product pillar may not name the product. A draft of
      // that day said "I make Ferreto because…" although the prompt forbade it, so the check drops the version.
      assert.ok(!(made.body.text as string).includes("Paylane"), "the pillar post does not name the product");
      {
        const named = memoryStore(pillarDocs);
        named.items.push(calendarItem("pillar-named", { slot: 0, targets: ["x"] }, "Why invoices go unpaid"));
        const run = named.enqueue("post_draft", { source: "schedule", item_id: "pillar-named" });
        await drainCmoQueue(named.store, {
          think: async (call) =>
            (call.label === "draft_post"
              ? { text: "Reminders work.\n\nI make Paylane because chasing invoices ate my week.", rationale: "r" }
              : call.fake!()) as never,
        });
        assert.equal(run.status, "failed", `the draft named the product, so it never reached the founder (${run.status})`);
        assert.match(run.error ?? "", /did not pass our checks/, "the founder gets the plain sentence, not the check's detail");
        assert.equal(named.items.find((i) => i.id === "pillar-named")!.status, "planned", "the post waits instead of shipping a pitch");
      }

      // No pillars either: still refunded, and the line names the one thing the founder can fix.
      const bare = memoryStore({ ...docs, post_plan: {} });
      bare.items.push(calendarItem("pillar-none", { slot: 1, targets: ["x"] }, "Why invoices go unpaid"));
      const rn = await draftOne(bare, "pillar-none");
      assert.equal((rn.output as { refund?: boolean }).refund, true, "nothing to rest on at all");
      assert.equal((rn.output as { reason?: string }).reason, NO_PILLARS);
    }

    // Repurpose reads the hook library too (2026-12-12), and the copy guard is its one hard hook check: a rewrite
    // whose first line is one real person's line reworded is refused instead of being saved on the post.
    {
      assert.match(REPURPOSE_SYSTEM, /<hook_library>/, "the rewrite writer reads the hook library");
      const rewrite = async (text: string) => {
        const m = memoryStore(docs);
        m.items.push({ ...calendarItem("core", { text }, "Why invoices go unpaid"), status: "in_review" } as ItemRow);
        const run = m.enqueue("repurpose_post", { item_id: "core", platform: "linkedin" });
        await drainCmoQueue(m.store, { think: async (call) => call.fake!() });
        return { run, variants: m.variants };
      };
      const fine = await rewrite("Reminders on day 3, 7 and 14 get invoices paid.\n\nThat is the whole system.");
      assert.equal(fine.run.status, "done", `an ordinary post is rewritten (${fine.run.error})`);
      assert.equal(fine.variants.length, 1, "the rewrite is kept as the platform's own version");
      const borrowed = await rewrite(`${HOOK_ILLUSTRATIONS[0]}\n\nThat is the whole system.`);
      assert.equal(borrowed.run.status, "failed", "a borrowed first line does not reach the post");
      assert.equal(borrowed.variants.length, 0);
    }

    // The morning fill's item: its idea is planned from the content plan inside the same run.
    const fill = withLibrary(memoryStore({ ...docs, post_plan: { ...(docs.post_plan ?? {}), content_plan: "Each day: one post on chasing invoices." } }));
    fill.items.push(calendarItem("fill", { slot: 2, targets: ["x"], planned_from: "day_fill" }, "Today's post, from your content plan"));
    const fillAsks: string[] = [];
    const r6 = await draftOne(fill, "fill", fillAsks);
    assert.equal(r6.status, "done", `the filled slot is written (${r6.error})`);
    assert.deepEqual(r6.steps.slice(0, 4).map((s) => s.tool), ["next_due_item", "read_doc", "plan_idea", "pick_format"]);
    assert.ok(fillAsks.some((p) => p.includes("<content_plan") && p.includes("one post on chasing invoices")), "the plan reads the content plan");
    assert.ok(fillAsks.some((p) => p.includes("<calendar_item") && p.includes(">What we learned this week about finding customers</calendar_item>")), "the writer gets the planned idea, not the stand-in");
    assert.equal(fill.items.find((i) => i.id === "fill")!.status, "in_review");
    assert.equal(fill.items.find((i) => i.id === "fill")!.idea, "What we learned this week about finding customers", "the card keeps the planned idea");

    // A fill with no source, no pillar and no topic: nothing to write, and skipped so it does not linger.
    const quietFill = memoryStore({ ...docs, post_plan: { content_plan: "Only lessons from our own work." } });
    quietFill.items.push(calendarItem("quiet-fill", { slot: 2, targets: ["x"], planned_from: "day_fill" }, "Today's post, from your content plan"));
    const r7 = quietFill.enqueue("post_draft", { source: "schedule", item_id: "quiet-fill" });
    await drainCmoQueue(quietFill.store, { think: async (call) => (call.label === "plan_idea" ? { idea: "A note on pricing", sources: [] } : call.fake!()) as never });
    assert.equal((r7.output as { refund?: boolean }).refund, true);
    assert.equal(quietFill.items.find((i) => i.id === "quiet-fill")!.status, "skipped");
    assert.equal(quietFill.items.find((i) => i.id === "quiet-fill")!.body.skip_reason, "no_source");

    // The fill sees the last two weeks of ideas, not only today's, so it does not plan yesterday's topic again.
    const rotate = withLibrary(memoryStore(docs));
    rotate.items.push({ ...calendarItem("yesterday", { slot: 0, targets: ["x"] }, "How to find your first 100 users"), day: isoDay(-1), status: "in_review" });
    rotate.items.push({ ...calendarItem("old", { slot: 0, targets: ["x"] }, "A post from a month ago"), day: isoDay(-30), status: "published" });
    rotate.items.push(calendarItem("rotate", { slot: 2, targets: ["x"], planned_from: "day_fill" }, DAY_FILL_STAND_IN));
    const rotateAsks: string[] = [];
    await draftOne(rotate, "rotate", rotateAsks);
    const planAsk = rotateAsks.find((p) => p.includes("<recent_ideas>"));
    assert.ok(planAsk?.includes(`${isoDay(-1)}: How to find your first 100 users`), "yesterday's topic is shown to the planner");
    assert.ok(!planAsk?.includes("A post from a month ago"), "older than two weeks is left out");
    assert.ok(!planAsk?.includes(DAY_FILL_STAND_IN), "the stand-in is not a topic");
  }
  // Owner, 2026-11-24: the chat writes a post from a Sales conversation by its id. The founder's own becomes the
  // draft's source; an id that is not theirs writes the brief with none.
  {
    const own = withLibrary(memoryStore(docs));
    const url = own.opps[0]!.url;
    const picked = own.enqueue("post_draft", { idea: "How to stop chasing late invoices", brief: "How to stop chasing late invoices", opportunity_id: url });
    const stranger = own.enqueue("post_draft", { idea: "Late invoices, again", brief: "Late invoices, again", opportunity_id: "https://www.reddit.com/r/other/comments/zzz/" });
    assert.equal(await drainCmoQueue(own.store), 2);
    const [first, second] = own.items.filter((i) => i.status === "in_review");
    assert.equal(picked.status, "done", `from a conversation (${picked.error})`);
    assert.deepEqual((first!.body.sources as { opportunityId: string }[]).map((x) => x.opportunityId), [url], "the conversation is the source");
    assert.equal(stranger.status, "done", `another id (${stranger.error})`);
    assert.equal(second!.body.sources, undefined, "an id that is not the founder's adds no source");
  }
  // One draft, five first lines (owner, 2026-12-22). The body never changes, each version names its opening, the hook
  // writer runs as its own agent, and a format just used rests.
  {
    const five = withLibrary(memoryStore(docs));
    const body = "Send the first reminder on day three.\n\nPeople forget. They are rarely refusing.";
    const lines = ["Your invoice is not being ignored.", "Late is mostly a memory problem.", "It is fine to ask twice.", "You have waited too long if you know their dog's name.", "Chasing money looks like nagging and is mostly reminding."];
    const calls: { label: string; agent: string; prompt: string; system: string; timeoutMs?: number }[] = [];
    const answer = (hooks: { line: string; formula: number }[] | Error) => async (call: { label: string; agent: string; prompt: string; system: string; timeoutMs?: number }) => {
      calls.push(call);
      if (call.label === "pick_format") return { spark: "Ask for late money on day three, because people forget", format: "habit_fix" } as never;
      if (call.label === "write_hooks") {
        if (hooks instanceof Error) throw hooks;
        return { hooks } as never;
      }
      return { text: `The first line.\n\n${body}`, rationale: "r" } as never;
    };
    five.enqueue("post_draft", { idea: "Late invoices", platform: "x" });
    await drainCmoQueue(five.store, { think: answer(lines.map((line, i) => ({ line, formula: i + 1 }))) });
    const made = five.items.find((i) => i.status === "in_review")!;
    const texts = [made.body.text as string, ...(made.body.alternates as string[])];
    assert.equal(texts.length, 5, "five versions of one post");
    assert.ok(texts.every((t) => t.endsWith(`\n\n${body}`)), "the rest of the post is the same, word for word");
    assert.equal(texts[0], `The first line.\n\n${body}`, "the post as written is the one picked at first");
    assert.ok(texts.slice(1).every((t) => lines.includes(t.split("\n")[0]!)), "then four of the new lines");
    // A brief asks for its own point, and both the format picker and the writer are told so.
    for (const call of calls.slice(0, 2)) assert.match(call.prompt, /answer that in the post itself/);
    assert.equal(made.body.format, "habit_fix");
    assert.equal((made.body.hooks as string[]).length, 5);
    assert.deepEqual(calls.map((c) => [c.label, c.agent]), [["pick_format", "checker"], ["draft_post", "x_writer"], ["write_hooks", "hook_writer"]], "three calls and no review");
    assert.match(calls[1]!.prompt, /<format id="habit_fix"/);
    assert.match(calls[1]!.prompt, /Ask for late money on day three/);
    assert.match(calls[1]!.prompt, /^<platform>\nplatform: short/, "X is written as the short post");
    assert.ok(!calls[2]!.prompt.includes("<documents>"), "the hook writer reads the post, not the founder's documents");
    // The route has 300 s for the whole run and the SDK tries a timed-out call twice, so the last step stays short.
    assert.ok((calls[2]!.timeoutMs ?? Infinity) * 2 <= 120_000, "the hook writer cannot use up the run's time");
    // The next post: that format rests, and its first lines are shown so the new ones open another way.
    calls.length = 0;
    five.enqueue("post_draft", { idea: "Late invoices, part two", platform: "threads" });
    await drainCmoQueue(five.store, { think: answer(new Error("Opus is down")) });
    assert.ok(!calls[0]!.prompt.includes("habit_fix:"), "a format just used is not offered");
    const offeredThen = made.body.hooks as string[];
    assert.ok(!calls[2]!.prompt.includes(`. ${offeredThen[1]}: `), "an opening just shown rests, though the post as written comes first");
    assert.match(calls[2]!.prompt, new RegExp(texts[0]!.split("\n")[0]!.slice(0, 20)));
    const second = five.items.filter((i) => i.status === "in_review").at(-1)!;
    assert.deepEqual([second.body.text, second.body.alternates], [`The first line.\n\n${body}`, []], "with the hook writer down the post goes out as written");
    assert.notEqual(second.body.format, "habit_fix", "a format that was not offered is not taken");
  }
  // A run named for an item that is no longer planned drafts nothing and gives the credit back.
  const gone = mem.enqueue("post_draft", { item_id: card!.id });
  const drafted = mem.items.filter((i) => i.status === "in_review").length;
  assert.equal(await drainCmoQueue(mem.store), 1);
  assert.deepEqual(gone.output, { refund: true, reason: "That post is no longer planned." }, "the named item was drafted already");
  assert.equal(mem.items.filter((i) => i.status === "in_review").length, drafted, "no other post drafted in its place");
  assert.deepEqual(card!.body.alternates, [], "the stand-in writes no other first line");
  assert.ok(formatOf(card!.body.format), "the draft records its format");
  const gen = card!.body.gen as { model: string; prompt_version: string };
  assert.equal(gen.model, "fake", "the draft records which model wrote it");
  assert.match(gen.prompt_version, /^[0-9a-f]{12}$/, "and which prompt");

  // Review follow-up Q10: a store error after the job's writes is not a job failure. The run is not failed and
  // refunded; it keeps its lease for a retry, and the drain goes on with the next run.
  const memStore = memoryStore(docs);
  const stuck = memStore.enqueue("plan_week");
  const after = memStore.enqueue("plan_week", { brief: "another week" });
  const completes: boolean[] = [];
  const flaky = {
    ...memStore.store,
    complete: async (r: Parameters<typeof memStore.store.complete>[0], ok: boolean, output: Parameters<typeof memStore.store.complete>[2], error: string | null) => {
      completes.push(ok);
      if (ok && r.id === stuck.id) throw new Error("connection reset");
      return memStore.store.complete(r, ok, output, error);
    },
  };
  assert.equal(await drainCmoQueue(flaky), 2, "the next run still ran");
  assert.ok(!completes.includes(false), "nothing was failed and refunded");
  assert.notEqual(stuck.status, "failed", "the finished job is left for the lease to retry");
  assert.equal(after.status, "done");

  // Lượt mất lease giữa chừng: dừng im lặng, không ghi kết quả.
  const mem2 = memoryStore(docs);
  const lost = mem2.enqueue("plan_week");
  const realStep = mem2.store.step;
  mem2.store.step = async (run, steps) => (steps.length > 1 ? false : realStep(run, steps));
  await drainCmoQueue(mem2.store);
  assert.equal(lost.status, "running", "mất lease thì không tự đánh dấu xong/hỏng");

  // A channel that writes its own posts is planned on its own (2026-12-19): its own item, its own idea, its own draft.
  {
    const own = withLibrary(memoryStore(docs));
    own.posting.plan = plan({ x: 1, threads: 1 });
    own.posting.ownPosts = ["threads"];
    const week = own.enqueue("plan_week", { source: "schedule", loop: "weekly-plan" });
    await drainCmoQueue(own.store);
    assert.equal(week.status, "done", `the week with an own-posts channel is planned (${week.error})`);
    const posts = own.items.filter((i) => i.department === "post");
    assert.equal(posts.length, 14, "two slots a day for seven days");
    const byDay = posts.filter((i) => i.day === posts[0]!.day);
    assert.deepEqual(
      byDay.map((i) => JSON.stringify(i.body.targets)).sort(),
      ['["threads"]', '["x"]'],
      "the day has one X slot and one Threads slot, not one post for both",
    );
    assert.equal(byDay.length, 2, "two items that day, not one shared by both channels");
    assert.ok(byDay.every((i) => (i.body.targets as string[]).length === 1), "and neither carries the other's channel");
  }

  // The Sales scan (W4) and its reply drafts were deleted on 2026-12-18 (owner): cold outreach finds people
  // now, and Reddit is read for its rules and its best posts instead (`reddit-scan.check.ts`).

  // CMO chat không bao giờ có tool đăng/trả lời: mọi thứ ra ngoài đi qua Approvals.
  const { CMO_TOOL_SPECS } = await import("../../agent/cmo-tools");
  const names = CMO_TOOL_SPECS.map((t) => t.name);
  assert.deepEqual(names.slice(0, 5), ["read_doc", "list_calendar", "list_approvals", "create_task", "remember"]);
  assert.ok(names.includes("search_reddit") && names.includes("find_outliers"), "có tool research");
  // Tool research chỉ ĐỌC (vd. subreddit_posts đọc bài); còn lại không tên nào là đăng/gửi.
  const { RESEARCH_TOOLS } = await import("../../agent/cmo-research");
  assert.ok(!names.some((n) => !RESEARCH_TOOLS.has(n) && /post|publish|reply|schedule|send|like|follow/.test(n)), "không có tool đăng");

  // marketingskills/: read only by CMO chat, with the preamble, and a short index.
  const { CMO_SKILLS } = await import("../skills/index.gen");
  const { skillIndex, skillText, MARKETING_PREAMBLE } = await import("../skills");
  const all = Object.values(CMO_SKILLS) as { name: string; kind: string; agents: readonly string[] }[];
  const lib = all.filter((s) => s.kind === "marketing");
  assert.equal(lib.length, 38, "38 skill thư viện");
  assert.ok(lib.every((s) => s.agents.length === 1 && s.agents[0] === "cmo"), "thư viện chỉ cho CMO chat, không lọt vào job");
  assert.ok(skillText("launch").includes(MARKETING_PREAMBLE) && !skillText("post").includes(MARKETING_PREAMBLE));
  const index = skillIndex("cmo");
  assert.ok(index.length < 12_000, `chỉ mục CMO ${index.length} ký tự`);
  assert.ok(index.indexOf("- post:") < index.indexOf("- social:"), "playbook đứng trước thư viện");
  assert.equal(skillIndex("x_writer").includes("<library>"), false);
  const readSkill = CMO_TOOL_SPECS.find((t) => t.name === "read_skill")!;
  const allowed = (readSkill.schema as { properties: { name: { enum: string[] } } }).properties.name.enum;
  for (const name of ["launch", "pricing", "seo-audit", "marketing-plan", "post"]) assert.ok(allowed.includes(name), `read_skill đọc được ${name}`);
  assert.ok(names.includes("read_site"), "CMO đọc được website để nhận xét SEO");

  // W7: handle lấy từ Competitor Analysis + input, khử trùng, tối đa 4.
  const { watchedHandles, groundInsight } = await import("./competitor-research");
  assert.deepEqual(
    watchedHandles({ competitors: { competitors: [{ x_handle: "@FreshBooks" }, { x_handle: "https://x.com/wave/status/1" }, { x_handle: "not a handle!" }] } }, { handles: ["freshbooks", "zoho"] }),
    ["freshbooks", "zoho", "wave"],
  );
  // Tự kiểm: hook/ý tưởng trỏ URL không có trong bài đã đọc bị bỏ.
  const readPost = { platform: "x" as const, url: "https://x.com/a/status/1", author: "@a", text: "Stop chasing invoices.\nDo this.", postedAt: null, views: 0, likes: 50, replies: 0, reposts: 0, lift: 5, label: "huge" as const };
  const grounded = groundInsight(
    { hooks: [{ pattern: "Stop X", url: readPost.url, why: "pain" }, { pattern: "Made up", url: "https://x.com/z/status/9", why: "?" }], formats: ["list"], ideas: [{ idea: "i", inspired_by: "https://x.com/z/status/9" }] },
    [readPost],
  );
  assert.equal(grounded.hooks.length, 1);
  assert.equal(grounded.hooks[0]!.example, "Stop chasing invoices.");
  assert.equal(grounded.ideas.length, 0, "ý tưởng không có nguồn thật bị bỏ");

  // W7 chạy đủ (ScrapeCreators + model giả): insight có hook kèm URL; không handle → lỗi nói rõ cách sửa.
  const mem7 = memoryStore({ ...docs, competitors: { competitors: [{ name: "FreshBooks", website: "", difference: "", x_handle: "freshbooks" }] } });
  const w7 = mem7.enqueue("competitor_research");
  await drainCmoQueue(mem7.store);
  assert.equal(w7.status, "done", `W7 xong (${w7.error})`);
  assert.deepEqual(w7.steps.map((s) => s.tool), ["read_doc", "find_outliers", "find_hn", "extract_patterns", "save_insight"]);
  assert.ok(mem7.insights[0]!.hooks.every((h) => h.url.startsWith("https://x.com/freshbooks/status/")));
  const mem7b = memoryStore(docs);
  const w7b = mem7b.enqueue("competitor_research");
  await drainCmoQueue(mem7b.store);
  assert.equal(w7b.status, "failed");
  assert.match(String(w7b.error), /X handles/);

  // cmo-review B2.5: Hacker News stories about a competitor count as research, measured against the search's median;
  // a competitor with no X handle is researched on HN alone.
  const { competitorNames, hnPost } = await import("./competitor-research");
  assert.deepEqual(competitorNames({ competitors: { competitors: [{ name: "FreshBooks" }, { name: "freshbooks" }, { name: "X" }, { name: "Wave" }] } }), ["FreshBooks", "Wave"]);
  const story = hnPost({ url: "https://news.ycombinator.com/item?id=1", objectId: "1", community: "Hacker News", title: "Show HN: A", author: "a", text: "", points: 120, comments: 30, postedAt: null });
  assert.equal(story.likes + story.replies, 150, "points and comments are the measure");
  const mem7c = memoryStore({ ...docs, competitors: { competitors: [{ name: "FreshBooks", website: "", difference: "" }] } });
  const w7c = mem7c.enqueue("competitor_research");
  const hnHits = [400, 12, 9, 8, 7].map((points, i) => ({ url: `https://news.ycombinator.com/item?id=${i + 1}`, objectId: String(i + 1), community: "Hacker News" as const, title: `Story ${i}`, author: "a", text: "", points, comments: 0, postedAt: null }));
  await drainCmoQueue(mem7c.store, { searchHn: async () => hnHits });
  assert.equal(w7c.status, "done", `HN alone makes an insight (${w7c.error})`);
  assert.ok(mem7c.insights[0]!.hooks.every((h) => h.url.startsWith("https://news.ycombinator.com/item?id=")), "hooks cite HN discussions");

  // Insight vào prompt của Planner/X writer; quá 21 ngày thì không.
  const { insightBlock } = await import("./context");
  assert.match(insightBlock(mem7.insights[0]!), /what_works_now/);
  assert.equal(insightBlock({ ...mem7.insights[0]!, measured_at: new Date(Date.now() - 30 * 86_400_000).toISOString() }), "");

  // W6-lite: bài có link đọc theo link; chỉ ghi bài published.
  const { matchPosts } = await import("./pull-metrics");
  const published: ItemRow = { ...mem7.items[0] ?? ({} as ItemRow), id: "p1", run_id: null, department: "post", platform: "X", day: isoDay(), idea: "x", reason: "", status: "published", priority: "medium", body: { text: "The invoice isn't late. The reminder is." }, final_text: null, external_url: "https://x.com/me/status/42", decided_at: null, published_at: new Date().toISOString(), created_at: new Date().toISOString() };
  assert.equal(matchPosts([published], [{ ...readPost, url: "https://x.com/me/status/42" }]).length, 1, "khớp theo id trong link");
  assert.equal(matchPosts([{ ...published, external_url: null }], [{ ...readPost, url: "https://x.com/me/status/7", text: "The invoice isn't late. The reminder is. More text" }]).length, 1, "khớp theo đầu câu");
  const mem6b = memoryStore(docs);
  mem6b.items.push(published);
  const w6b = mem6b.enqueue("pull_metrics");
  await drainCmoQueue(mem6b.store);
  assert.equal(w6b.status, "done", `W6 xong (${w6b.error})`);
  assert.equal(mem6b.metrics.length, 1);
  assert.equal(mem6b.metrics[0]!.likes, 37);

  // Vòng lặp: thứ Hai lập tuần + soạn; Chủ nhật nghiên cứu khi có handle; số liệu khi có bài đăng.
  const { dueLoops } = await import("../loops");
  // A plain Tuesday queues nothing (the Sales scan's cadence was the one thing that ran on its own: deleted 2026-12-18).
  const base = { weekday: 2, duePost: null, competitorHandles: 0, publishedRecently: 0, socialReader: true };
  assert.deepEqual(dueLoops(base), []);
  // Monday queues the plan, which queues the drafts of its own posts due that day (below).
  assert.deepEqual(dueLoops({ ...base, weekday: 1 }).map((r) => r.kind), ["plan_week"]);
  assert.deepEqual(dueLoops({ ...base, weekday: 1, duePost: { idea: "left from last week" } }).map((r) => r.kind), ["plan_week", "post_draft"]);
  {
    const monday = withLibrary(memoryStore(docs));
    const plan = monday.enqueue("plan_week", { source: "schedule", loop: "weekly-plan" });
    await drainCmoQueue(monday.store);
    assert.equal(plan.status, "done", `the scheduled plan is done (${plan.error})`);
    assert.equal(plan.steps.at(-1)!.tool, "queue_drafts", "the scheduled plan ends by queueing today's drafts");
    const drafts = monday.runs.filter((r) => r.kind === "post_draft");
    assert.equal(drafts.length, 1, "one draft for today's X post");
    assert.equal(drafts[0]!.status, "done", `the draft ran in the same drain (${drafts[0]!.error})`);
    const card = monday.items.find((i) => i.status === "in_review");
    assert.equal(card?.id, drafts[0]!.input.item_id, "the card is the plan's own item for today");
    assert.equal(card?.day, isoDay(), "dated today");
    assert.equal(monday.items.filter((i) => i.department === "post" && i.day === isoDay()).length, 1, "no second post made up beside the plan");
    // A plan the founder asked for writes the calendar and queues nothing.
    const asked = memoryStore(docs);
    asked.enqueue("plan_week", { brief: "a calmer week" });
    await drainCmoQueue(asked.store);
    assert.equal(asked.runs.filter((r) => r.kind === "post_draft").length, 0, "a plan asked for in the chat drafts nothing by itself");
  }
  // Daily core drafts, the main flow (core-drafts follow-ups Task 1): a slot for X and Threads is one item and one
  // draft. Two drafts would cost the founder twice and put two cards on the Feed for the same post.
  {
    const both = withLibrary(memoryStore(docs));
    both.posting.plan = plan({ x: 1, threads: 1 });
    const week = both.enqueue("plan_week", { source: "schedule", loop: "weekly-plan" });
    await drainCmoQueue(both.store);
    assert.equal(week.status, "done", `the two-platform plan is done (${week.error})`);
    const posts = both.items.filter((i) => i.department === "post");
    assert.equal(posts.length, 7, "seven post items, one a day");
    assert.ok(posts.every((i) => JSON.stringify(i.body.targets) === '["x","threads"]'), "each targets X and Threads");
    assert.equal(new Set(posts.map((i) => i.day)).size, 7, "on seven different days");
    const drafts = both.runs.filter((r) => r.kind === "post_draft");
    assert.equal(drafts.length, 1, "one cron day queues one draft, not one a platform");
    assert.equal(drafts[0]!.status, "done", `the draft ran (${drafts[0]!.error})`);
    const cards = both.items.filter((i) => i.department === "post" && i.status === "in_review");
    assert.equal(cards.length, 1, "one card for the day");
    assert.equal(cards[0]!.id, drafts[0]!.input.item_id, "the card is the day's item");
    assert.deepEqual(cards[0]!.body.targets, ["x", "threads"], "and the draft keeps its two targets");
  }
  // CMO review 3, 3.1: an unpaid account gets no loop at all.
  assert.deepEqual(dueLoops({ ...base, weekday: 1, paid: false }), []);
  assert.deepEqual(
    dueLoops({ ...base, weekday: 0, competitorHandles: 2, publishedRecently: 3 }).map((r) => r.kind),
    ["competitor_research", "summarize_memory", "review_week", "refresh_ingredients"],
    "Sunday reviews the numbers Saturday read",
  );
  // Nothing runs on Wednesday any more: Reddit has its own cadence (posts a week per community) and its scan is
  // asked for, never queued by the cron (2026-12-18).
  assert.deepEqual(dueLoops({ ...base, weekday: 3 }), []);
  assert.deepEqual(dueLoops({ ...base, nudgesDue: 1 }).map((r) => r.kind), ["pull_metrics"], "a nudge due runs the follow-up loop");

  // Memory tiers: the weekly summary writes one lesson per topic; jobs then read lessons for their topic.
  assert.equal(mondayOf(new Date(Date.UTC(2026, 10, 15))), "2026-11-09", "Sunday belongs to the week that started Monday");
  assert.equal(mondayOf(new Date(Date.UTC(2026, 10, 9))), "2026-11-09", "Monday is its own week");
  const events: MemoryEvent[] = [
    { kind: "feedback", topic: "post", body: "Skipped the X post \"Launch\": too hypey", created_at: new Date().toISOString() },
    { kind: "feedback", topic: "sales", body: "Dismissed the Reddit thread \"Help\": not our buyer", created_at: new Date().toISOString() },
  ];
  const mem8 = memoryStore(docs, ["Never mention competitors by name."], events);
  const w8 = mem8.enqueue("summarize_memory");
  await drainCmoQueue(mem8.store);
  assert.equal(w8.status, "done", `weekly memory done (${w8.error})`);
  assert.deepEqual(mem8.lessons.map((l) => l.topic).sort(), ["post", "sales"]);
  const postRecall = await recall(mem8.store, "u1", 10, "post");
  assert.ok(postRecall.includes("<lessons>") && postRecall.includes("post (week of"), "post jobs read the post lesson");
  assert.ok(!postRecall.includes("sales (week of"), "and not the sales one");
  assert.ok((await recall(mem8.store, "u1", 10)).includes("sales (week of"), "the weekly plan reads every topic");
  const ruled = await recall(memoryStore(docs, ["A note."], [], ["Don't open posts with a question."]).store, "u1", 10, "sales");
  assert.ok(ruled.startsWith("<founder_rules") && ruled.includes("Don't open posts with a question."), "the founder's rules come first, on every topic");
  assert.ok(!(await recall(mem8.store, "u1", 10)).includes("<founder_rules"), "no rules, no block");
  const quiet = memoryStore(docs, [], []);
  const w8q = quiet.enqueue("summarize_memory");
  await drainCmoQueue(quiet.store);
  assert.deepEqual([w8q.status, quiet.lessons.length], ["done", 0], "a quiet week writes nothing");

  // Weekly review: measures the approved goal, writes the general lesson, proposes next week's goal.
  const week = mondayOf(new Date());
  const nextWeek = isoDay(7, new Date(`${week}T00:00:00Z`));
  // A week is planned from the founder's own today: 26 hours apart, these two are never on the same date.
  for (const timezone of ["Etc/GMT-14", "Etc/GMT+12"]) {
    const abroad = memoryStore(docs, []);
    abroad.settings.timezone = timezone;
    abroad.enqueue("plan_week", { source: "chat" });
    await drainCmoQueue(abroad.store);
    const days = abroad.items.map((item) => item.day).sort();
    assert.equal(days[0], founderClock(new Date(), timezone).today, `${timezone}: the first planned day is today there`);
  }

  const mem9 = memoryStore(docs, []);
  mem9.goals.push({ id: "g1", week, goal: "Approve 3 posts on X", metric: "posts", target: 3, status: "approved", result: null });
  Object.assign(mem9.results, { posts: 4, replies: 1, views: 120 });
  const w9 = mem9.enqueue("review_week");
  await drainCmoQueue(mem9.store);
  assert.equal(w9.status, "done", `weekly review done (${w9.error})`);
  assert.equal(mem9.goals[0]!.result, 4, "the week's result is recorded on the approved goal");
  assert.ok(mem9.lessons.some((l) => l.topic === "general" && l.body.includes("met")), "general lesson written");
  const proposal = mem9.goals.find((g) => g.week === nextWeek);
  assert.deepEqual([proposal?.status, proposal?.metric, proposal?.target], ["proposed", "posts", 4], "met → next target a little higher, still only proposed");
  assert.equal(nextGoal(null, mem9.results).metric, "posts", "no goal yet → start with posts");
  const met = { posts: 9, replies: 0, views: 5_000_000 };
  const raised = (goal: string, metric: "posts" | "views", target: number) => { const g = nextGoal({ ...mem9.goals[0]!, goal, metric, target }, met); return [g.goal, g.target]; };
  assert.deepEqual(raised("Get 1,000 views", "views", 1000), ["Get 1,200 views", 1200], "a number with a separator is one number");
  assert.deepEqual(raised("Get 2 posts past 500 views", "views", 500), ["Get 2 posts past 600 views", 600], "only the target's number changes");
  assert.deepEqual(raised("Post every weekday", "posts", 5), ["Approve and post 6 posts", 6], "no target in the wording: a plain goal");
  assert.deepEqual(raised("Reach 1k views", "views", 1000), ["Reach 1,200 views", 1200]);
  assert.deepEqual(raised("Reach 900,000 views", "views", 900_000), ["Reach 1,000,000 views", 1_000_000], "never past what the database takes");
  assert.equal(nextGoal({ ...mem9.goals[0]!, metric: "replies" }, mem9.results).metric, "posts", "nothing counts replies any more");
  assert.deepEqual(mem9.reviews.map((r) => [r.week, r.enough]), [[week, false]], "the review is kept, and says when it cannot tell");
  assert.ok(goalLine({ ...mem9.goals[0]!, target: 10 }, mem9.results).includes("not met"));
  // An approved next-week goal is never replaced by a proposal.
  const mem9b = memoryStore(docs, []);
  mem9b.goals.push({ id: "g2", week: nextWeek, goal: "Join 2 Reddit threads", metric: "replies", target: 2, status: "approved", result: null });
  mem9b.enqueue("review_week");
  await drainCmoQueue(mem9b.store);
  assert.deepEqual(mem9b.goals.map((g) => [g.status, g.goal]), [["approved", "Join 2 Reddit threads"]]);
  // The weekly plan reads the approved goal.
  assert.ok(goalBlock(mem9.goals[0]!).includes("Approve 3 posts on X"));
  assert.equal(goalBlock(proposal ?? null), "", "a goal still proposed does not steer the plan");

  // The founder's Claude inbox is gone (2026-11-14): a run queued before that with `brain: "claude"` thinks with
  // Ferreto like any other, makes its card and records our model, never "founder-claude".
  const memOld = memoryStore(docs);
  const old = memOld.enqueue("post_draft", { brain: "claude", inbox: "gone", idea: "The 3-7-14 reminder rule" });
  await drainCmoQueue(memOld.store);
  assert.equal(old.status, "done", `an old Claude run still finishes (${old.error})`);
  const oldCard = memOld.items.find((i) => i.status === "in_review");
  assert.ok(oldCard, "and makes its card");
  assert.notEqual((oldCard!.body.gen as { model: string }).model, "founder-claude");
  assert.ok(!old.steps.some((step) => step.status === "skipped"), "no step waits for anyone");

  // classify_edits: labels each edited approval once, within the limit, with a known label.
  const pairs = [
    { id: "o1", draft: "Most invoices are forgotten, not refused.\nSend a reminder on day 3.", final_text: "Clients forget invoices.\nSend a reminder on day 3." },
    { id: "o2", draft: "Late invoices are a process problem, not a people problem, and here is the long version of why.", final_text: "Late invoices are a process problem." },
    { id: "o3", draft: "We built reminders.", final_text: "I got tired of chasing, so I made reminders." },
  ];
  const labels = new Map<string, string>();
  const outcomes = {
    unclassified: async (limit: number) => pairs.filter((p) => !labels.has(p.id)).slice(0, limit),
    setEditMode: async (id: string, mode: string) => (labels.has(id) ? false : (labels.set(id, mode), true)),
  };
  assert.deepEqual(await classifyEdits(outcomes, { limit: 2 }), { classified: 2, failed: 0 }, "the limit holds");
  assert.deepEqual(await classifyEdits(outcomes, { limit: 10 }), { classified: 1, failed: 0 }, "the next run takes the rest");
  assert.deepEqual(Object.fromEntries(labels), { o1: "HOOK_REWRITTEN", o2: "TOO_LONG", o3: "WRONG_VOICE" }, "fake labels by shape");
  assert.deepEqual(await classifyEdits(outcomes, { budgetMs: 0 }), { classified: 0, failed: 0 }, "no time budget, no calls");

  // EDIT_MODES and the SQL check constraint on cmo_draft_outcomes.edit_mode list the same labels.
  const migration = readFileSync(new URL("../../../../../supabase/migrations/20261201100000_cmo_draft_outcomes.sql", import.meta.url), "utf8");
  const sqlModes = [...(migration.match(/edit_mode in \(([^)]*)\)/)?.[1] ?? "").matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(sqlModes, [...EDIT_MODES], "EDIT_MODES matches the SQL constraint");

  // cmo-review-3 2.1: a founder's chip is a label the classifier never takes over. SQL hands it no founder rows
  // (`classified_at` is set) and refuses to relabel one (`cmo_set_edit_mode` answers false): neither counts.
  const founderLabelled = new Set(["f1"]);
  const mixed = {
    unclassified: async () => [{ id: "f1", draft: "We built reminders.", final_text: "I made reminders." }, { id: "m1", draft: "We built reminders.", final_text: "I made them." }],
    setEditMode: async (id: string) => !founderLabelled.has(id),
  };
  assert.deepEqual(await classifyEdits(mixed, { limit: 10 }), { classified: 1, failed: 0 }, "a founder-labelled row is not counted as classified");
  // cmo-review-3 2.2: a rule from ratings stays only when a thumbs down or a note of the round supports it.
  const rated = [
    { id: "a", item_id: "i", version: 0, verdict: "down" as const, reason_code: "TOO_SALESY", note: null, words: "Buy now." },
    { id: "b", item_id: "i", version: 1, verdict: "up" as const, reason_code: null, note: null, words: "A reminder on day 3." },
    { id: "c", item_id: "j", version: 0, verdict: "up" as const, reason_code: null, note: "Specific, I like it.", words: "Day 3, 7, 14." },
  ];
  assert.deepEqual(
    groundedRules(
      [
        { rule: "Help first: drop the pitch.", from: [1] },
        { rule: "Use more emoji.", from: [2] },
        { rule: "Name the exact day to act.", from: [3] },
        { rule: "help first:  drop the pitch.", from: [1] },
        { rule: "x".repeat(250), from: [1] },
        { rule: "From a rating that is not there.", from: [5] },
      ],
      rated,
    ),
    ["Help first: drop the pitch.", "Name the exact day to act."],
    "unsupported, repeated and too long rules are dropped",
  );
  assert.deepEqual(fakeRules(rated.filter((r) => r.verdict === "up")), [], "thumbs up only: no rule");

  // cmo-review-3 2.2–2.3: the sheet takes each waiting post once, then other first lines while there is room (one post's
  // versions share their body since 2026-12-22, so rating them all says little), five at most; the
  // history says each change in plain words.
  const draftRow = (id: string, alternates: string[]) => ({ id, platform: "X", idea: id, body: { text: `${id} text`, alternates }, created_at: "" });
  assert.deepEqual(
    sheetDrafts([draftRow("a", ["a1", "a2"]), draftRow("b", ["b1"]), draftRow("c", []), draftRow("d", [])]).map((d) => `${d.itemId}:${d.version}`),
    ["a:0", "b:0", "c:0", "d:0", "a:1"],
    "the sheet's five versions",
  );
  assert.deepEqual(sheetDrafts([draftRow("a", ["a1", "a2", "a3", "a4", "a5"])]).map((d) => d.version), [0, 1, 2, 3, 4], "one post alone brings its five");
  const rule = { correction_id: "r", field: null, before_status: null as string | null, after_status: "active" as string | null, before: null as unknown, after: "Help first." as unknown };
  assert.equal(eventLine(rule), "Rule added: “Help first.”");
  assert.equal(eventLine({ ...rule, before_status: "active", before: "Old words." }), "Rule changed: “Old words.” → “Help first.”");
  assert.equal(eventLine({ ...rule, before_status: "active", after_status: "rejected", before: "Help first." }), "Rule turned off: “Help first.”");
  assert.equal(eventLine({ correction_id: null, field: "avoid", before_status: null, after_status: null, before: null, after: ["hype", "synergy"] }), "Words to avoid: hype, synergy");

  // Daily core drafts D4: a rewrite for one platform saves one variant within that platform's limit, and nothing else
  // about the post changes; a post that is gone, or a platform that takes no post, spends nothing.
  {
    const rep = withLibrary(memoryStore(docs));
    rep.enqueue("post_draft");
    await drainCmoQueue(rep.store);
    const post = rep.items.find((i) => i.department === "post" && i.status === "in_review")!;
    const core = String(post.body.text);
    const run = rep.enqueue("repurpose_post", { item_id: post.id, platform: "linkedin" });
    await drainCmoQueue(rep.store);
    assert.equal(run.status, "done", `repurpose run (${run.error})`);
    assert.equal(rep.variants.length, 1, "one variant");
    const variant = rep.variants[0]!;
    assert.deepEqual([variant.itemId, variant.platform], [post.id, "linkedin"]);
    assert.ok(variant.text.length > 0 && [...variant.text].length <= 3000, "within LinkedIn's limit");
    assert.equal(String(post.body.text), core, "the core post is untouched");
    const again = rep.enqueue("repurpose_post", { item_id: post.id, platform: "linkedin" });
    await drainCmoQueue(rep.store);
    assert.equal(again.status, "done");
    assert.equal(rep.variants.length, 1, "a second rewrite replaces the first");
    const gone = rep.enqueue("repurpose_post", { item_id: "00000000-0000-4000-8000-00000000dead", platform: "linkedin" });
    await drainCmoQueue(rep.store);
    assert.deepEqual([gone.status, (gone.output as { refund?: boolean } | null)?.refund], ["done", true], "a post that is gone refunds");
    const bad = rep.enqueue("repurpose_post", { item_id: post.id, platform: "tiktok_caption" });
    await drainCmoQueue(rep.store);
    assert.equal(bad.status, "failed", "a caption profile is not a post platform");
    assert.equal(rep.variants.length, 1);
  }

  // The chips are the same list in the card, the route and SQL.
  const reasons = readFileSync(new URL("../../../../../supabase/migrations/20270113020000_draft_reasons.sql", import.meta.url), "utf8");
  const sqlReasons = [...(reasons.match(/reason_code in \(([^)]*)\)/)?.[1] ?? "").matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(sqlReasons, DRAFT_REASONS.map((r) => r.code), "DRAFT_REASONS matches the SQL constraint");
  for (const r of DRAFT_REASONS) assert.ok(reasons.includes(`when '${r.code}' then '${r.label.replaceAll("'", "''")}'`), `SQL names ${r.code} as the card does`);

  console.log("jobs.check — hàng đợi CMO: W1, W2, W4, W6-lite, W7, W8 memory, W9 review, vòng lặp, kiểm bài, lease, hoãn, classify_edits đều đúng.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
