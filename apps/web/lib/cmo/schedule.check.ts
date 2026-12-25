/**
 * The daily schedule against a stand-in for PostgREST that answers at most 1000 rows and refuses a long `in` filter,
 * as the real one does: every founder gets their loops past those limits, and a second call the same day queues
 * nothing.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/schedule.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@supabase/supabase-js";

import { isoDay } from "./jobs/types";
import { founderClock } from "@/lib/time-zone";
import { BACKLOG_MAX, backlogRoom, daySlots, enqueueDueDrafts, enqueueDueLoops, loopKey } from "./schedule";

type Row = Record<string, unknown>;
const MAX_ROWS = 1000;
const MAX_IN = 300;

/** `input->>source` reads `row.input.source`. */
const read = (row: Row, column: string): unknown => {
  const [head, key] = column.split("->>");
  return key ? (row[head!] as Row | null)?.[key] : row[column];
};

function fakeAdmin(tables: Record<string, Row[]>, paid: Set<string>, fill?: (args: Record<string, unknown>) => Row[]) {
  const calls = { in: 0 };
  const from = (table: string) => {
    const tests: ((row: Row) => boolean)[] = [];
    let window: [number, number] = [0, MAX_ROWS - 1];
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      eq: (column: string, value: unknown) => (tests.push((row) => read(row, column) === value), query),
      is: (column: string, value: unknown) => (tests.push((row) => (read(row, column) ?? null) === value), query),
      lte: (column: string, value: string) => (tests.push((row) => String(read(row, column)) <= value), query),
      gte: (column: string, value: string) => (tests.push((row) => String(read(row, column)) >= value), query),
      in: (column: string, values: unknown[]) => {
        calls.in += 1;
        assert.ok(values.length <= MAX_IN, `an in() filter of ${values.length} values is a URL PostgREST refuses`);
        tests.push((row) => values.includes(read(row, column)));
        return query;
      },
      range: (start: number, end: number) => ((window = [start, end]), query),
      then: (resolve: (value: { data: Row[]; count: number; error: null }) => unknown) => {
        const rows = (tables[table] ?? []).filter((row) => tests.every((test) => test(row)));
        return Promise.resolve({ data: rows.slice(window[0], Math.min(window[1] + 1, window[0] + MAX_ROWS)), count: rows.length, error: null }).then(resolve);
      },
    };
    return query;
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (name === "cmo_paid_users") return { data: (args.p_users as string[]).filter((id) => paid.has(id)), error: null };
    if (name === "cmo_fill_day_slots") return { data: fill ? fill(args) : [], error: null };
    assert.equal(name, "enqueue_cmo_run_for");
    const run = { id: `run-${tables.cmo_runs!.length}`, user_id: args.p_user, kind: args.p_kind, input: args.p_input, status: "queued", created_at: new Date().toISOString() };
    tables.cmo_runs!.push(run);
    return { data: run, error: null };
  };
  return { admin: { from, rpc } as unknown as SupabaseClient, calls };
}

async function main() {
  const today = isoDay();
  const founders = Array.from({ length: 1200 }, (_, i) => `user-${String(i).padStart(4, "0")}`);
  const tables: Record<string, Row[]> = {
    marketing_documents_latest: founders.flatMap((user_id) => [
      { user_id, kind: "product", body: {} },
      { user_id, kind: "competitors", body: { competitors: [] } },
    ]),
    content_items: founders.map((user_id, i) => ({ id: `item-${i}`, user_id, department: "post", status: "planned", idea: "A post", day: today, platform: "X" })),
    // Every fourth founder is in California, the others in Vietnam.
    profiles: founders.map((id, i) => ({ id, credit_balance: 50, timezone: i % 4 === 3 ? "America/Los_Angeles" : "Asia/Ho_Chi_Minh" })),
    work_orders: [],
    social_accounts: [],
    cmo_draft_outcomes: [],
    cmo_runs: [],
  };
  // The last founder has no plan and no credits: no loop for them.
  const { admin } = fakeAdmin(tables, new Set(founders.slice(0, -1)));

  // A founder's day, weekday and hour are their own: 06:05 on Monday is their Monday morning wherever they are.
  assert.deepEqual(founderClock(new Date("2026-01-11T23:05:00Z"), "Asia/Ho_Chi_Minh"), { today: "2026-01-12", weekday: 1, hour: 6 });
  assert.deepEqual(founderClock(new Date("2026-01-11T17:05:00Z"), "Pacific/Auckland"), { today: "2026-01-12", weekday: 1, hour: 6 });
  assert.deepEqual(founderClock(new Date("2026-01-12T14:05:00Z"), "America/Los_Angeles"), { today: "2026-01-12", weekday: 1, hour: 6 });
  assert.deepEqual(founderClock(new Date("2026-01-13T03:05:00Z"), "America/New_York"), { today: "2026-01-12", weekday: 1, hour: 22 }, "an evening is still the same day");
  assert.equal(founderClock(new Date("2026-07-15T13:05:00Z"), "America/Los_Angeles").hour, 6, "summer time counts");
  assert.deepEqual(founderClock(new Date("2026-01-12T06:05:00Z"), "Not/AZone"), { today: "2026-01-12", weekday: 1, hour: 6 }, "an unknown zone runs on UTC");

  const at = (hour: number) => new Date(`${today}T${String(hour).padStart(2, "0")}:05:00Z`);
  const night = await enqueueDueLoops(admin, new Date(at(0).getTime() - 2 * 3_600_000));
  assert.equal(night.users, 300, "05:05 in Vietnam: only California is up, on its own yesterday");
  assert.equal(tables.cmo_runs!.filter((run) => run.kind === "post_draft").length, 0, "and tomorrow's post is not drafted there today");
  const early = await enqueueDueLoops(admin, new Date(at(0).getTime() - 3_600_000));
  assert.equal(early.users, 1200, "06:05 in Vietnam, still yesterday in UTC");
  assert.equal(tables.cmo_runs!.filter((run) => run.kind === "post_draft").length, 900);
  const noon = await enqueueDueLoops(admin, at(12));
  assert.deepEqual([noon.users, noon.waiting, noon.queued], [900, 300, 0], "nothing new until California's morning");

  const first = await enqueueDueLoops(admin, at(16));
  assert.equal(first.users, 1200, "every founder is read, past PostgREST's 1000 rows");
  const drafts = tables.cmo_runs!.filter((run) => run.kind === "post_draft");
  assert.equal(drafts.length, 1199, "each paid founder's due post has its draft");
  assert.equal(new Set(drafts.map((run) => run.user_id)).size, 1199, "one draft each");
  const last = drafts.find((run) => run.user_id === "user-1198")!.input as Row;
  assert.deepEqual([last.source, last.loop, last.item_id], ["schedule", "daily-post-draft", "item-1198"], "the draft names its calendar item");
  assert.equal(night.queued + early.queued + first.queued, tables.cmo_runs!.length);
  const total = tables.cmo_runs!.length;

  // The cron is retried after a timeout, or called again later in the day: the runs of the first call have finished
  // (`cmo_enqueue` would no longer merge them), and nothing is queued twice.
  for (const run of tables.cmo_runs!) run.status = "done";
  const again = await enqueueDueLoops(admin, at(16));
  assert.equal(again.queued, 0, "a second call the same day queues nothing");
  assert.equal(tables.cmo_runs!.length, total);

  // A call that stopped halfway picks up where it left off: only the founders it missed get their runs.
  tables.cmo_runs = tables.cmo_runs!.filter((run) => run.user_id !== "user-0007");
  const { admin: resumed } = fakeAdmin(tables, new Set(founders.slice(0, -1)));
  const rest = await enqueueDueLoops(resumed, at(16));
  assert.ok(rest.queued >= 1, "the missed founder is queued");
  assert.equal(tables.cmo_runs.filter((run) => run.user_id === "user-0007" && run.kind === "post_draft").length, 1);
  assert.equal(tables.cmo_runs.filter((run) => run.kind === "post_draft").length, 1199);

  // Yesterday's run does not stand in for today's.
  assert.notEqual(loopKey("u", "weekly-plan"), loopKey("u", "daily-x-draft", "item"));
  for (const run of tables.cmo_runs) run.input = { ...(run.input as Row), day: isoDay(-1) };
  const tomorrow = await enqueueDueLoops(resumed, at(16));
  assert.ok(tomorrow.queued >= 1199, "a new day queues the loops again");

  // A founder who flies west meets the same Monday twice: the week is planned, and charged, once.
  const flight: Record<string, Row[]> = {
    marketing_documents_latest: [{ user_id: "t", kind: "product", body: {} }], content_items: [], work_orders: [], social_accounts: [], cmo_draft_outcomes: [], opportunities: [],
    profiles: [{ id: "t", timezone: "Asia/Ho_Chi_Minh" }], cmo_runs: [],
  };
  const flying = fakeAdmin(flight, new Set(["t"])).admin;
  await enqueueDueLoops(flying, new Date("2026-12-20T23:05:00Z"));
  assert.deepEqual(flight.cmo_runs!.map((run) => [run.kind, (run.input as Row).day]), [["plan_week", "2026-12-21"]], "Monday 06:05 in Vietnam plans the week");
  flight.cmo_runs![0]!.created_at = "2026-12-20T23:05:00Z";
  flight.profiles![0]!.timezone = "America/Los_Angeles";
  await enqueueDueLoops(flying, new Date("2026-12-21T14:05:00Z"));
  assert.equal(flight.cmo_runs!.filter((run) => run.kind === "plan_week").length, 1, "Monday 06:05 in California does not plan it again");

  // One run per due item, not per platform: X at 2 or 3 a day drafts every X slot (daily core drafts, 2026-11-12),
  // up to the planner's most posts a day.
  const day: Record<string, Row[]> = { work_orders: [], cmo_runs: [] };
  const { admin: one } = fakeAdmin(day, new Set());
  const xs = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) => ({ id, platform: "X" }));
  assert.equal(await enqueueDueDrafts(one, "u", [...xs, { id: "k", platform: "X" }]), 10, "ten X items on a day are ten runs, the eleventh waits");
  assert.deepEqual(day.cmo_runs!.map((run) => (run.input as Row).item_id), ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], "the oldest first");

  // A7: X takes ten a day (2026-11-30; five from 2026-11-27); the oldest day first, then the day's slots in order.
  const five: Record<string, Row[]> = { work_orders: [], cmo_runs: [], content_items: [] };
  const { admin: fiveAdmin } = fakeAdmin(five, new Set());
  const slotted = [4, 2, 0, 3, 1, 5, 9, 7, 6, 8, 10].map((slot) => ({ id: `s${slot}`, platform: "X", day: today, slot }));
  assert.equal(await enqueueDueDrafts(fiveAdmin, "u", [{ id: "old", platform: "X", day: isoDay(-1), slot: 2 }, ...slotted]), 10);
  assert.deepEqual(five.cmo_runs!.map((run) => (run.input as Row).item_id), ["old", "s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"], "yesterday first, then by slot");

  // Every draft of the day is queued in the morning, from all platforms together: ten X posts, two Threads, one LinkedIn, two Facebook.
  const all: Record<string, Row[]> = { work_orders: [], cmo_runs: [], content_items: [] };
  assert.equal(await enqueueDueDrafts(fakeAdmin(all, new Set()).admin, "u", Array.from({ length: 16 }, (_, slot) => ({ id: `w${slot}`, platform: "X", day: today, slot })), { perDay: 16 }), 15, "a plan of more than ten a day is written whole, up to the day's cap");
  assert.equal(await enqueueDueDrafts(fakeAdmin({ work_orders: [], cmo_runs: [], content_items: [] }, new Set()).admin, "u", Array.from({ length: 16 }, (_, slot) => ({ id: `w${slot}`, platform: "X", day: today, slot }))), 10, "never past the backlog guard in one go");
  const tenDone = new Set(Array.from({ length: 15 }, (_, i) => loopKey("u", "daily-post-draft", `p${i + 1}`)));
  assert.equal(await enqueueDueDrafts(fakeAdmin({ work_orders: [], cmo_runs: [], content_items: [] }, new Set()).admin, "u", [{ id: "late", platform: "X", day: today, slot: 0 }], { done: tenDone }), 0,
    "fifteen drafts queued earlier today: the day's cap is spent, whatever is still planned");

  // The backlog guard (decision 6): ten drafts in review stop new drafts; nine leave room for one.
  assert.deepEqual([backlogRoom(0), backlogRoom(9), backlogRoom(BACKLOG_MAX), backlogRoom(14), backlogRoom(-1)], [10, 1, 0, 0, 10]);
  assert.deepEqual([backlogRoom(0, 15), backlogRoom(12, 15), backlogRoom(15, 15), backlogRoom(4, 3)], [15, 3, 0, 6], "a day of more than ten posts has room for all of them");
  const review = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, user_id: "u", department: "post", status: "in_review" }));
  for (const [waiting, want] of [[10, 0], [9, 1]] as const) {
    const full: Record<string, Row[]> = { work_orders: [], cmo_runs: [], content_items: review(waiting) };
    const { admin: fullAdmin } = fakeAdmin(full, new Set());
    assert.equal(await enqueueDueDrafts(fullAdmin, "u", xs), want, `${waiting} drafts waiting: ${want} new`);
  }

  // A6: today's slots as the week plan reads them; a platform with no account has none.
  assert.deepEqual(daySlots({ text: { x: 3, threads: 1, linkedin: 0, facebook: 0 }, video: {} }, ["x", "threads"], []),
    [{ slot: 0, targets: ["x", "threads"] }, { slot: 1, targets: ["x"] }, { slot: 2, targets: ["x"] }]);
  assert.deepEqual(daySlots({ text: { x: 3, threads: 1, linkedin: 0, facebook: 0 }, video: {} }, ["threads"], []), [{ slot: 0, targets: ["threads"] }]);
  assert.deepEqual(daySlots({ text: { x: 1, threads: 1, linkedin: 1, facebook: 0 }, video: {} }, ["x", "threads", "linkedin"], [], [], ["threads", "linkedin"]), [{ slot: 0, targets: ["x"] }], "a paused agent has none");
  // The schedule fills today's empty slots (not on Monday) and drafts what it made in the same call.
  const tuesday = new Date("2026-12-01T03:00:00Z");
  const filled: Record<string, Row[]> = {
    marketing_documents_latest: [{ user_id: "f", kind: "product", body: {} }],
    content_items: [{ id: "planned-0", user_id: "f", department: "post", status: "planned", idea: "A post", day: "2026-12-01", platform: "X", slot: 0 }],
    profiles: [{ id: "f", timezone: "Asia/Ho_Chi_Minh", posting_plan: { text: { x: 2, threads: 0, linkedin: 0, facebook: 0 }, video: {} } }],
    social_accounts: [{ id: "a", user_id: "f", platform: "x", status: "connected" }],
    work_orders: [], cmo_draft_outcomes: [], cmo_runs: [],
  };
  const fills: Record<string, unknown>[] = [];
  // As the RPC: the made item is a planned row, and a second call makes nothing.
  const { admin: fillAdmin } = fakeAdmin(filled, new Set(["f"]), (args) => {
    fills.push(args);
    if (filled.content_items!.some((i) => i.id === "made-1")) return [];
    filled.content_items!.push({ id: "made-1", user_id: "f", department: "post", status: "planned", idea: "Today's post", day: "2026-12-01", platform: "X", slot: 1 });
    return [{ id: "made-1", slot: 1 }];
  });
  await enqueueDueLoops(fillAdmin, tuesday);
  assert.deepEqual(fills.map((a) => [a.p_day, a.p_items]), [["2026-12-01", [{ slot: 0, targets: ["x"] }, { slot: 1, targets: ["x"] }]]]);
  const drafted = () => filled.cmo_runs!.filter((r) => r.kind === "post_draft").map((r) => (r.input as Row).item_id);
  assert.deepEqual(drafted(), ["planned-0", "made-1"], "the planned post and the filled one, both in the morning");
  for (const run of filled.cmo_runs!) run.created_at = tuesday.toISOString();
  await enqueueDueLoops(fillAdmin, new Date("2026-12-01T07:00:00Z"));
  assert.deepEqual(drafted(), ["planned-0", "made-1"], "and neither again at noon");
  const monday: Record<string, Row[]> = { ...filled, cmo_runs: [] };
  fills.length = 0;
  await enqueueDueLoops(fakeAdmin(monday, new Set(["f"]), (args) => (fills.push(args), [])).admin, new Date("2026-11-30T03:00:00Z"));
  assert.equal(fills.length, 0, "Monday's week plan fills its own slots");

  // The founder's own idea outlives the pause of its agent, and waits for it; a post that also goes elsewhere is written.
  const held: Record<string, Row[]> = {
    ...filled, cmo_runs: [], profiles: [{ ...filled.profiles![0]!, agents_paused: ["x"] }],
    content_items: [
      { id: "own", user_id: "f", department: "post", status: "planned", idea: "Mine", day: "2026-12-01", platform: "X", slot: 0, targets: ["x"] },
      { id: "both", user_id: "f", department: "post", status: "planned", idea: "Mine too", day: "2026-12-01", platform: "X", slot: 1, targets: ["x", "threads"] },
    ],
  };
  await enqueueDueLoops(fakeAdmin(held, new Set(["f"]), () => []).admin, tuesday);
  assert.deepEqual(held.cmo_runs!.filter((r) => r.kind === "post_draft").map((r) => (r.input as Row).item_id), ["both"], "nothing is drafted for a paused agent alone");

  // A day in flight when the loop was renamed is not drafted twice: yesterday's name still counts for today.
  const renamed: Record<string, Row[]> = {
    ...tables,
    cmo_runs: founders.map((user_id, i) => ({ id: `old-${i}`, user_id, kind: "post_draft", status: "done", created_at: `${today}T15:05:00.000Z`, input: { source: "schedule", loop: "daily-x-draft", item_id: `item-${i}` } })),
  };
  const { admin: legacy } = fakeAdmin(renamed, new Set(founders.slice(0, -1)));
  await enqueueDueLoops(legacy, at(16));
  assert.equal(renamed.cmo_runs!.filter((run) => String(run.id).startsWith("run-") && run.kind === "post_draft").length, 0, "the old loop name's runs count");

  // The Reddit agent's week (2026-12-20): on Monday, `perWeekPerSub` drafts in each community, each queued once; none
  // when the agent is paused, none on another day, and the strategy's "Where they ask" when no list is saved.
  const redditTables = (plan: unknown, paused: string[] = []): Record<string, Row[]> => ({
    marketing_documents_latest: [
      { user_id: "r", kind: "product", body: {} },
      { user_id: "r", kind: "strategy", body: { where_they_ask: ["r/SaaS", "Hacker News", "r/indiehackers"] } },
    ],
    profiles: [{ id: "r", timezone: "UTC", posting_plan: plan, agents_own_posts: [], agents_paused: paused }],
    content_items: [],
    social_accounts: [],
    cmo_draft_outcomes: [],
    opportunities: [],
    cmo_runs: [],
  });
  const base = { text: { x: 0, threads: 0, linkedin: 0, facebook: 0 }, video: { tiktok: 0, instagram: 0, youtube: 0 } };
  const redditRuns = (t: Record<string, Row[]>) => t.cmo_runs!.filter((r) => r.kind === "reddit_draft").map((r) => [(r.input as Row).sub, (r.input as Row).slot]);
  const mondayNoon = new Date("2026-12-21T12:00:00Z");
  const saved = redditTables({ ...base, reddit: { perWeekPerSub: 2, subs: ["saas", "startups"] } });
  await enqueueDueLoops(fakeAdmin(saved, new Set(["r"])).admin, mondayNoon);
  assert.deepEqual(redditRuns(saved), [["saas", "saas#1"], ["startups", "startups#1"]], "Monday: the first post of each community");
  for (const run of saved.cmo_runs!) run.created_at = mondayNoon.toISOString();
  await enqueueDueLoops(fakeAdmin(saved, new Set(["r"])).admin, new Date("2026-12-21T13:00:00Z"));
  assert.equal(redditRuns(saved).length, 2, "the next hour queues none again");
  await enqueueDueLoops(fakeAdmin(saved, new Set(["r"])).admin, new Date("2026-12-23T12:00:00Z"));
  assert.deepEqual(redditRuns(saved).slice(2), [["saas", "saas#2"], ["startups", "startups#2"]], "Wednesday: the second");
  await enqueueDueLoops(fakeAdmin(saved, new Set(["r"])).admin, new Date("2026-12-25T12:00:00Z"));
  assert.equal(redditRuns(saved).length, 4, "Friday: nothing, two a week were asked for");
  const fromStrategy = redditTables({ ...base, reddit: { perWeekPerSub: 1 } });
  await enqueueDueLoops(fakeAdmin(fromStrategy, new Set(["r"])).admin, mondayNoon);
  assert.deepEqual(redditRuns(fromStrategy), [["saas", "saas#1"], ["indiehackers", "indiehackers#1"]], "no list saved: Where they ask");
  const paused = redditTables({ ...base, reddit: { perWeekPerSub: 2, subs: ["saas"] } }, ["reddit"]);
  await enqueueDueLoops(fakeAdmin(paused, new Set(["r"])).admin, mondayNoon);
  assert.equal(redditRuns(paused).length, 0, "a paused Reddit agent queues nothing");
  const tuesdayRuns = redditTables({ ...base, reddit: { perWeekPerSub: 2, subs: ["saas"] } });
  await enqueueDueLoops(fakeAdmin(tuesdayRuns, new Set(["r"])).admin, new Date("2026-12-22T12:00:00Z"));
  assert.equal(redditRuns(tuesdayRuns).length, 0, "nothing on Tuesday");
  const unpaid = redditTables({ ...base, reddit: { perWeekPerSub: 2, subs: ["saas"] } });
  await enqueueDueLoops(fakeAdmin(unpaid, new Set()).admin, mondayNoon);
  assert.equal(redditRuns(unpaid).length, 0, "an unpaid account gets no loop");

  console.log("schedule.check — paged reads, 1200 founders, each from their own morning, one run per loop a day, a retry resumes, the Reddit week.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
