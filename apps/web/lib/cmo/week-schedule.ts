/**
 * The week's schedule, decided by code (owner, 2026-12-23): which topic, idea and format each post takes. The planner
 * model only words the angle afterwards, so the same data always gives the same week and no idea comes from a model.
 *
 * Each group of channels that shares a post (X and Threads; LinkedIn; Facebook; a channel set to write its own) has its
 * own week:
 *   1. one post in five is about the business, the others are shared evenly over the content pillars;
 *   2. a pillar that does well takes one post from the weakest, which keeps at least one;
 *   3. one second version of a post that reached twice the usual;
 *   4. ideas come from the ingredient store: pinned, then the most answered, with the kinds taking turns;
 *   5. a format that suits the kind, the one rested longest;
 *   6. never the same pillar twice in a row, nor on two channels on one day, nor one format twice in three posts.
 * Pure.
 */

import { INGREDIENT_KINDS, byPick, shelfName, type Ingredient, type IngredientKind } from "./ingredients";
import { storedPillar, tooAlike, type Pillar } from "./jobs/pillar-sources";
import type { Documents, ItemRow } from "./jobs/types";
import { grounded } from "./grounded";
import { profileIdOf } from "./platforms";
import { ALWAYS_OWN } from "./posting-plan";
import { formatOf, POST_FORMATS } from "./writer/formats";
import type { WeeklyReview } from "./weekly-review";

/** One post of the week: its day, its number within the day and the platforms it goes to. */
export type PostSlot = { day_offset: number; slot: number; targets: string[] };

/** What a planned post is written from (`body.plan`); the draft follows it. */
export type SlotPlan = {
  /** The pillar's name; null for a post about the business. */
  pillar: string | null;
  /** What the post teaches, or says about the business. */
  line: string;
  format: string;
  kind?: IngredientKind;
  /** `ingredients.id`. */
  ingredient?: string;
  /** Where the idea was read. */
  url?: string;
  place?: string;
  /** The post this is a second version of. */
  again?: string;
  business?: true;
};
/** `plan` null: nothing left to write from, the slot stays empty. */
export type ScheduledSlot = PostSlot & { plan: SlotPlan | null; reason: string };

export type ScheduleInput = {
  slots: readonly PostSlot[];
  /** The channels that write their own posts (`agents_own_posts`). */
  own?: readonly string[];
  pillars: readonly Pillar[];
  shelf: readonly Ingredient[];
  review: WeeklyReview | null;
  /** The founder's posts so far, and the ones still planned when only some slots are filled. */
  history: readonly ItemRow[];
  /** What the website says about the business (`businessFacts`). */
  facts: readonly string[];
  today: string;
};

/** One post in this many is about the business. */
const BUSINESS_EVERY = 5;
/** An idea used this long ago may come back when the shelf is empty. */
const REUSE_AFTER_DAYS = 28;
/** A format rests for this many posts. */
const FORMAT_REST = 2;

const FORMATS: Record<IngredientKind, readonly string[]> = {
  question: ["quick_tip", "steps", "two_options"],
  mistake: ["habit_fix", "teardown", "letter"],
  debate: ["hot_take", "comparison", "ranking"],
  tip: ["quick_tip", "steps", "save_list"],
};
/** A website holds no story of the founder's, so these are the ones that need none. */
const BUSINESS_FORMATS = ["teardown", "comparison", "letter"];
const KIND_LABEL: Record<IngredientKind, string> = { question: "A question people ask", mistake: "A common mistake", debate: "Something people disagree on", tip: "A tip that works" };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const kindOf = (v: unknown) => INGREDIENT_KINDS.find((k) => k === v);

/** The plan a calendar item carries (`body.plan`); null when it has none or it cannot be followed. */
export function storedPlan(body: Record<string, unknown> | null | undefined): SlotPlan | null {
  const raw = body?.plan as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const line = text(raw.line, 300);
  const pillar = text(raw.pillar, 200) || null;
  const business = raw.business === true;
  if (!line || !formatOf(raw.format) || (!pillar && !business)) return null;
  const kind = kindOf(raw.kind);
  const url = /^https:\/\/(www\.|old\.)?(reddit|youtube)\.com\//.test(text(raw.url, 500)) ? text(raw.url, 500) : "";
  return {
    pillar: business ? null : pillar,
    line,
    format: String(raw.format),
    ...(kind ? { kind } : {}),
    ...(text(raw.ingredient, 80) ? { ingredient: text(raw.ingredient, 80) } : {}),
    ...(url ? { url } : {}),
    ...(text(raw.place, 100) ? { place: text(raw.place, 100) } : {}),
    ...(text(raw.again, 80) ? { again: text(raw.again, 80) } : {}),
    ...(business ? { business: true as const } : {}),
  };
}

/** What the business says about itself, one fact a line: what its posts about the business are written from. */
export function businessFacts(docs: Documents): string[] {
  const product = docs.product ?? {};
  const features = Array.isArray(product.features) ? (product.features as unknown[]) : [];
  return [...new Set([...features, product.one_liner].map((f) => text(f, 300)).filter(Boolean))];
}

/** The store's rows, or the plan's own lines when the store could not be read. */
export const shelfOf = (rows: readonly Ingredient[], pillars: readonly Pillar[]): Ingredient[] =>
  rows.length
    ? [...rows]
    : pillars.flatMap((p) =>
        p.evidence.map((line, i): Ingredient => ({ id: "", pillar: shelfName(p.name), line, kind: "tip", quote: "", url: "", place: "", score: null, origin: "plan", status: "new", pinned: false, used_at: null, created_at: `${9999 - i}` })),
      );

/** The channels that share one post. A platform with posts of its own is a group of its own. */
const groupOf = (targets: readonly string[], own: readonly string[]): string => {
  const first = targets[0] ?? "x";
  return own.includes(first) || ALWAYS_OWN.includes(first) ? first : "shared";
};

type Past = { id: string; day: string; pillar: string | null; line: string; kind?: IngredientKind; format: string; again: string; planned: boolean };
function pastOf(item: ItemRow): Past {
  const plan = item.status === "planned" ? storedPlan(item.body) : null;
  const from = (item.body?.from ?? {}) as Record<string, unknown>;
  const pick = storedPillar(item.body);
  return {
    id: item.id,
    day: item.day,
    pillar: plan?.pillar ?? pick?.name ?? null,
    line: plan?.line ?? (text(from.line, 300) || pick?.evidence[0] || ""),
    kind: plan?.kind ?? kindOf(from.kind),
    format: plan?.format ?? text(item.body?.format, 60),
    again: plan?.again ?? text(item.body?.again, 80),
    planned: item.status === "planned",
  };
}
/** The platforms an item goes to, as ids. */
const targetsOf = (item: ItemRow): string[] =>
  Array.isArray(item.body?.targets) ? (item.body.targets as unknown[]).filter((t): t is string => typeof t === "string") : [profileIdOf(item.platform) ?? "x"];

export function scheduleWeek({ slots, own = [], pillars, shelf, review, history, facts, today }: ScheduleInput): ScheduledSlot[] {
  const groups = new Map<string, PostSlot[]>();
  for (const s of [...slots].sort((a, b) => a.day_offset - b.day_offset || a.slot - b.slot)) groups.set(groupOf(s.targets, own), [...(groups.get(groupOf(s.targets, own)) ?? []), s]);
  // A slot still waiting for its idea says nothing about what was posted.
  const newest = history.filter((i) => !(i.status === "planned" && i.body?.planned_from === "day_fill" && !storedPlan(i.body))).sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at));
  const reuseBefore = new Date(Date.parse(`${today}T00:00:00Z`) - REUSE_AFTER_DAYS * 86_400_000).toISOString();
  // What the other groups took: their ideas are a second choice here, and their topics of the day are avoided.
  const elsewhere = new Set<string>();
  const sameDay = new Map<number, Set<string | null>>();
  const out = new Map<PostSlot, ScheduledSlot>();
  [...groups].forEach(([group, list], at) => {
    const past = newest.filter((i) => groupOf(targetsOf(i), own) === group).map(pastOf);
    for (const s of scheduleGroup({ list, at, past })) out.set(s.from, s.to);
  });
  return slots.map((s) => out.get(s)!);

  function scheduleGroup({ list, at, past }: { list: PostSlot[]; at: number; past: Past[] }): { from: PostSlot; to: ScheduledSlot }[] {
    const names = pillars.map((p) => shelfName(p.name));
    const groupPlatforms = new Set(list.flatMap((s) => s.targets));
    const n = list.length;
    const business = facts.length ? Math.floor(n / BUSINESS_EVERY) : 0;
    const businessAt = new Set(Array.from({ length: business }, (_, i) => Math.min(n - 1, Math.floor(((i + 0.5) * n) / business) + (at % 2))));

    // The pillar posted longest ago comes first, so what does not divide evenly goes round from week to week.
    const lastUsed = (name: string) => { const i = past.findIndex((p) => p.pillar === name); return i < 0 ? Infinity : i; };
    const order = names.map((name, i) => ({ name, i, used: lastUsed(name) })).sort((a, b) => (a.used === b.used ? a.i - b.i : b.used - a.used)).map((p) => p.name);
    const left = new Map(order.map((name, i) => [name, Math.floor((n - businessAt.size) / order.length) + (i < (n - businessAt.size) % order.length ? 1 : 0)]));

    // The lean: one post, from the lowest score, never its last one.
    const scoreOf = (name: string) => review?.pillars.find((g) => g.id === pillars[names.indexOf(name)]!.id);
    const strong = order.filter((name) => scoreOf(name)?.verdict === "strong").sort((a, b) => (scoreOf(b)!.times ?? 0) - (scoreOf(a)!.times ?? 0))[0];
    const donor = strong ? order.filter((name) => name !== strong && (left.get(name) ?? 0) > 1).sort((a, b) => (scoreOf(a)?.times ?? 1) - (scoreOf(b)?.times ?? 1) || order.indexOf(b) - order.indexOf(a))[0] : undefined;
    if (strong && donor) {
      left.set(strong, left.get(strong)! + 1);
      left.set(donor, left.get(donor)! - 1);
    }

    const eve = past.find((p) => p.day <= dayOf(list[0]!, today))?.pillar;
    const topics = shareTopics({ days: list.map((s) => s.day_offset), business: businessAt, wanted: order.map((name) => ({ name, n: left.get(name)! })), eve, taken: sameDay, more: at < groups.size - 1 });

    // The second version of a winner, on the second post of its pillar so it does not open the week.
    const winner = review?.winners.flatMap((w) => {
      const p = pillars.findIndex((x) => x.id === w.pillarId);
      const post = p < 0 || !groupPlatforms.has(w.platform) ? undefined : past.find((x) => x.id === w.itemId && !x.planned);
      return post && post.line && !post.again && !past.some((x) => x.again === w.itemId) ? [{ ...w, line: post.line, kind: post.kind, pillar: names[p]! }] : [];
    })[0];
    const itsDays = winner ? topics.flatMap((t, i) => (t === winner.pillar ? [i] : [])) : [];
    const againAt = itsDays[1] ?? itsDays[0];

    const lines: string[] = [...past.filter((p) => p.planned).map((p) => p.line), ...(winner ? [winner.line] : [])];
    const lastKind = new Map(order.map((name) => [name, past.find((p) => p.pillar === name && p.kind)?.kind]));
    const formats = past.map((p) => p.format).filter(Boolean).reverse();
    const long = list[0]!.targets.some((t) => ALWAYS_OWN.includes(t));
    const strongFormats = new Set(review?.formats.filter((f) => f.verdict === "strong").map((f) => f.id));

    const formatFor = (wanted: readonly string[], not?: string): string => {
      const rest = (id: string) => { const i = formats.lastIndexOf(id); return i < 0 ? Infinity : formats.length - i; };
      const can = (ids: readonly string[]) => ids.filter((id) => { const f = formatOf(id); return f && !f.needs.length && (!long || f.long) && id !== not && rest(id) > FORMAT_REST; });
      const some = can(wanted);
      const any = some.length ? some : can(POST_FORMATS.map((f) => f.id));
      const pool = any.length ? any : ["steps"];
      const best = [...pool].sort((a, b) => Number(strongFormats.has(b)) - Number(strongFormats.has(a)) || compare([-rest(a)], [-rest(b)]) || pool.indexOf(a) - pool.indexOf(b))[0]!;
      formats.push(best);
      return best;
    };

    const ideaOn = (name: string): Ingredient | null => {
      const open = shelf.filter((r) => r.pillar === name && !lines.some((l) => l === r.line || tooAlike(l, r.line)));
      const ready = open.filter((r) => r.status === "new" && !past.some((p) => p.line === r.line)).sort(byPick);
      const mine = ready.filter((r) => !elsewhere.has(r.line));
      const pool = mine.length ? mine : ready;
      if (!pool.length) return open.filter((r) => r.status === "used" && (r.used_at ?? "") < reuseBefore && !past.some((p) => p.planned && p.line === r.line)).sort((a, b) => (a.used_at ?? "").localeCompare(b.used_at ?? "") || a.id.localeCompare(b.id))[0] ?? null;
      if (pool[0]!.pinned) return pool[0]!;
      const from = lastKind.get(name) ? INGREDIENT_KINDS.indexOf(lastKind.get(name)!) + 1 : 0;
      for (let k = 0; k < INGREDIENT_KINDS.length; k++) {
        const kind = INGREDIENT_KINDS[(from + k) % INGREDIENT_KINDS.length];
        const hit = pool.find((r) => r.kind === kind);
        if (hit) return hit;
      }
      return pool[0]!;
    };

    const result: { from: PostSlot; to: ScheduledSlot }[] = [];
    list.forEach((slot, i) => {
      const add = (plan: SlotPlan | null, reason: string) => {
        if (plan) {
          lines.push(plan.line);
          elsewhere.add(plan.line);
          sameDay.set(slot.day_offset, (sameDay.get(slot.day_offset) ?? new Set()).add(plan.pillar));
        }
        result.push({ from: slot, to: { ...slot, plan, reason: reason.slice(0, 300) } });
      };
      if (businessAt.has(i)) {
        // The fact nobody posted lately; `past` is newest first, so the highest place is the oldest.
        const said = [...lines].reverse().concat(past.map((p) => p.line));
        const place = (fact: string) => { const at = said.findIndex((l) => l === fact || grounded(l, fact)); return at < 0 ? Infinity : at; };
        const fact = [...facts].sort((a, b) => compare([-place(a)], [-place(b)]) || facts.indexOf(a) - facts.indexOf(b))[0]!;
        return add({ pillar: null, line: fact, format: formatFor(BUSINESS_FORMATS), business: true }, "About your business, from your website.");
      }
      const topic = topics[i];
      if (winner && i === againAt) {
        return add(
          { pillar: winner.pillar, line: winner.line, format: formatFor(FORMATS[winner.kind ?? "tip"], winner.format ?? undefined), ...(winner.kind ? { kind: winner.kind } : {}), again: winner.itemId },
          `A second version of “${winner.title.slice(0, 80)}”, which reached ${winner.times}× your usual.`,
        );
      }
      const yesterday = result.at(-1)?.to.plan?.pillar;
      const taken = sameDay.get(slot.day_offset);
      const others = order.filter((name) => name !== topic).sort((a, b) => Number(a === yesterday) - Number(b === yesterday) || Number(taken?.has(a) ?? false) - Number(taken?.has(b) ?? false) || ready(b) - ready(a));
      for (const name of topic ? [topic, ...others] : others) {
        const idea = ideaOn(name);
        if (!idea) continue;
        lastKind.set(name, idea.kind);
        const lift = name === strong && donor ? ` Your posts on this reach ${scoreOf(name)!.times}× your usual.` : "";
        return add(
          { pillar: name, line: idea.line, format: formatFor(FORMATS[idea.kind]), kind: idea.kind, ...(idea.id ? { ingredient: idea.id } : {}), ...(idea.url ? { url: idea.url } : {}), ...(idea.place ? { place: idea.place } : {}) },
          `${name}. ${KIND_LABEL[idea.kind]}.${lift}`,
        );
      }
      add(null, "No ideas left in your Library for this day.");
    });
    return result;
  }

  function ready(name: string): number {
    return shelf.filter((r) => r.pillar === name && r.status === "new").length;
  }
}

/** What a week pays for a topic twice in a row, for one another channel has that day, and for leaving the next channel stuck. */
const TWICE = 12;
const SAME_DAY = 10;
const STUCK = 3;
/** Weeks kept at each step; every one that can matter for a week of a few posts a day. */
const WEEKS_KEPT = 400;

/**
 * The topic of each post of one group's week (null: about the business). The best week, not a good guess: every order is
 * tried a post at a time, and of those that end alike the cheapest goes on. `wanted` gives each topic's share, and the
 * one posted longest ago first; a share moves only to keep two posts in a row, or two channels on one day, apart.
 */
function shareTopics({ days, business, wanted, eve, taken, more }: { days: number[]; business: Set<number>; wanted: { name: string; n: number }[]; eve: string | null | undefined; taken: Map<number, Set<string | null>>; more: boolean }): (string | null)[] {
  type Week = { topics: (string | null)[]; count: number[]; cost: number; stuck: string };
  let weeks: Week[] = [{ topics: [], count: wanted.map(() => 0), cost: 0, stuck: "" }];
  const names = wanted.map((w) => w.name);
  const over = (count: number[], done: boolean) => count.reduce((sum, c, i) => {
    const off = c - wanted[i]!.n;
    return sum + (off > 0 || done ? off * off : 0) + (done && c === 0 && wanted[i]!.n > 0 ? TWICE : 0);
  }, 0);
  for (let i = 0; i < days.length; i++) {
    const day = days[i]!;
    const others = taken.get(day);
    const best = new Map<string, Week>();
    for (const week of weeks) {
      for (const topic of business.has(i) ? [null] : names) {
        const at = topic === null ? -1 : names.indexOf(topic);
        const before = i ? week.topics[i - 1] : eve;
        const topics = [...week.topics, topic];
        let cost = week.cost + (topic !== null && topic === before ? TWICE : 0) + (topic !== null && others?.has(topic) ? SAME_DAY : 0);
        let stuck = week.stuck;
        // The day is full: with one topic left on two days in a row, the next channel would have to repeat itself.
        if (more && days[i + 1] !== day) {
          const had = new Set([...(others ?? []), ...topics.filter((_, k) => days[k] === day)]);
          const free = names.filter((name) => !had.has(name));
          const only = free.length === 1 ? free[0]! : "";
          if (names.length > 1 && (free.length === 0 || (only && only === stuck))) cost += STUCK;
          stuck = only;
        }
        const count = week.count.map((c, k) => (k === at ? c + 1 : c));
        const key = `${topics.slice(-2).join("|")}#${count.join(",")}#${stuck}`;
        if (cost < (best.get(key)?.cost ?? Infinity)) best.set(key, { topics, count, cost, stuck });
      }
    }
    const last = i === days.length - 1;
    weeks = [...best.values()].map((week) => ({ week, total: week.cost + over(week.count, last) })).sort((a, b) => a.total - b.total).slice(0, WEEKS_KEPT).map((w) => w.week);
  }
  return weeks[0]!.topics;
}

const dayOf = (slot: PostSlot, today: string) => new Date(Date.parse(`${today}T00:00:00Z`) + slot.day_offset * 86_400_000).toISOString().slice(0, 10);
/** Lists of numbers, the first difference deciding. Infinity equals itself. */
function compare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}
