/**
 * What this week's posts are about, topic by topic, as Posts > What to write shows it (owner, 2026-12-25): how many
 * posts each topic has, the idea that comes next and how many are left in the Library. Pure.
 */

import { readyOn, shelfName, type Ingredient } from "./ingredients";
import { storedPillar } from "./jobs/pillar-sources";
import type { ItemRow } from "./jobs/types";
import { storedPlan } from "./week-schedule";

export type TopicWeek = { posts: number; next: string | null; ready: number };
/** `topics` by shelf name (`shelfName`). `posts` counts every post of the week, also one no topic claims. */
export type WeekTopics = { posts: number; business: number; topics: Record<string, TopicWeek> };

export type WeekItem = Pick<ItemRow, "day" | "status" | "body">;

/** `items`: the week's posts, earliest first. `names`: the founder's topics. */
export function weekTopics({ names, items, shelf, today }: { names: readonly string[]; items: readonly WeekItem[]; shelf: readonly Ingredient[]; today: string }): WeekTopics {
  const posts = items.map((item) => {
    const plan = storedPlan(item.body);
    return { plan, topic: plan?.pillar ?? storedPillar(item.body)?.name ?? null, ahead: item.status === "planned" && item.day >= today };
  });
  return {
    posts: posts.length,
    business: posts.filter((post) => post.plan?.business).length,
    topics: Object.fromEntries(
      names.map(shelfName).filter(Boolean).map((name) => {
        const mine = posts.filter((post) => shelfName(post.topic) === name);
        const ready = readyOn(shelf, name);
        return [name, { posts: mine.length, next: mine.find((post) => post.ahead && post.plan)?.plan?.line ?? ready[0]?.line ?? null, ready: ready.length }];
      }),
    ),
  };
}
