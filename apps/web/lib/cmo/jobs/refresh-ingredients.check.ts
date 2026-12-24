/**
 * The Sunday refresh of the ingredient store, on a memory store and fake readers (owner, 2026-12-23).
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/refresh-ingredients.check.ts
 */
import assert from "node:assert/strict";

process.env.OPENCMO_AGENT_FAKE = "1";

import type { FieldReaders, Note } from "../field-research";
import type { Ingredient } from "../ingredients";
import type { WeeklyReview } from "../weekly-review";
import { memoryStore } from "./memory-store";
import { pillarId, readPillars } from "./pillar-sources";
import { businessOf, filed, NO_PILLARS_TO_FILL, NOT_POSTING, NOTHING_NEW, refreshIngredients, shelvesOf } from "./refresh-ingredients";
import type { JobContext } from "./runner";
import type { Documents } from "./types";

const NAMES = ["The order you clean in", "What not to mix", "Between visits"];
const docs: Documents = {
  product: { name: "BrightNest", one_liner: "House cleaning", category: "Cleaning", area: "Austin, TX" },
  strategy: { icp: "Busy families" },
  post_plan: { channels: ["x"], pillars: NAMES.map((name) => ({ name, promise: "", evidence: [], proof: "reasoned" })) },
} as Documents;
let n = 0;
const idea = (pillar: string, over: Partial<Ingredient> = {}): Ingredient => ({
  id: `i${(n += 1)}`, pillar, line: `stored idea number ${n}`, kind: "tip", quote: "", url: "", place: "", score: null, origin: "scan", status: "new", pinned: false, used_at: null, created_at: "2026-12-01T00:00:00Z", ...over,
});
const times = (count: number, pillar: string) => Array.from({ length: count }, () => idea(pillar));
const strong = (name: string) => ({ pillars: [{ id: pillarId(name), name, posts: 4, times: 2, verdict: "strong" }] }) as unknown as WeeklyReview;

const post = (id: string, replies: number, text: string) =>
  ({ platform: "reddit", url: `https://www.reddit.com/r/CleaningTips/comments/${id}/x/`, author: "u/a", text, postedAt: null, views: 0, likes: 0, replies, reposts: 0, community: "r/CleaningTips", title: text }) as never;
const readers = (posts: never[], seen: string[] = []): FieldReaders => ({
  redditSearch: async (q, _b, opts) => (seen.push(`${opts?.timeframe} ${q}`), seen.length % 2 ? posts : posts.toReversed()),
  redditThread: async () => ({ post: null, comments: [] }),
  youtubeSearch: async () => [],
  transcript: async () => ({ url: "", text: "" }) as never,
});
/** Runs the job on a memory store, with each step's work and no pages. */
async function run(m: ReturnType<typeof memoryStore>, read: FieldReaders) {
  const row = m.enqueue("refresh_ingredients");
  const ctx = {
    store: m.store, run: row, today: "2026-12-27", timezone: "UTC", now: new Date("2026-12-27T14:00:00Z"),
    step: async <T>(_a: string, _b: string, work: () => Promise<T>) => work(),
    think: async (o: { fake: () => unknown }) => o.fake(),
  } as unknown as JobContext;
  return refreshIngredients(ctx, read);
}

async function main() {
  const pillars = readPillars(docs, { empty: true });
  assert.equal(pillars.length, 3, "an empty shelf is the one that needs ideas");

  // Searches go where ideas are missing, and where posts do well.
  const count = (stock: Ingredient[], review: WeeklyReview | null = null) => shelvesOf(pillars, stock, review).map((s) => s.searches);
  assert.deepEqual(count([...times(6, NAMES[0]!), ...times(4, NAMES[1]!), ...times(1, NAMES[2]!)]), [1, 2, 3]);
  assert.deepEqual(count([...times(6, NAMES[0]!), ...times(6, NAMES[1]!), ...times(6, NAMES[2]!)], strong(NAMES[1]!)), [1, 2, 1], "a pillar whose posts do well gets one more");
  assert.equal(count([]).reduce((a, b) => a + b), 7, "never more than seven searches");
  assert.ok(count([]).every((s) => s >= 1));
  const videos = shelvesOf(pillars, [...times(6, NAMES[0]!), ...times(1, NAMES[1]!)], null).filter((s) => s.video).map((s) => s.pillar.name);
  assert.deepEqual(videos.toSorted(), [NAMES[1]!, NAMES[2]!].toSorted(), "videos for the two thinnest shelves");

  // Only what a quote says gets in, once, on a shelf that exists.
  const shelves = shelvesOf(pillars, [], null);
  const note = (id: string, quote: string, more: Partial<Note> = {}): Note => ({ id, kind: "tip", quote, url: `https://www.reddit.com/${id}`, where: "r/CleaningTips", ...more });
  const notes = [note("N1", "Do the shower before the mirror, the steam fogs it up again", { times: 1.5 }), note("N2", "I dust last and then have to vacuum the floor twice", { times: 4 }), note("N3", "bleach and vinegar together makes a toxic gas")];
  const good = [
    { note: "N1", shelf: "P1", line: "Clean the shower before the mirror. Steam fogs it." },
    { note: "N2", shelf: "P1", line: "Dust before you vacuum the floor, or you vacuum twice." },
  ];
  const keep = (answer: typeof good, stock: Ingredient[] = []) => filed(answer, notes, shelves, stock, businessOf(docs)).map((r) => r.line);
  assert.deepEqual(filed(good, notes, shelves, [], businessOf(docs))[0], { pillar: NAMES[0], line: good[1]!.line, kind: "tip", quote: notes[1]!.quote, url: notes[1]!.url, place: "r/CleaningTips", score: 4 }, "the most answered first");
  assert.deepEqual(keep([{ note: "N9", shelf: "P1", line: good[0]!.line }]), [], "a note that does not exist");
  assert.deepEqual(keep([{ note: "N1", shelf: "P7", line: good[0]!.line }]), [], "a shelf that does not exist");
  assert.deepEqual(keep([{ note: "N3", shelf: "P2", line: "Microfiber cloths trap more dust than cotton." }]), [], "what the model knows and the note does not say");
  assert.deepEqual(keep([{ note: "N3", shelf: "P2", line: "BrightNest never mixes bleach and vinegar." }]), [], "a pitch");
  assert.equal(keep([good[0]!, { ...good[0]!, line: "Steam fogs the mirror: clean the shower before it." }]).length, 1, "one idea a note");
  for (const status of ["used", "removed", "shelved", "new"] as const) {
    assert.deepEqual(keep([good[0]!], [idea(NAMES[2]!, { status, line: "Clean the shower before the mirror, steam fogs it" })]), [], `an idea already ${status} does not come back`);
  }

  // The whole job: new ideas are saved, and last week's threads are not read again.
  const posts = [post("a", 9, "Do the shower before the mirror or the steam fogs it"), post("b", 3, "I dust last and vacuum twice every single week"), post("c", 3, "bleach and vinegar together makes a toxic gas"), post("d", 3, "grout never stays white longer than a month here")];
  const store = memoryStore(docs);
  const seen: string[] = [];
  const first = await run(store, readers(posts, seen));
  assert.equal(first.added, 4);
  assert.ok(seen.every((s) => s.startsWith("week ")), "enough this week: the month is not searched");
  assert.equal(store.ingredients.find((i) => i.url.includes("/a/"))!.score, 3, "nine replies where three is usual");
  assert.equal(new Set(store.ingredients.map((i) => i.pillar)).size, 3);
  assert.ok(readPillars(await store.store.documents("u")).every((p) => p.evidence.length), "the jobs read them from there");
  const again = await run(store, readers(posts, seen));
  assert.deepEqual(again, { added: 0, note: NOTHING_NEW });
  assert.ok(seen.some((s) => s.startsWith("month ")), "nothing new this week: the month is searched too");

  // Nothing to do costs no search.
  const none: string[] = [];
  assert.equal((await run(memoryStore({ ...docs, post_plan: {} } as Documents), readers(posts, none))).note, NO_PILLARS_TO_FILL);
  const quiet = memoryStore(docs);
  const plan = await quiet.store.postingPlan("u");
  quiet.store.postingPlan = async () => ({ ...plan, text: Object.fromEntries(Object.keys(plan.text).map((p) => [p, 0])) as typeof plan.text });
  assert.equal((await run(quiet, readers(posts, none))).note, NOT_POSTING);
  assert.deepEqual(none, []);
  console.log("refresh-ingredients.check: ok");
}
void main();
